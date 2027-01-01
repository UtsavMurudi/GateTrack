import test from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import { applyBranchSyllabus } from '../server/services/branchSyllabus.js';
import {
  autosaveTestSession,
  createCustomMockTest,
  createRegularMockTest,
  createRetakeWrongTest,
  createSeriesCollection,
  gradeQuestionResponse,
  hydrateTestSession,
  regenerateSeriesCollection,
  saveAnswerOverrideAndRegrade,
  startSeriesPaper,
  submitTestSession,
  TestConflictError,
} from '../server/services/pyqTestEngine.js';
import { getAnswerKeyInputHint } from '../server/services/pyqShared.js';
import type { PyqIndex, PyqQuestion } from '../server/types.js';

function makeIndex(): PyqIndex {
  const mk = (id: string, subjectHint: string, topicHint: string, overrides: Partial<PyqQuestion> = {}): PyqQuestion => ({
    id,
    sourcePdfId: 'p1',
    sourcePriority: 'fetched',
    subjectHint,
    topicHint,
    topicSlug: `${subjectHint}-${topicHint}`.toLowerCase().replace(/\s+/g, '-'),
    exam: 'GATE CSE',
    examYear: 2024,
    examSet: 'Set 1',
    questionType: 'MCQ',
    marks: 2,
    answerKey: 'A',
    hasKey: true,
    segments: [{ pdfId: 'p1', page: 1, yStart: 0.1, yEnd: 0.3, pageWidth: 595, pageHeight: 842 }],
    links: [
      { label: 'GATE Overflow', url: `https://gateoverflow.in/${id.slice(3)}`, kind: 'gateoverflow' },
      { label: 'Answer', url: `https://gateoverflow.in/${id.slice(3)}#999`, kind: 'answer' },
    ],
    ...overrides,
  });

  const questions: PyqQuestion[] = [];
  for (let i = 1; i <= 25; i += 1) {
    questions.push(mk(`go:${i}`, 'Operating System', 'CPU Scheduling', { questionNumber: i }));
  }
  for (let i = 26; i <= 50; i += 1) {
    questions.push(mk(`go:${i}`, 'Algorithms', 'Dynamic Programming', { questionNumber: i, marks: 1 }));
  }
  questions.push(
    mk('go:51', 'Operating System', 'Paging', { questionType: 'MSQ', answerKey: 'A;C', marks: 2 }),
    mk('go:52', 'Operating System', 'Paging', { questionType: 'NAT', answerKey: '10 : 12', marks: 2 }),
    mk('go:53', 'Operating System', 'Paging', { questionType: 'UNKNOWN', answerKey: undefined, hasKey: false, marks: 1 }),
  );

  return {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs: [],
    questions,
    papers: [
      {
        id: 'gate-cse-2024-set-1',
        title: 'GATE CSE 2024 Set 1',
        exam: 'GATE CSE',
        examYear: 2024,
        examSet: 'Set 1',
        questionIds: questions.map((q) => q.id),
        totalQuestions: questions.length,
        totalMarks: questions.reduce((s, q) => s + q.marks, 0),
        keyedCount: 52,
        recommendedMinutes: 180,
        isPartial: false,
      },
    ],
    topics: [],
    warnings: [],
  };
}

test('gradeQuestionResponse scores MCQ, MSQ, NAT, skipped, and unkeyed items accurately', () => {
  assert.deepEqual(gradeQuestionResponse('A', 'A', 'MCQ', 2), { correct: true, scoreDelta: 2, skipped: false, selfChecked: false });
  assert.equal(gradeQuestionResponse('B', 'A', 'MCQ', 1).scoreDelta, -1 / 3);
  assert.equal(gradeQuestionResponse(['C', 'A'], 'A;C', 'MSQ', 2).scoreDelta, 2);
  assert.equal(gradeQuestionResponse(['A'], 'A;C', 'MSQ', 2).scoreDelta, 0);
  assert.equal(gradeQuestionResponse('11.5', '10 : 12', 'NAT', 2).correct, true);
  assert.equal(gradeQuestionResponse('15', '10 : 12', 'NAT', 2).scoreDelta, 0);
  assert.equal(gradeQuestionResponse('', 'A', 'MCQ', 2).skipped, true);
  assert.equal(gradeQuestionResponse('B', undefined, 'UNKNOWN', 1).selfChecked, true);
});

