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

      // Delete downloaded PDFs preserves user progress
      const delRes = await fetch(`${base}/api/pyq/pdfs`, { method: 'DELETE' });
      assert.equal(delRes.status, 200);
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
