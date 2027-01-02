import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

test('/api/pyq routes enforce path-traversal guard, create backups, and serve PDF ranges', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-pyq-routes-'));
  const prevData = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;

  try {
    // Seed a tiny fake PDF + index inside tmpDir
    const pdfsDir = path.join(tmpDir, 'pdfs');
    fs.mkdirSync(pdfsDir, { recursive: true });
    const pdfPath = path.join(pdfsDir, 'gatecse-2027__sample.pdf');
    fs.writeFileSync(pdfPath, '%PDF-1.4\nhello world\n%%EOF\n');

    const indexPath = path.join(tmpDir, 'pyq-index.json');
    fs.writeFileSync(
      indexPath,
      JSON.stringify({
        schemaVersion: 1,
        indexedAt: '2026-12-31T00:00:00Z',
        pdfs: [
          {
            id: 'fetched-sample',
            filename: 'gatecse-2027__sample.pdf',
            origin: 'fetched',
            relativePath: 'gatecse-2027__sample.pdf',
            sizeBytes: fs.statSync(pdfPath).size,
            pageCount: 1,
            role: 'questions',
            branchTags: ['CSE'],
            questionCount: 1,
            mtimeMs: fs.statSync(pdfPath).mtimeMs,
          },
        ],
        questions: [
          {
            id: 'go:42',
            sourcePdfId: 'fetched-sample',
            sourcePriority: 'fetched',
            subjectHint: 'Operating System',
            topicHint: 'CPU Scheduling',
            topicSlug: 'os-cpu-scheduling',
            exam: 'GATE CSE',
            examYear: 2024,
            questionType: 'MCQ',
            marks: 2,
            answerKey: 'A',
            hasKey: true,
            segments: [],
            links: [],
          },
        ],
        papers: [],
        topics: [
          { slug: 'os-cpu-scheduling', subjectHint: 'Operating System', topicHint: 'CPU Scheduling', count: 1, keyedCount: 1 },
        ],
        warnings: [],
      }),
    );

    const { createApp } = await import(`../server/index.ts?t=${Date.now()}`);
    const app = createApp();
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      const statusRes = await fetch(`${base}/api/pyq/status`);
      assert.equal(statusRes.status, 200);
      const statusJson = await statusRes.json();
      assert.equal(statusJson.overview.totalQuestions, 1);

      // Path traversal / unknown pdfId blocked
      const badPdf = await fetch(`${base}/api/pyq/pdfs/..%2Fdb.json`);
      assert.equal(badPdf.status, 404);

      // Range streaming on allowlisted pdfId succeeds
      const pdfRes = await fetch(`${base}/api/pyq/pdfs/fetched-sample`, {
        headers: { Range: 'bytes=0-7' },
      });
      assert.equal(pdfRes.status, 206);
      assert.equal(await pdfRes.text(), '%PDF-1.4');

      // Single-question detail includes difficulty fields matching list endpoint
      const qDetailRes = await fetch(`${base}/api/pyq/questions/go%3A42`);
      assert.equal(qDetailRes.status, 200);
      const qDetail = await qDetailRes.json();
      assert.equal(qDetail.difficulty, 'untagged');
      assert.equal(qDetail.difficultyOverridden, false);

      // Topic mapping rejects nonexistent subjectId
      const badTopicRes = await fetch(`${base}/api/pyq/topics/os-cpu-scheduling`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ subjectId: 'nonexistent-subject' }),
      });
      assert.equal(badTopicRes.status, 404);

      // customPresets rejects malformed entries
      const badPresetRes = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ pyqSettings: { customPresets: [{ bad: true }] } }),
      });
      assert.equal(badPresetRes.status, 400);

      // Backup verifier rejects directory traversal / non-.json names cleanly
      const { verifyBackupFile } = await import('../server/store.js');
      const dotVerify = verifyBackupFile('..');
      assert.equal(dotVerify.valid, false);
      assert.match(dotVerify.error ?? '', /Invalid backup filename/);

      // DashboardView resolveActiveDay snapshot key does not collide with ReportsView
      const dashSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/DashboardView.tsx'), 'utf8');
      assert.match(dashSrc, /reports:\$\{targetDate\}:week:active/);

      // Apply branch creates backup and loads CSE
      const applyRes = await fetch(`${base}/api/pyq/apply-branch`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ primaryBranch: 'CSE', mode: 'merge' }),
      });
      assert.equal(applyRes.status, 200);
      const applyJson = await applyRes.json();
      assert.ok(applyJson.backupFilename);
      assert.ok(applyJson.addedSubjects >= 10);

      // Create & submit test + verify double-submit idempotency & 409 autosave
      const createTestRes = await fetch(`${base}/api/pyq/tests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'custom_mock', count: 1 }),
      });
      assert.equal(createTestRes.status, 201);
      const createdTest = await createTestRes.json();
      assert.equal(createdTest.items[0].answerKey, undefined); // anti-spoiler

      const submitRes = await fetch(`${base}/api/pyq/tests/${createdTest.id}/submit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ elapsedSeconds: 120 }),
      });
      assert.equal(submitRes.status, 200);
      const submitted = await submitRes.json();
      assert.equal(submitted.items[0].answerKey, 'A');

      const patchAfter = await fetch(`${base}/api/pyq/tests/${createdTest.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ elapsedSeconds: 999 }),
      });
      assert.equal(patchAfter.status, 409);

      // PATCH /api/settings persists examBranch, secondaryBranch (including null clear), and pyqSettings
      const patchSettingsRes = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          examBranch: 'DA',
          secondaryBranch: 'CSE',
          pyqSettings: { showQuarantinedGa: true, dailyChallengeMinutes: 45 },
        }),
      });
      assert.equal(patchSettingsRes.status, 200);
      const patchedSettings = (await patchSettingsRes.json()).settings;
      assert.equal(patchedSettings.examBranch, 'DA');
      assert.equal(patchedSettings.secondaryBranch, 'CSE');
      assert.equal(patchedSettings.pyqSettings.showQuarantinedGa, true);
      assert.equal(patchedSettings.pyqSettings.dailyChallengeMinutes, 45);

      const clearSecondaryRes = await fetch(`${base}/api/settings`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secondaryBranch: null }),
      });
      assert.equal(clearSecondaryRes.status, 200);
      const clearedSettings = (await clearSecondaryRes.json()).settings;
      assert.equal(clearedSettings.secondaryBranch, undefined);

      // Answer overrides GET + DELETE endpoints (regrades completed test back to original key)
      const saveResp = await fetch(`${base}/api/pyq/questions/go%3A42/attempt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response: 'B', timeSeconds: 30 }),
      });
      assert.equal(saveResp.status, 200);
      assert.equal((await saveResp.json()).grade.correct, false); // original key is 'A'

      const putOv = await fetch(`${base}/api/pyq/questions/go%3A42/answer-override`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ answerKey: 'B', questionType: 'MCQ', marks: 2 }),
      });
      assert.equal(putOv.status, 200);
      const qWithOv = await (await fetch(`${base}/api/pyq/questions/go%3A42`)).json();
      assert.equal(qWithOv.record.latestCorrect, true);

      const ovList = await (await fetch(`${base}/api/pyq/answer-overrides`)).json();
      assert.equal(ovList.overrides.length, 1);
      assert.equal(ovList.overrides[0].questionId, 'go:42');
      const delOv = await fetch(`${base}/api/pyq/answer-overrides/go%3A42`, { method: 'DELETE' });
      assert.equal(delOv.status, 200);
      const delOvJson = await delOv.json();
      assert.ok(delOvJson.regradedAttempts >= 1);
      assert.ok(delOvJson.regradedTests >= 1);
      const qAfterDel = await (await fetch(`${base}/api/pyq/questions/go%3A42`)).json();
      assert.equal(qAfterDel.record.latestCorrect, false); // reverted back to original key 'A'
      const ovListAfter = await (await fetch(`${base}/api/pyq/answer-overrides`)).json();
      assert.equal(ovListAfter.overrides.length, 0);

      // Delete downloaded PDFs prunes fetched index entries while preserving user progress
      const delRes = await fetch(`${base}/api/pyq/pdfs`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
      const statusAfterDel = await (await fetch(`${base}/api/pyq/status`)).json();
      assert.equal(statusAfterDel.overview.fetchedPdfCount, 0);
      const testsAfter = await (await fetch(`${base}/api/pyq/tests`)).json();
      assert.equal(testsAfter.tests.length, 1);
    } finally {
      server.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pyqQuery honors showQuarantinedGa and countAnsweredItems ignores empty MSQ arrays', async () => {
  const { queryPyqQuestions, buildTestSummaries, parseYearsParam } = await import('../server/services/pyqQuery.js');
  const { createEmptyDatabase } = await import('../server/services/dbDefaults.js');
  const db = createEmptyDatabase();
  const fakeIndex = {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs: [],
    questions: [
      {
        id: 'go:ga-q',
        sourcePdfId: 'p',
        sourcePriority: 'local' as const,
        subjectHint: 'General Aptitude',
        topicHint: 'Spatial',
        topicSlug: 'ga-spatial',
        exam: 'GATE CE',
        examYear: 2020,
        questionType: 'MCQ' as const,
        marks: 1 as const,
        answerKey: 'A',
        hasKey: true,
        isQuarantinedGa: true,
        segments: [],
        links: [],
      },
      {
        id: 'go:y-2022',
        sourcePdfId: 'p',
        sourcePriority: 'local' as const,
        subjectHint: 'Operating System',
        topicHint: 'Paging',
        topicSlug: 'os-paging',
        exam: 'GATE CSE',
        examYear: 2022,
        questionType: 'MCQ' as const,
        marks: 1 as const,
        answerKey: 'B',
        hasKey: true,
        segments: [],
        links: [],
      },
      {
        id: 'go:y-2024',
        sourcePdfId: 'p',
        sourcePriority: 'local' as const,
        subjectHint: 'Operating System',
        topicHint: 'Paging',
        topicSlug: 'os-paging',
        exam: 'GATE CSE',
        examYear: 2024,
        questionType: 'MCQ' as const,
        marks: 1 as const,
        answerKey: 'C',
        hasKey: true,
        segments: [],
        links: [],
      },
    ],
    papers: [],
    topics: [],
    warnings: [],
  };

  assert.equal(queryPyqQuestions(fakeIndex, db, {}).total, 2);
  db.settings.pyqSettings = { ...db.settings.pyqSettings!, showQuarantinedGa: true };
  assert.equal(queryPyqQuestions(fakeIndex, db, {}).total, 3);
  assert.deepEqual(parseYearsParam('2020,2022,bad,2020'), [2020, 2022]);
  assert.equal(queryPyqQuestions(fakeIndex, db, { years: [2020, 2022] }).total, 2);
  assert.equal(queryPyqQuestions(fakeIndex, db, { years: [2024] }).total, 1);

  const summaries = buildTestSummaries([
    {
      id: 't1',
      title: 'Test',
      mode: 'custom_mock',
      status: 'in_progress',
      durationMinutes: 10,
      elapsedSeconds: 0,
      totalMarks: 2,
      startedAt: '2026-12-31T00:00:00Z',
      updatedAt: '2026-12-31T00:00:00Z',
      items: [
        { questionId: 'a', order: 1, marks: 1, questionType: 'MSQ', response: [] },
        { questionId: 'b', order: 2, marks: 1, questionType: 'MSQ', response: ['A'] },
      ],
    },
  ]);
  assert.equal(summaries[0].answeredCount, 1);
});
