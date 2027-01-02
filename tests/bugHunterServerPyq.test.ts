import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AppDatabase, PyqIndex, PyqIndexWarning, PyqQuestion } from '../server/types.js';
import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import {
  buildCandidatesWithStaged,
  parsePdfDocumentPages,
  pruneFetchedFromPyqIndex,
  savePyqIndex,
  loadPyqIndex,
  invalidatePyqIndexCache,
} from '../server/services/pyqIndexer.js';
import { queryPyqQuestions } from '../server/services/pyqQuery.js';
import {
  autosaveTestSession,
  createCustomMockTest,
  createSeriesCollection,
  gradeQuestionResponse,
  hydrateTestSession,
  recordSingleQuestionAttempt,
  regenerateSeriesCollection,
  saveAnswerOverrideAndRegrade,
  submitTestSession,
  TestValidationError,
} from '../server/services/pyqTestEngine.js';
import {
  getOrGenerateDailyChallenge,
  startDailyChallengeTest,
} from '../server/services/pyqDailyChallenge.js';

function makeDbWithSubjects(): AppDatabase {
  const db = createEmptyDatabase();
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating System',
      order: 1,
      pyqTarget: 50,
      pyqSolved: 0,
      chapters: [
        { id: 'ch-cpu', subjectId: 'subj-os', title: 'CPU Scheduling', order: 1, lectures: [] },
      ],
      dpps: [],
      pyqLogs: [],
    },
    {
      id: 'subj-ga',
      code: 'AE',
      name: 'General Aptitude',
      order: 2,
      pyqTarget: 50,
      pyqSolved: 0,
      chapters: [
        { id: 'ch-quant', subjectId: 'subj-ga', title: 'Quantitative', order: 1, lectures: [] },
      ],
      dpps: [],
      pyqLogs: [],
    },
  ];
  return db;
}

function makeQuestion(overrides: Partial<PyqQuestion> = {}): PyqQuestion {
  return {
    id: 'go:1',
    sourcePdfId: 'p1',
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
    ...overrides,
  };
}

function makeIndex(questions: PyqQuestion[], pdfs: PyqIndex['pdfs'] = []): PyqIndex {
  return {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs,
    questions,
    papers: [],
    topics: [],
    tagCounts: {},
    warnings: [],
  };
}