test('hydrateTestSession strips spoilers and links during active tests and reveals on review', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeIndex();
  const testSession = createRegularMockTest(db, index, 'gate-cse-2024-set-1');

  const active = hydrateTestSession(testSession, index, db);
  assert.equal(active.items[0].examYear, 2024);
  assert.equal(active.items[0].marks, 2);
  assert.equal(active.items[0].questionType, 'MCQ');
  assert.equal(active.items[0].links, undefined);
  assert.equal(active.items[0].subjectHint, undefined);
  assert.equal(active.items[0].topicHint, undefined);
  assert.equal(active.items[0].examSet, undefined);
  assert.equal(active.items[0].answerKey, undefined);

  submitTestSession(db, index, testSession.id);
  const review = hydrateTestSession(testSession, index, db);
  assert.ok(review.items[0].links && review.items[0].links.length === 2);
  assert.equal(review.items[0].subjectHint, 'Operating System');
  assert.equal(review.items[0].answerKey, 'A');
});

test('submitTestSession is idempotent, blocks post-submit autosave with 409, and logs 1 studySession', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeIndex();
  const custom = createCustomMockTest(db, index, {
    count: 5,
    subjectIds: ['gg-cs-os'],
    onlyKeyed: true,
    seed: 'fixed',
  });
  autosaveTestSession(db, custom.id, {
    elapsedSeconds: 300,
    items: [{ questionId: custom.items[0].questionId, response: 'A' }],
  });

  const first = submitTestSession(db, index, custom.id);
  const logsAfterFirst = db.subjects.flatMap((s) => s.pyqLogs).length;
  const sessionsAfterFirst = (db.studySessions ?? []).length;
  assert.equal(first.status, 'completed');
  assert.equal(sessionsAfterFirst, 1);
  assert.ok(Number.isFinite(Date.parse(db.studySessions![0].startTime)));
  assert.ok(Number.isFinite(Date.parse(db.studySessions![0].endTime)));
  assert.equal(db.studySessions![0].kind, 'test');

  // Double-submit is idempotent
  const second = submitTestSession(db, index, custom.id);
  assert.equal(second.id, first.id);
  assert.equal(db.subjects.flatMap((s) => s.pyqLogs).length, logsAfterFirst);
  assert.equal((db.studySessions ?? []).length, sessionsAfterFirst);

  // Autosave after submit throws TestConflictError (409)
  assert.throws(
    () => autosaveTestSession(db, custom.id, { elapsedSeconds: 999 }),
    TestConflictError,
  );
});

test('saveAnswerOverrideAndRegrade updates completed test score and supports retake wrong', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeIndex();
  const custom = createCustomMockTest(db, index, {
    count: 1,
    subjectIds: ['gg-cs-os'],
    questionTypes: ['UNKNOWN'],
  });
  assert.equal(custom.items[0].questionId, 'go:53');
  autosaveTestSession(db, custom.id, {
    items: [{ questionId: 'go:53', response: 'C' }],
  });
  const done = submitTestSession(db, index, custom.id);
  assert.equal(done.pendingSelfCheckCount, 1);
  assert.equal(done.score, 0);

  const regraded = saveAnswerOverrideAndRegrade(db, index, 'go:53', {
    answerKey: 'C',
    questionType: 'MCQ',
    marks: 1,
  });
  assert.equal(regraded.regradedTests, 1);
  assert.equal(done.pendingSelfCheckCount, 0);
  assert.equal(done.correctCount, 1);
  assert.equal(done.score, 1);

  // Now retake wrong/skipped on a test with a wrong answer
  const wrongTest = createCustomMockTest(db, index, {
    count: 2,
    subjectIds: ['gg-cs-os'],
    onlyKeyed: true,
    questionTypes: ['MCQ'],
    seed: 'w',
  });
  autosaveTestSession(db, wrongTest.id, {
    items: [{ questionId: wrongTest.items[0].questionId, response: 'D' }],
  });
  submitTestSession(db, index, wrongTest.id);
  const retake = createRetakeWrongTest(db, index, wrongTest.id);
  assert.equal(retake.items.length, 2); // 1 wrong + 1 skipped
});

