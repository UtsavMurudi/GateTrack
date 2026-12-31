import test from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import { applyBranchSyllabus } from '../server/services/branchSyllabus.js';
import {
  getOrGenerateDailyChallenge,
  startDailyChallengeTest,
} from '../server/services/pyqDailyChallenge.js';
import { submitTestSession } from '../server/services/pyqTestEngine.js';
import { computeDailyStreak } from '../server/services/pyqMapper.js';
import type { PyqIndex, PyqQuestion } from '../server/types.js';

function makeDailyIndex(): PyqIndex {
  const mk = (id: string, subjectHint: string, topicHint: string, qType: 'MCQ' | 'MSQ' = 'MCQ'): PyqQuestion => ({
    id,
    sourcePdfId: 'p1',
    sourcePriority: 'fetched',
    subjectHint,
    topicHint,
    topicSlug: `${subjectHint}-${topicHint}`.toLowerCase().replace(/\s+/g, '-'),
    exam: subjectHint === 'General Aptitude' ? 'GATE GA' : 'GATE CSE',
    examYear: 2023,
    questionType: qType,
    marks: 1,
    answerKey: 'A',
    hasKey: true,
    segments: [],
    links: [],
  });
  const questions: PyqQuestion[] = [];
  for (let i = 1; i <= 8; i += 1) questions.push(mk(`go:ga-${i}`, 'General Aptitude', 'Verbal Aptitude'));
  for (let i = 1; i <= 8; i += 1) questions.push(mk(`go:now-${i}`, 'Operating System', 'CPU Scheduling'));
  for (let i = 1; i <= 6; i += 1) questions.push(mk(`go:done-${i}`, 'Algorithms', 'Sorting'));
  questions.push(mk('go:msq-1', 'Operating System', 'CPU Scheduling', 'MSQ'));
  return {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs: [],
    questions,
    papers: [],
    topics: [],
    warnings: [],
  };
}

test('getOrGenerateDailyChallenge targets 5 GA + 6 Completing Now + 4 Completed keyed MCQs deterministically', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });

  // Mark OS CPU Scheduling as completing_now (1/2 lectures done)
  const os = db.subjects.find((s) => s.id === 'gg-cs-os')!;
  os.chapters.find((c) => /cpu scheduling/i.test(c.title))!.lectures = [
    { id: 'os-l1', title: 'L1', order: 1, durationMinutes: 60, completed: true },
    { id: 'os-l2', title: 'L2', order: 2, durationMinutes: 60, completed: false },
  ];

  // Mark ALGO Sorting as completed (1/1 lecture done)
  const algo = db.subjects.find((s) => s.id === 'gg-cs-algo')!;
  algo.chapters.find((c) => /sorting/i.test(c.title))!.lectures = [
    { id: 'al-l1', title: 'L1', order: 1, durationMinutes: 60, completed: true },
  ];

  const index = makeDailyIndex();
  const d1 = getOrGenerateDailyChallenge(db, index, '2026-12-31');
  assert.equal(d1.questionIds.length, 15);
  assert.equal(d1.gaCount, 5);
  assert.equal(d1.completingNowCount, 6);
  assert.equal(d1.completedCount, 4);
  assert.equal(d1.fallbackUsed, false);
  assert.ok(!d1.questionIds.includes('go:msq-1')); // keyed MCQs only

  // Deterministic return on reload
  const d1Again = getOrGenerateDailyChallenge(db, index, '2026-12-31');
  assert.deepEqual(d1Again.questionIds, d1.questionIds);

  // Submitting updates Daily Challenge record and streak
  const session = startDailyChallengeTest(db, index, '2026-12-31');
  submitTestSession(db, index, session.id);
  assert.ok(db.pyqDailyChallenges?.['2026-12-31']?.completedAt);
  assert.equal(computeDailyStreak(db, '2026-12-31'), 1);
});

test('getOrGenerateDailyChallenge rebalances cleanly and sets fallbackUsed when buckets are short', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index = makeDailyIndex();
  const d = getOrGenerateDailyChallenge(db, index, '2026-12-30');
  assert.equal(d.questionIds.length, 15);
  assert.equal(d.fallbackUsed, true);
  assert.ok(d.fallbackReason && d.fallbackReason.includes('Rebalanced'));
});
