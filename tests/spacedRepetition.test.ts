import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SR_INTERVALS,
  applyFsrsRevisionReview,
  applyRevisionReview,
  createRevisionRow,
  sortRevisionsByUrgency,
} from '../server/services/spacedRepetition.js';

test('SR intervals match [3,7,14,30,60,120,180,240]', () => {
  assert.deepEqual([...SR_INTERVALS], [3, 7, 14, 30, 60, 120, 180, 240]);
});

test('High advances 1 stage, Medium repeats, Low steps back 1 stage with Repair action', () => {
  let row = createRevisionRow({
    id: 'r1',
    subjectId: 'os',
    subjectName: 'Operating Systems',
    chapterTitle: 'Paging',
    date: '2026-12-01',
    stageIndex: 3, // 30d
    confidence: 'medium',
  });
  assert.equal(row.intervalDays, 30);

  // Medium repeats stage 3 (30d)
  row = applyRevisionReview(row, 'medium', '2026-12-31');
  assert.equal(row.stageIndex, 3);
  assert.equal(row.intervalDays, 30);
  assert.equal(row.nextDueDate, '2027-01-30');

  // High advances stage 3 -> 4 (60d)
  row = applyRevisionReview(row, 'high', '2027-01-30');
  assert.equal(row.stageIndex, 4);
  assert.equal(row.intervalDays, 60);
  assert.equal(row.nextDueDate, '2027-03-31');

  // Low steps back stage 4 -> 3 (30d) and attaches Low Step-Back Repair
  row = applyRevisionReview(row, 'low', '2027-03-31');
  assert.equal(row.stageIndex, 3);
  assert.equal(row.intervalDays, 30);
  assert.equal(row.lastStepBack, true);
  assert.match(row.actionMethod, /Low Step-Back Repair/);

  // Floor at stage 0 (3d) when already at stage 0
  let floorRow = createRevisionRow({
    id: 'r2',
    subjectId: 'dbms',
    subjectName: 'DBMS',
    chapterTitle: 'Keys',
    date: '2026-12-20',
    stageIndex: 0,
  });
  floorRow = applyRevisionReview(floorRow, 'low', '2026-12-23');
  assert.equal(floorRow.stageIndex, 0);
  assert.equal(floorRow.intervalDays, 3);
  assert.equal(floorRow.nextDueDate, '2026-12-26');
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
  const afterLegacyReview = applyRevisionReview(legacy, 'medium', '2026-11-20');
  assert.equal(afterLegacyReview.completedDate, '2026-11-05');
  assert.equal(afterLegacyReview.lastRevisedDate, '2026-11-20');
});