test('Multi-subject series builds non-overlapping papers and non-destructive regenerate keeps history', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeIndex();
  const series = createSeriesCollection(db, index, {
    name: 'OS + Algo Series',
    subjectIds: ['gg-cs-os', 'gg-cs-algo'],
    questionsPerPaper: 15,
    paperCount: 3,
    onlyKeyed: true,
  });
  assert.equal(series.papers.length, 3);
  const allIds = series.papers.flatMap((p) => p.questionIds);
  assert.equal(new Set(allIds).size, allIds.length); // strictly non-overlapping

  const started = startSeriesPaper(db, index, series.id, 1);
  submitTestSession(db, index, started.id);
  assert.equal(series.papers[0].status, 'completed');

  const testsBefore = (db.pyqTests ?? []).length;
  regenerateSeriesCollection(db, index, series.id);
  assert.equal((db.pyqTests ?? []).length, testsBefore); // history preserved!
  assert.equal(series.papers[0].status, 'ready');
});

test('tags/difficulty are stripped during active tests, descriptive excluded by default, and shortfall fills with untagged', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeIndex();
  index.questions[0].tags = ['cache-memory', 'easy'];
  index.questions[0].difficulty = 'easy';
  index.questions[1].tags = ['cache-memory'];
  // index.questions[1] has no difficulty (untagged)
  index.questions[2].tags = ['cache-memory', 'descriptive'];
  index.questions[2].isDescriptive = true;

  // By default descriptive is excluded from tag drill
  const tagTest = createCustomMockTest(db, index, {
    count: 10,
    tags: ['cache-memory'],
  });
  assert.equal(tagTest.items.length, 2); // go:1 + go:2 (go:3 descriptive excluded!)

  // Anti-spoiler: active test hides tags and difficulty
  const active = hydrateTestSession(tagTest, index, db);
  assert.equal(active.items[0].tags, undefined);
  assert.equal(active.items[0].difficulty, undefined);

  // Review reveals tags and difficulty
  submitTestSession(db, index, tagTest.id);
  const review = hydrateTestSession(tagTest, index, db);
  const r0 = review.items.find((it) => it.questionId === 'go:1')!;
  assert.deepEqual(r0.tags, ['cache-memory', 'easy']);
  assert.equal(r0.difficulty, 'easy');

  // Difficulty filter without fillUntagged returns strictly tagged easy questions
  const strictEasy = createCustomMockTest(db, index, {
    count: 3,
    tags: ['cache-memory'],
    difficulties: ['easy'],
    fillUntaggedOnShortfall: false,
  });
  assert.equal(strictEasy.items.length, 1);

  // Difficulty filter WITH fillUntagged pads shortfall with untagged questions from same pool
  const paddedEasy = createCustomMockTest(db, index, {
    count: 3,
    tags: ['cache-memory'],
    difficulties: ['easy'],
    fillUntaggedOnShortfall: true,
  });
  assert.equal(paddedEasy.items.length, 2); // go:1 (easy) + go:2 (untagged), still excludes descriptive go:3
});

test('saveAnswerOverrideAndRegrade supports savePermanent=false and updates daily_15 summary score', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeIndex();

  const dailySession = createCustomMockTest(db, index, {
    count: 1,
    subjectIds: ['gg-cs-os'],
    questionTypes: ['UNKNOWN'],
  });
  dailySession.mode = 'daily_15';
  db.pyqDailyChallenges = {
    '2026-12-31': {
      date: '2026-12-31',
      seed: 'seed-1',
      questionIds: [dailySession.items[0].questionId],
      testId: dailySession.id,
      gaCount: 0,
      completingNowCount: 0,
      completedCount: 1,
      fallbackUsed: false,
      durationMinutes: 30,
    },
  };
  autosaveTestSession(db, dailySession.id, {
    items: [{ questionId: 'go:53', response: 'B' }],
  });
  submitTestSession(db, index, dailySession.id);
  assert.equal(db.pyqDailyChallenges['2026-12-31'].score, 0);

  saveAnswerOverrideAndRegrade(db, index, 'go:53', {
    answerKey: 'B',
    questionType: 'MCQ',
    marks: 1,
    savePermanent: false,
    testId: dailySession.id,
  });

  // Temporary override must NOT pollute global pyqAnswerOverrides
  assert.equal(db.pyqAnswerOverrides?.['go:53'], undefined);
  assert.equal(dailySession.score, 1);
  assert.equal(db.pyqDailyChallenges['2026-12-31'].score, 1);
  assert.equal(db.pyqDailyChallenges['2026-12-31'].accuracyPct, 100);
});