test('SRV-C4-001, SRV-C4-002, SRV-C4-003, SRV-C4-008: pyq routes hardening', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-bh-pyq-routes-'));
  const prevData = process.env.GCC_DATA_DIR;
  const prevLocal = process.env.GATE_RESOURCES_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  process.env.GATE_RESOURCES_DIR = path.join(tmpDir, 'no-local-resources');

  try {
    const pdfsDir = path.join(tmpDir, 'pdfs');
    fs.mkdirSync(pdfsDir, { recursive: true });
    const pdfContent = '%PDF-1.4\n0123456789abcdef\n%%EOF\n';
    const pdfPath = path.join(pdfsDir, 'gatecse-2027__sample.pdf');
    fs.writeFileSync(pdfPath, pdfContent);
    const missingPdfPath = path.join(pdfsDir, 'gatecse-2027__vanished.pdf');
    fs.writeFileSync(missingPdfPath, '%PDF-1.4\n');
    const vanishedStat = fs.statSync(missingPdfPath);
    const sampleStat = fs.statSync(pdfPath);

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
            sizeBytes: sampleStat.size,
            pageCount: 1,
            role: 'questions',
            branchTags: ['CSE'],
            questionCount: 1,
            mtimeMs: sampleStat.mtimeMs,
          },
          {
            id: 'fetched-vanished',
            filename: 'gatecse-2027__vanished.pdf',
            origin: 'fetched',
            relativePath: 'gatecse-2027__vanished.pdf',
            sizeBytes: vanishedStat.size,
            pageCount: 1,
            role: 'questions',
            branchTags: ['CSE'],
            questionCount: 0,
            mtimeMs: vanishedStat.mtimeMs,
          },
        ],
        questions: [makeQuestion({ id: 'go:42', sourcePdfId: 'fetched-sample' })],
        papers: [],
        topics: [
          { slug: 'os-cpu-scheduling', subjectHint: 'Operating System', topicHint: 'CPU Scheduling', count: 1, keyedCount: 1 },
        ],
        warnings: [],
      }),
    );

    // Delete backing file to simulate ENOENT between indexing and serving
    fs.unlinkSync(missingPdfPath);

    const { createApp } = await import(`../server/index.ts?t=${Date.now()}`);
    const app = createApp();
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // SRV-C4-001: Missing backing PDF returns 404 instead of unhandled 500 / crash
      const vanishedRes = await fetch(`${base}/api/pyq/pdfs/fetched-vanished`);
      assert.equal(vanishedRes.status, 404);

      // SRV-C4-003: Suffix byte range returns the last N bytes
      const total = Buffer.byteLength(pdfContent);
      const suffixRes = await fetch(`${base}/api/pyq/pdfs/fetched-sample`, {
        headers: { Range: 'bytes=-6' },
      });
      assert.equal(suffixRes.status, 206);
      assert.equal(suffixRes.headers.get('content-range'), `bytes ${total - 6}-${total - 1}/${total}`);
      assert.equal(await suffixRes.text(), pdfContent.slice(-6));

      // SRV-C4-003: Empty range `bytes=-` returns 416
      const emptyRangeRes = await fetch(`${base}/api/pyq/pdfs/fetched-sample`, {
        headers: { Range: 'bytes=-' },
      });
      assert.equal(emptyRangeRes.status, 416);

      // SRV-C4-003: Zero suffix `bytes=-0` returns 416
      const zeroSuffixRes = await fetch(`${base}/api/pyq/pdfs/fetched-sample`, {
        headers: { Range: 'bytes=-0' },
      });
      assert.equal(zeroSuffixRes.status, 416);

      // SRV-C4-003: Multi-range / malformed range returns 416
      const multiRangeRes = await fetch(`${base}/api/pyq/pdfs/fetched-sample`, {
        headers: { Range: 'bytes=0-1,2-3' },
      });
      assert.equal(multiRangeRes.status, 416);

      // SRV-C4-008: Reserved prototype keys rejected with 400 on topics and difficulty-override
      for (const badKey of ['__proto__', 'constructor', 'prototype']) {
        const topicRes = await fetch(`${base}/api/pyq/topics/${encodeURIComponent(badKey)}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ subjectId: 'subj-os' }),
        });
        assert.equal(topicRes.status, 400, `expected 400 for topicSlug=${badKey}`);

        const diffRes = await fetch(`${base}/api/pyq/questions/${encodeURIComponent(badKey)}/difficulty-override`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ difficulty: 'easy' }),
        });
        assert.equal(diffRes.status, 400, `expected 400 for difficulty questionId=${badKey}`);
      }

      // SRV-C2-007 (HTTP status): non-string response rejected with 400 on attempt & autosave
      const badAttemptRes = await fetch(`${base}/api/pyq/questions/go%3A42/attempt`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response: 42 }),
      });
      assert.equal(badAttemptRes.status, 400);

      const createRes = await fetch(`${base}/api/pyq/tests`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'custom_mock', count: 1 }),
      });
      assert.equal(createRes.status, 201);
      const createdTest = await createRes.json();

      const badPatchRes = await fetch(`${base}/api/pyq/tests/${createdTest.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items: [{ questionId: 'go:42', response: 42 }] }),
      });
      assert.equal(badPatchRes.status, 400);

      // SRV-C4-002: DELETE /api/pyq/pdfs returns 409 while POST /api/pyq/fetch is in flight,
      // and succeeds (200) once the job completes.
      let releaseDownload!: () => void;
      let downloadStarted!: () => void;
      const startedP = new Promise<void>((r) => { downloadStarted = r; });
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (url.includes('github.com/')) {
          downloadStarted();
          await new Promise<void>((r) => { releaseDownload = r; });
          return new Response('simulated cancel', { status: 503 });
        }
        return origFetch(input, init);
      }) as typeof globalThis.fetch;

      const localHttp = (method: string, route: string, body?: unknown) =>
        new Promise<{ status: number; body: string }>((resolve, reject) => {
          const payload = body !== undefined ? JSON.stringify(body) : undefined;
          const req = http.request(
            {
              hostname: '127.0.0.1',
              port,
              path: route,
              method,
              headers: payload
                ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }
                : undefined,
            },
            (res) => {
              let data = '';
              res.on('data', (c) => { data += c; });
              res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
            },
          );
          req.on('error', reject);
          if (payload) req.write(payload);
          req.end();
        });

      try {
        const fetchJob = localHttp('POST', '/api/pyq/fetch', {
          assets: [
            {
              releaseTag: 'gatecse-2027',
              name: 'volume1.pdf',
              url: 'https://github.com/GATEOverflow/GO-PDFs/releases/download/gatecse-2027/volume1.pdf',
              sizeBytes: 100,
            },
          ],
        });
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const outcome = await Promise.race([
          startedP.then(() => 'started' as const),
          fetchJob.then((res) => ({ early: res })),
          new Promise<'timeout'>((resolve) => {
            timeoutHandle = setTimeout(() => resolve('timeout'), 10_000);
          }),
        ]);
        if (timeoutHandle) clearTimeout(timeoutHandle);
        if (outcome === 'timeout') {
          releaseDownload?.();
          assert.fail('Timed out waiting for mocked fetch download to start');
        }
        if (typeof outcome === 'object') {
          assert.fail(`POST /api/pyq/fetch exited before starting download: ${outcome.early.status} ${outcome.early.body}`);
        }
        const delDuringJob = await localHttp('DELETE', '/api/pyq/pdfs');
        assert.equal(delDuringJob.status, 409);
        releaseDownload();
        await fetchJob;
        const delAfterJob = await localHttp('DELETE', '/api/pyq/pdfs');
        assert.equal(delAfterJob.status, 200);
      } finally {
        releaseDownload?.();
        globalThis.fetch = origFetch;
      }
    } finally {
      server.close();
    }
  } finally {
    if (prevData === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevData;
    if (prevLocal === undefined) delete process.env.GATE_RESOURCES_DIR;
    else process.env.GATE_RESOURCES_DIR = prevLocal;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SRV-C2-001: buildCandidatesWithStaged preserves sibling PDFs from the same releaseTag', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-bh-staged-'));
  const prevData = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;

  try {
    const pdfsDir = path.join(tmpDir, 'pdfs');
    fs.mkdirSync(pdfsDir, { recursive: true });
    fs.writeFileSync(path.join(pdfsDir, 'gatecse-2027__volume1.pdf'), '%PDF-1.4\nvol1\n');
    fs.writeFileSync(path.join(pdfsDir, 'gatecse-2026__volume1.pdf'), '%PDF-1.4\nold\n');
    const tmpVol2 = path.join(pdfsDir, '.tmp-gatecse-2027__volume2.pdf');
    fs.writeFileSync(tmpVol2, '%PDF-1.4\nvol2\n');

    const candidates = buildCandidatesWithStaged([
      {
        releaseTag: 'gatecse-2027',
        filename: 'gatecse-2027__volume2.pdf',
        tmpPath: tmpVol2,
        sizeBytes: 14,
      },
    ]);
    const names = candidates.map((c) => c.filename);
    assert.ok(names.includes('gatecse-2027__volume1.pdf'), 'sibling from same releaseTag must be kept');
    assert.ok(names.includes('gatecse-2027__volume2.pdf'), 'new staged sibling must be included');
    assert.ok(!names.includes('gatecse-2026__volume1.pdf'), 'older release in same family must be dropped');
  } finally {
    if (prevData === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SRV-C2-002: parsePdfDocumentPages clamps intermediate span pages above answer-key tables', () => {
  const warnings: PyqIndexWarning[] = [];
  const questions = parsePdfDocumentPages({
    pdfId: 'fetched-span',
    origin: 'fetched',
    outline: [{ title: '1 OS: Scheduling (2)' }],
    pages: [
      {
        page: 1,
        width: 595,
        height: 800,
        items: [
          { str: '1.1.1', transform: [1, 0, 0, 1, 50, 700] },
          { str: 'Scheduling: GATE CSE 2024 | Question: 1', transform: [1, 0, 0, 1, 75, 700] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/2001/q1', rect: [75, 695, 220, 710] },
        ],
      },
      {
        page: 2,
        width: 595,
        height: 800,
        items: [
          { str: 'A', transform: [1, 0, 0, 1, 100, 400] },
        ],
        annots: [
          // Answer-key row at y=400 -> pageAnswerTopPdfY = 418 -> yEnd <= 1 - 418/800 = 0.4775
          // Use a different qid (9999) + a tag below the header so we verify crop-based leak prevention
          { subtype: 'Link', url: 'https://gateoverflow.in/9999#9001', rect: [95, 395, 115, 405] },
          { subtype: 'Link', url: 'https://gateoverflow.in/tag/leaked-tag', rect: [95, 300, 150, 310] },
        ],
      },
      {
        page: 3,
        width: 595,
        height: 800,
        items: [
          { str: '1.1.2', transform: [1, 0, 0, 1, 50, 700] },
          { str: 'Scheduling: GATE CSE 2024 | Question: 2', transform: [1, 0, 0, 1, 75, 700] },
        ],
        annots: [
          { subtype: 'Link', url: 'https://gateoverflow.in/2002/q2', rect: [75, 695, 220, 710] },
        ],
      },
    ],
    warnings,
  });

  const q1 = questions.find((q) => q.id === 'go:2001')!;
  const midSeg = q1.segments.find((s) => s.page === 2);
  assert.ok(midSeg, 'expected clamped segment on intermediate page 2');
  assert.ok(midSeg.yEnd <= 0.5, `expected intermediate page yEnd clamped above answer key, got ${midSeg.yEnd}`);
  assert.ok(!q1.links.some((l) => l.url.includes('#9001')), 'answer-key link on intermediate page must not leak');
  assert.ok(!(q1.tags ?? []).includes('leaked-tag'), 'tag below answer-key table on intermediate page must not leak');
});

test('SRV-C2-008: pruneFetchedFromPyqIndex recomputes tagCounts from remaining questions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-bh-tags-'));
  const prevData = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;

  try {
    invalidatePyqIndexCache();
    const index: PyqIndex = {
      schemaVersion: 1,
      indexedAt: '2026-12-31T00:00:00Z',
      pdfs: [
        {
          id: 'fetched-1',
          filename: 'gatecse-2027__v1.pdf',
          origin: 'fetched',
          relativePath: 'gatecse-2027__v1.pdf',
          sizeBytes: 10,
          pageCount: 1,
          role: 'questions',
          branchTags: ['CSE'],
          questionCount: 1,
          mtimeMs: 1,
        },
        {
          id: 'local-1',
          filename: 'local.pdf',
          origin: 'local',
          relativePath: 'local.pdf',
          sizeBytes: 10,
          pageCount: 1,
          role: 'questions',
          branchTags: ['CSE'],
          questionCount: 1,
          mtimeMs: 1,
        },
      ],
      questions: [
        makeQuestion({ id: 'go:f1', sourcePdfId: 'fetched-1', sourcePriority: 'fetched', tags: ['only-fetched', 'shared'] }),
        makeQuestion({ id: 'go:l1', sourcePdfId: 'local-1', sourcePriority: 'local', tags: ['only-local', 'shared'] }),
      ],
      papers: [],
      topics: [],
      tagCounts: { 'only-fetched': 1, 'only-local': 1, shared: 2 },
      warnings: [],
    };
    savePyqIndex(index);
    const pruned = pruneFetchedFromPyqIndex();
    assert.equal(pruned.remainingPdfs, 1);
    const next = loadPyqIndex()!;
    assert.deepEqual(next.tagCounts, { 'only-local': 1, shared: 1 });
  } finally {
    invalidatePyqIndexCache();
    if (prevData === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevData;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SRV-C2-003 & SRV-C2-004: effective quarantine overrides apply consistently across query, tests, series, and daily', () => {
  const db = makeDbWithSubjects();
  db.pyqTopicMappings = {
    'os-quarantined': { subjectId: 'subj-os', chapterId: 'ch-cpu', quarantined: true, updatedAt: '2026-12-31T00:00:00Z' },
    'ga-unquarantined': { subjectId: 'subj-ga', chapterId: 'ch-quant', quarantined: false, updatedAt: '2026-12-31T00:00:00Z' },
  };
  const qNormal = makeQuestion({ id: 'go:norm', topicSlug: 'os-cpu-scheduling', isQuarantinedGa: false });
  const qManQuar = makeQuestion({ id: 'go:man-q', topicSlug: 'os-quarantined', isQuarantinedGa: false });
  const qGaUnq = makeQuestion({
    id: 'go:ga-unq',
    subjectHint: 'General Aptitude',
    topicSlug: 'ga-unquarantined',
    isQuarantinedGa: true,
    exam: 'GATE GA',
  });
  const index = makeIndex([qNormal, qManQuar, qGaUnq]);

  // queryPyqQuestions honors un-quarantine AND manual quarantine
  const queried = queryPyqQuestions(index, db, {});
  const qIds = queried.items.map((x) => x.id).sort();
  assert.deepEqual(qIds, ['go:ga-unq', 'go:norm']);

  // createCustomMockTest honors both
  const custom = createCustomMockTest(db, index, { count: 10 });
  assert.deepEqual(custom.items.map((i) => i.questionId).sort(), ['go:ga-unq', 'go:norm']);

  // createSeriesCollection & regenerateSeriesCollection honor manual quarantine
  const series = createSeriesCollection(db, index, {
    name: 'OS Series',
    subjectIds: ['subj-os'],
    questionsPerPaper: 5,
    paperCount: 1,
  });
  assert.deepEqual(series.papers[0].questionIds, ['go:norm']);
  const regen = regenerateSeriesCollection(db, index, series.id);
  assert.deepEqual(regen.papers[0].questionIds, ['go:norm']);

  // getOrGenerateDailyChallenge honors both
  const daily = getOrGenerateDailyChallenge(db, index, '2026-12-31');
  assert.deepEqual([...daily.questionIds].sort(), ['go:ga-unq', 'go:norm']);
});

