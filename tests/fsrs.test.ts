import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeRetrievability,
  daysForRetrievability,
  initFsrsStateFromLegacy,
  nextIntervalFromStability,
  remainingDaysForRetrievability,
  stepFsrs,
} from '../server/services/fsrs.js';
import {
  applyFsrsRevisionReview,
  createRevisionRow,
  enrichRevisionRow,
} from '../server/services/spacedRepetition.js';

test('FSRS-6 forgetting curve drops to ~90% at t = stability', () => {
  const r = computeRetrievability(14, 14);
  assert.ok(r > 0.89 && r < 0.91, `Expected ~0.90, got ${r}`);
});

test('stepFsrs increases interval on Good, keeps conservative on Hard, repairs on Again', () => {
  const base = initFsrsStateFromLegacy(7, 'medium', 1);
  const good = stepFsrs(base, 3, 7, 0.9);
  const hard = stepFsrs(base, 2, 7, 0.9);
  const again = stepFsrs(base, 1, 7, 0.9);

  assert.ok(good.intervalDays > hard.intervalDays);
  assert.ok(again.intervalDays <= 3);
  assert.equal(again.nextState.lapses, 1);
});

test('higher desiredRetention produces shorter scheduled intervals', () => {
  const i85 = nextIntervalFromStability(20, 0.85);
  const i90 = nextIntervalFromStability(20, 0.9);
  const i94 = nextIntervalFromStability(20, 0.94);
  assert.ok(i85 > i90 && i90 > i94, `Expected ${i85} > ${i90} > ${i94}`);
});

test('applyFsrsRevisionReview migrates legacy rows and supports manual stage override', () => {
  const legacy = createRevisionRow({
    id: 'r1',
    subjectId: 'os',
    subjectName: 'OS',
    chapterTitle: 'Paging',
    date: '2026-12-01',
    stageIndex: 2, // 14d
    confidence: 'medium',
  });
  const next = applyFsrsRevisionReview(legacy, 'high', '2026-12-15', 'Felt sharp', 0.9);
  assert.ok(next.fsrs && next.fsrs.stability > 0 && next.fsrs.reps >= 1);
  assert.ok(next.intervalDays >= 14);

  const enriched = enrichRevisionRow(next, '2026-12-20');
  assert.equal(typeof enriched.retrievabilityPct, 'number');
  assert.ok((enriched.retrievabilityPct ?? 0) > 50);

  const overridden = applyFsrsRevisionReview(next, 'medium', '2026-12-20', undefined, 0.9, 5);
  assert.equal(overridden.stageIndex, 5);
  assert.equal(overridden.intervalDays, 120);
});

test('enrichRevisionRow includes live previewIntervals honoring desiredRetention', () => {
  const row = createRevisionRow({
    id: 'r2',
    subjectId: 'os',
    subjectName: 'OS',
    chapterTitle: 'Basics of OS',
    date: '2026-12-01',
    stageIndex: 0, // 3d
    confidence: 'medium',
  });
  const e90 = enrichRevisionRow(row, '2026-12-05', 0.9);
  const e94 = enrichRevisionRow(row, '2026-12-05', 0.94);

  assert.ok(e90.previewIntervals);
  assert.ok(e94.previewIntervals);
  assert.ok(e90.previewIntervals.low <= 3);
  assert.ok(e90.previewIntervals.medium > e90.previewIntervals.low);
  assert.ok(e90.previewIntervals.high > e90.previewIntervals.medium);
  assert.ok(e94.previewIntervals.high <= e90.previewIntervals.high);
  assert.equal(
    e90.previewIntervals.high,
    applyFsrsRevisionReview(row, 'high', '2026-12-05', undefined, 0.9).intervalDays,
  );
  assert.equal(
    e90.previewIntervals.medium,
    applyFsrsRevisionReview(row, 'medium', '2026-12-05', undefined, 0.9).intervalDays,
  );
  assert.equal(
    e90.previewIntervals.low,
    applyFsrsRevisionReview(row, 'low', '2026-12-05', undefined, 0.9).intervalDays,
  );
});

test('daysForRetrievability inverts computeRetrievability across thresholds and clamps remaining days', () => {
  const stability = 12;
  assert.ok(Math.abs(daysForRetrievability(stability, 0.9) - stability) < 0.05);

  for (const target of [0.95, 0.9, 0.8, 0.7, 0.5]) {
    const t = daysForRetrievability(stability, target);
    const r = computeRetrievability(t, stability);
    assert.ok(Math.abs(r - target) < 0.002, `target=${target}, t=${t}, r=${r}`);
  }

  assert.equal(remainingDaysForRetrievability(stability, 15, 0.9), 0);
  const rem80 = remainingDaysForRetrievability(stability, 4, 0.8);
  assert.ok(rem80 > 0);
  assert.ok(Math.abs(rem80 - (daysForRetrievability(stability, 0.8) - 4)) < 1e-6);
});