test('getAnswerKeyInputHint returns type-specific placeholder and aria-label', () => {
  assert.deepEqual(getAnswerKeyInputHint('MCQ'), {
    placeholder: 'e.g. B',
    ariaLabel: 'MCQ answer key (single option A-D)',
  });
  assert.deepEqual(getAnswerKeyInputHint('UNKNOWN'), {
    placeholder: 'e.g. B',
    ariaLabel: 'MCQ answer key (single option A-D)',
  });
  assert.deepEqual(getAnswerKeyInputHint('MSQ'), {
    placeholder: 'e.g. A;C',
    ariaLabel: 'MSQ answer key (options like A;C)',
  });
  assert.deepEqual(getAnswerKeyInputHint('NAT'), {
    placeholder: 'e.g. 4.2 or 1:2',
    ariaLabel: 'NAT answer key (number or range like 1:2)',
  });
});

function makeMultiChapterOsDbAndIndex(options?: {
  cpu?: number;
  deadlock?: number;
  memory?: number;
  fileSystem?: number;
  unassigned?: number;
}) {
  const counts = {
    cpu: options?.cpu ?? 30,
    deadlock: options?.deadlock ?? 2,
    memory: options?.memory ?? 3,
    fileSystem: options?.fileSystem ?? 4,
    unassigned: options?.unassigned ?? 5,
  };
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const os = db.subjects.find((s) => s.id === 'gg-cs-os')!;
  os.chapters = [
    { id: 'os-ch-1', subjectId: os.id, title: 'CPU Scheduling', order: 1, lectures: [] },
    { id: 'os-ch-2', subjectId: os.id, title: 'Deadlock', order: 2, lectures: [] },
    { id: 'os-ch-3', subjectId: os.id, title: 'Memory Management', order: 3, lectures: [] },
    { id: 'os-ch-4', subjectId: os.id, title: 'File System', order: 4, lectures: [] },
    { id: 'os-ch-5', subjectId: os.id, title: 'Multithreading', order: 5, lectures: [] }, // empty chapter!
  ];

  const mk = (id: string, topicHint: string, overrides: Partial<PyqQuestion> = {}): PyqQuestion => ({
    id,
    sourcePdfId: 'p1',
    sourcePriority: 'fetched',
    subjectHint: 'Operating System',
    topicHint,
    topicSlug: `os-${topicHint.toLowerCase().replace(/\s+/g, '-')}`,
    exam: 'GATE CSE',
    examYear: 2024,
    questionType: 'MCQ',
    marks: 2,
    answerKey: 'A',
    hasKey: true,
    segments: [{ pdfId: 'p1', page: 1, yStart: 0.1, yEnd: 0.3, pageWidth: 595, pageHeight: 842 }],
    links: [],
    ...overrides,
  });

  const questions: PyqQuestion[] = [];
  for (let i = 1; i <= counts.cpu; i += 1) questions.push(mk(`go:cpu-${i}`, 'CPU Scheduling'));
  for (let i = 1; i <= counts.deadlock; i += 1) questions.push(mk(`go:dl-${i}`, 'Deadlock'));
  for (let i = 1; i <= counts.memory; i += 1) questions.push(mk(`go:mem-${i}`, 'Memory Management'));
  for (let i = 1; i <= counts.fileSystem; i += 1) questions.push(mk(`go:fs-${i}`, 'File System'));
  for (let i = 1; i <= counts.unassigned; i += 1) questions.push(mk(`go:ua-${i}`, 'Miscellaneous Stuff'));

  const index: PyqIndex = {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs: [],
    questions,
    papers: [],
    topics: [],
    warnings: [],
  };
  return { db, index, os };
}