test('SRV-C2-005: hydrateTestSession prefers persisted snapshots in completed review after test-only override', () => {
  const db = makeDbWithSubjects();
  const q = makeQuestion({ id: 'go:ov', answerKey: 'A', marks: 1, questionType: 'MCQ' });
  const index = makeIndex([q]);

  const session = createCustomMockTest(db, index, { count: 1 });
  autosaveTestSession(db, session.id, { items: [{ questionId: 'go:ov', response: 'C' }] });
  submitTestSession(db, index, session.id);

  saveAnswerOverrideAndRegrade(db, index, 'go:ov', {
    answerKey: 'C',
    marks: 2,
    questionType: 'MCQ',
    savePermanent: false,
    testId: session.id,
  });

  const hydrated = hydrateTestSession(session, index, db);
  assert.equal(hydrated.score, 2);
  assert.equal(hydrated.items[0].answerKey, 'C');
  assert.equal(hydrated.items[0].marks, 2);
  assert.equal(hydrated.items[0].hasKey, true);
});

test('SRV-C2-006: gradeQuestionResponse treats UNKNOWN type with non-empty key as self-check', () => {
  const res = gradeQuestionResponse('B', 'B or C', 'UNKNOWN', 2);
  assert.deepEqual(res, { correct: null, scoreDelta: 0, skipped: false, selfChecked: true });
});

