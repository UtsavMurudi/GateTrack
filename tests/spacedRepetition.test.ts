import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SR_INTERVALS,
  applyFsrsRevisionReview,
  blockMatchesRevisionRow,
  createRevisionRow,
  findMatchingRevisionIndex,
  revertRevisionReviewByDate,
  sortRevisionsByUrgency,
  upsertRevisionReviewByDate,
} from '../server/services/spacedRepetition.js';

test('SR intervals match [3,7,14,30,60,120,180,240]', () => {
  assert.deepEqual([...SR_INTERVALS], [3, 7, 14, 30, 60, 120, 180, 240]);
});

test('auto-rise urgency sorting places overdue low-confidence chapters first', () => {
  const upcoming = createRevisionRow({
    id: 'u1',
    subjectId: 's1',
    subjectName: 'Algo',
    chapterTitle: 'Greedy',
    date: '2026-12-22',
    stageIndex: 1, // 7d -> due 2026-12-29
    confidence: 'high',
  });
  const dueMed = createRevisionRow({
    id: 'u2',
    subjectId: 's2',
    subjectName: 'OS',
    chapterTitle: 'Scheduling',
    date: '2026-12-16',
    stageIndex: 1, // 7d -> due 2026-12-23
    confidence: 'medium',
  });
  const overdueLow = createRevisionRow({
    id: 'u3',
    subjectId: 's3',
    subjectName: 'DBMS',
    chapterTitle: 'Normalization',
    date: '2026-12-01',
    stageIndex: 2, // 14d -> due 2026-12-15 (overdue!)
    confidence: 'low',
  });

  const sorted = sortRevisionsByUrgency([upcoming, dueMed, overdueLow], '2026-12-23');
  assert.deepEqual(
    sorted.map((r) => r.id),
    ['u3', 'u2', 'u1'],
  );
  assert.equal(sorted[0].isDue, true);
  assert.equal(sorted[0].daysOverdue, 8);
  assert.equal(sorted[2].isDue, false);
});

test('completedDate defaults to date, stays preserved across reviews, and backfills legacy rows', () => {
  const row = createRevisionRow({
    id: 'c1',
    subjectId: 'os',
    subjectName: 'Operating Systems',
    chapterTitle: 'Deadlocks',
    date: '2026-11-10',
    completedDate: '2026-11-01',
    stageIndex: 0,
  });
  assert.equal(row.completedDate, '2026-11-01');
  assert.equal(row.lastRevisedDate, '2026-11-10');
  assert.equal(row.nextDueDate, '2026-11-13');

  const afterFsrs = applyFsrsRevisionReview(row, 'high', '2026-11-13');
  assert.equal(afterFsrs.completedDate, '2026-11-01');
  assert.equal(afterFsrs.lastRevisedDate, '2026-11-13');

  const defaulted = createRevisionRow({
    id: 'c2',
    subjectId: 'os',
    subjectName: 'Operating Systems',
    chapterTitle: 'Threads',
    date: '2026-11-05',
  });
  assert.equal(defaulted.completedDate, '2026-11-05');

  // Legacy row missing completedDate should backfill from its original lastRevisedDate
  const legacy = { ...defaulted, completedDate: undefined };
  const afterLegacyReview = applyFsrsRevisionReview(legacy, 'medium', '2026-11-20');
  assert.equal(afterLegacyReview.completedDate, '2026-11-05');
  assert.equal(afterLegacyReview.lastRevisedDate, '2026-11-20');
});

test('revertRevisionReviewByDate restores exact previous FSRS state and metadata', () => {
  const initial = createRevisionRow({
    id: 'r1',
    subjectId: 'os',
    subjectName: 'Operating Systems',
    chapterTitle: 'Paging',
    date: '2026-12-20',
    stageIndex: 1,
    confidence: 'medium',
  });
  const afterReview = applyFsrsRevisionReview(initial, 'high', '2026-12-25');
  assert.equal(afterReview.history.length, 1);
  assert.equal(afterReview.confidence, 'high');
  assert.equal(afterReview.lastRevisedDate, '2026-12-25');

  const reverted = revertRevisionReviewByDate(afterReview, '2026-12-25');
  assert.ok(reverted);
  assert.equal(reverted.history.length, 0);
  assert.equal(reverted.confidence, 'medium');
  assert.equal(reverted.stageIndex, initial.stageIndex);
  assert.equal(reverted.intervalDays, initial.intervalDays);
  assert.equal(reverted.lastRevisedDate, '2026-12-20');
  assert.equal(reverted.nextDueDate, initial.nextDueDate);
  assert.equal(reverted.totalRevisions, 0);
  assert.deepEqual(reverted.fsrs, initial.fsrs);

  assert.equal(revertRevisionReviewByDate(initial, '2026-12-25'), null);
});

test('revision block matching falls back to subject + chapter title for stale revisionId', () => {
  const row = createRevisionRow({
    id: 'rev-new',
    subjectId: 'os',
    subjectName: 'Operating System',
    chapterTitle: 'Basics of OS',
    date: '2026-12-22',
  });
  const staleBlock = {
    type: 'revision',
    revisionId: 'rev-old-deleted',
    subjectId: 'os',
    title: 'Revise: Basics of OS',
  };
  assert.equal(blockMatchesRevisionRow(staleBlock, row), true);
  assert.equal(findMatchingRevisionIndex([row], staleBlock), 0);

  const otherBlock = {
    type: 'revision',
    revisionId: 'rev-other',
    subjectId: 'dbms',
    title: 'Revise: Basics of OS',
  };
  assert.equal(blockMatchesRevisionRow(otherBlock, row), false);
});

test('C2-BUG-9: upsert and revert preserve later manual overrideStageIndex during replay', () => {
  const initial = createRevisionRow({
    id: 'r-ov',
    subjectId: 'os',
    subjectName: 'Operating Systems',
    chapterTitle: 'Memory',
    date: '2026-12-01',
    stageIndex: 0,
    confidence: 'medium',
  });
  let row = applyFsrsRevisionReview(initial, 'medium', '2026-12-05');
  row = applyFsrsRevisionReview(row, 'medium', '2026-12-10', 'manual jump', 0.9, 5); // 120d
  assert.equal(row.history[1].overrideStageIndex, 5);
  assert.equal(row.stageIndex, 5);
  assert.equal(row.intervalDays, 120);

  // Edit the earlier review on 2026-12-05 -> 2026-12-10 manual override must survive replay
  const updated = upsertRevisionReviewByDate(row, 'high', '2026-12-05', undefined, 0.9);
  assert.equal(updated.stageIndex, 5);
  assert.equal(updated.intervalDays, 120);
  assert.equal(updated.history[1].overrideStageIndex, 5);

  // Revert the earlier review on 2026-12-05 -> 2026-12-10 manual override must survive replay
  const reverted = revertRevisionReviewByDate(updated, '2026-12-05');
  assert.ok(reverted);
  assert.equal(reverted.stageIndex, 5);
  assert.equal(reverted.intervalDays, 120);
  assert.equal(reverted.history[0].overrideStageIndex, 5);
});