test('createCustomMockTest fills proportionally to PYQ weightage across chapters and Unassigned peer bucket', () => {
  const { db, index } = makeMultiChapterOsDbAndIndex({
    cpu: 30,       // 60%
    deadlock: 5,   // 10%
    memory: 5,     // 10%
    fileSystem: 5, // 10%
    unassigned: 5, // 10%
  });
  const qMap = new Map(index.questions.map((q) => [q.id, q]));

  // 20 Qs across 60%/10%/10%/10%/10% => EXACTLY 12/2/2/2/2!
  const session = createCustomMockTest(db, index, {
    count: 20,
    subjectIds: ['gg-cs-os'],
    ensureChapterCoverage: true,
    seed: 'weighted-20',
  });
  const dist = new Map<string, number>();
  for (const it of session.items) {
    const hint = qMap.get(it.questionId)!.topicHint;
    dist.set(hint, (dist.get(hint) ?? 0) + 1);
  }
  assert.deepEqual(
    {
      cpu: dist.get('CPU Scheduling'),
      dl: dist.get('Deadlock'),
      mem: dist.get('Memory Management'),
      fs: dist.get('File System'),
      ua: dist.get('Miscellaneous Stuff'),
    },
    { cpu: 12, dl: 2, mem: 2, fs: 2, ua: 2 },
  );
  // Coverage summary counts REAL chapters only (4/5, os-ch-5 empty)
  assert.equal(session.chapterCoverage?.totalChapters, 5);
  assert.equal(session.chapterCoverage?.eligibleChapters, 4);
  assert.equal(session.chapterCoverage?.coveredChapters, 4);
  assert.deepEqual(session.chapterCoverage?.emptyChapterIds, ['os-ch-5']);

  // Even under extreme skew (100 vs 2), every eligible real chapter still gets >= 1 Q
  const skewed = makeMultiChapterOsDbAndIndex({
    cpu: 100,
    deadlock: 2,
    memory: 2,
    fileSystem: 2,
    unassigned: 2,
  });
  const skewedSession = createCustomMockTest(skewed.db, skewed.index, {
    count: 10,
    subjectIds: ['gg-cs-os'],
    ensureChapterCoverage: true,
    seed: 'skewed-10',
  });
  const sqMap = new Map(skewed.index.questions.map((q) => [q.id, q]));
  const skewedHints = skewedSession.items.map((it) => sqMap.get(it.questionId)!.topicHint);
  assert.ok(skewedHints.includes('Deadlock'));
  assert.ok(skewedHints.includes('Memory Management'));
  assert.ok(skewedHints.includes('File System'));
  assert.ok(skewedHints.filter((h) => h === 'CPU Scheduling').length >= 6);

  // When count === eligibleChapters (4), real chapters take priority over Unassigned in Round 1
  const exactReal = createCustomMockTest(db, index, {
    count: 4,
    subjectIds: ['gg-cs-os'],
    ensureChapterCoverage: true,
    seed: 'real-priority-4',
  });
  const exactHints = new Set(exactReal.items.map((it) => qMap.get(it.questionId)!.topicHint));
  assert.ok(exactHints.has('CPU Scheduling'));
  assert.ok(exactHints.has('Deadlock'));
  assert.ok(exactHints.has('Memory Management'));
  assert.ok(exactHints.has('File System'));
  assert.ok(!exactHints.has('Miscellaneous Stuff'));
  assert.equal(exactReal.chapterCoverage?.coveredChapters, 4);
});

test('createCustomMockTest reports empty/overflow chapters and strips IDs while active', () => {
  const { db, index } = makeMultiChapterOsDbAndIndex();

  const session = createCustomMockTest(db, index, {
    count: 6,
    subjectIds: ['gg-cs-os'],
    ensureChapterCoverage: true,
    seed: 'cov-seed',
  });
  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  const pickedHints = new Set(session.items.map((it) => qMap.get(it.questionId)?.topicHint));
  assert.ok(pickedHints.has('CPU Scheduling'));
  assert.ok(pickedHints.has('Deadlock'));
  assert.ok(pickedHints.has('Memory Management'));
  assert.ok(pickedHints.has('File System'));
  assert.equal(session.chapterCoverage?.totalChapters, 5);
  assert.equal(session.chapterCoverage?.eligibleChapters, 4);
  assert.equal(session.chapterCoverage?.coveredChapters, 4);
  assert.deepEqual(session.chapterCoverage?.emptyChapterIds, ['os-ch-5']);
  assert.deepEqual(session.chapterCoverage?.overflowChapterIds, []);

  // Anti-spoiler: strip chapter ID arrays during in_progress
  const active = hydrateTestSession(session, index, db);
  assert.equal(active.chapterCoverage?.coveredChapters, 4);
  assert.equal(active.chapterCoverage?.emptyChapterIds, undefined);
  assert.equal(active.chapterCoverage?.overflowChapterIds, undefined);

  // Reveal on review
  submitTestSession(db, index, session.id);
  const review = hydrateTestSession(session, index, db);
  assert.deepEqual(review.chapterCoverage?.emptyChapterIds, ['os-ch-5']);

  // Overflow: count < eligibleChapters picks count distinct chapters and reports overflow
  const small = createCustomMockTest(db, index, {
    count: 2,
    subjectIds: ['gg-cs-os'],
    ensureChapterCoverage: true,
    seed: 'overflow-seed',
  });
  assert.equal(small.chapterCoverage?.coveredChapters, 2);
  assert.equal(small.chapterCoverage?.overflowChapterIds?.length, 2);
  assert.deepEqual(small.chapterCoverage?.emptyChapterIds, ['os-ch-5']);
});