test('SRV-C2-007: autosaveTestSession and recordSingleQuestionAttempt reject non-string responses', () => {
  const db = makeDbWithSubjects();
  const q = makeQuestion({ id: 'go:val' });
  const index = makeIndex([q]);
  const session = createCustomMockTest(db, index, { count: 1 });

  assert.throws(
    () => autosaveTestSession(db, session.id, { items: [{ questionId: 'go:val', response: 42 as unknown as string }] }),
    TestValidationError,
  );
  assert.throws(
    () => autosaveTestSession(db, session.id, { items: [{ questionId: 'go:val', response: ['A', 7] as unknown as string[] }] }),
    TestValidationError,
  );
  assert.throws(
    () => recordSingleQuestionAttempt(db, index, 'go:val', { response: 99 as unknown as string }),
    TestValidationError,
  );
  // Ensure earlier invalid autosave did not corrupt item response
  assert.equal(session.items[0].response, undefined);
});

test('SRV-C2-009: startDailyChallengeTest regenerates when cached questionIds are missing from index', () => {
  const db = makeDbWithSubjects();
  const q = makeQuestion({ id: 'go:new-q', questionType: 'MCQ', answerKey: 'A', hasKey: true });
  const index = makeIndex([q]);
  db.pyqDailyChallenges = {
    '2026-12-31': {
      date: '2026-12-31',
      seed: 'stale',
      questionIds: ['go:deleted-1', 'go:deleted-2'],
      gaCount: 0,
      completingNowCount: 0,
      completedCount: 2,
      fallbackUsed: false,
      untimed: false,
      durationMinutes: 30,
    },
  };

  const session = startDailyChallengeTest(db, index, '2026-12-31');
  assert.equal(session.items.length, 1);
  assert.equal(session.items[0].questionId, 'go:new-q');
  assert.equal(db.pyqDailyChallenges['2026-12-31'].testId, session.id);
});