test('createCustomMockTest prefers primary difficulty over untagged pad in Round 1 guarantee', () => {
  const { db, index } = makeMultiChapterOsDbAndIndex();
  // Mark CPU Scheduling and Memory Management as easy; Deadlock and File System remain untagged
  for (const q of index.questions) {
    if (q.topicHint === 'CPU Scheduling' || q.topicHint === 'Memory Management') q.difficulty = 'easy';
  }
  const padded = createCustomMockTest(db, index, {
    count: 4,
    subjectIds: ['gg-cs-os'],
    difficulties: ['easy'],
    fillUntaggedOnShortfall: true,
    ensureChapterCoverage: true,
    seed: 'diff-cov',
  });
  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  const pickedHints = new Set(padded.items.map((it) => qMap.get(it.questionId)?.topicHint));
  assert.ok(pickedHints.has('CPU Scheduling'));
  assert.ok(pickedHints.has('Memory Management'));
  assert.ok(pickedHints.has('Deadlock'));
  assert.ok(pickedHints.has('File System'));
  assert.equal(padded.chapterCoverage?.coveredChapters, 4);
});

test('createSeriesCollection fills proportionally to PYQ weightage across papers without overlap', () => {
  const { db, index } = makeMultiChapterOsDbAndIndex();
  const series = createSeriesCollection(db, index, {
    name: 'OS Weighted Series',
    subjectIds: ['gg-cs-os'],
    questionsPerPaper: 8,
    paperCount: 3,
    ensureChapterCoverage: true,
    seed: 'series-wt-cov',
  });
  assert.equal(series.papers.length, 3);
  const allIds = series.papers.flatMap((p) => p.questionIds);
  assert.equal(new Set(allIds).size, allIds.length); // strictly non-overlapping

  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  // Deadlock only has 2 Qs across 3 papers — Papers 1 and 2 must each get 1 (no hoarding!)
  const dlCounts = series.papers.map(
    (p) => p.questionIds.filter((id) => qMap.get(id)?.topicHint === 'Deadlock').length,
  );
  assert.deepEqual(dlCounts, [1, 1, 0]);

  // Memory Management has 3 Qs — every paper gets 1
  const memCounts = series.papers.map(
    (p) => p.questionIds.filter((id) => qMap.get(id)?.topicHint === 'Memory Management').length,
  );
  assert.deepEqual(memCounts, [1, 1, 1]);

  // CPU Scheduling is ~68% of pool (30/44) => every paper reflects higher CPU weightage (>= 4/8)
  for (const paper of series.papers) {
    const cpuCount = paper.questionIds.filter((id) => qMap.get(id)?.topicHint === 'CPU Scheduling').length;
    assert.ok(cpuCount >= 4 && cpuCount <= 5, `Expected weighted CPU Scheduling (4–5/8), got ${cpuCount}/8`);
  }

  // Regenerate keeps ensureChapterCoverage and preserves completed history
  const started = startSeriesPaper(db, index, series.id, 1);
  submitTestSession(db, index, started.id);
  const testsBefore = (db.pyqTests ?? []).length;
  regenerateSeriesCollection(db, index, series.id);
  assert.equal((db.pyqTests ?? []).length, testsBefore);
  assert.equal(series.ensureChapterCoverage, true);
  assert.equal(series.chapterCoverage?.coveredChapters, 4);
  assert.deepEqual(series.chapterCoverage?.emptyChapterIds, ['os-ch-5']);
});
