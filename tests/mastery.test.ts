import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeOverallMastery,
  computeSubjectMastery,
  normalizeWeights,
} from '../server/services/mastery.js';
import type { Subject } from '../server/types.js';

function baseSubject(): Subject {
  return {
    id: 's1',
    code: 'OS',
    name: 'Operating Systems',
    order: 1,
    pyqTarget: 100,
    pyqSolved: 50,
    pyqLogs: [],
    dpps: [
      { id: 'd1', subjectId: 's1', title: 'DPP 1', estimatedMinutes: 45, completed: true },
      { id: 'd2', subjectId: 's1', title: 'DPP 2', estimatedMinutes: 45, completed: false },
    ],
    chapters: [
      {
        id: 'c1',
        subjectId: 's1',
        title: 'Ch 1',
        order: 1,
        lectures: [
          { id: 'l1', title: 'L1', order: 1, durationMinutes: 90, completed: true },
          { id: 'l2', title: 'L2', order: 2, durationMinutes: 90, completed: true },
          { id: 'l3', title: 'L3', order: 3, durationMinutes: 90, completed: false },
          { id: 'l4', title: 'L4', order: 4, durationMinutes: 90, completed: false },
        ],
      },
    ],
  };
}

test('default 40/20/40 mastery computes exact weighted score', () => {
  const res = computeSubjectMastery(baseSubject());
  // lectures = 50% * 0.4 = 20, dpps = 50% * 0.2 = 10, pyqs = 50% * 0.4 = 20 -> 50%
  assert.equal(res.lecturesPct, 50);
  assert.equal(res.dppsPct, 50);
  assert.equal(res.pyqPct, 50);
  assert.equal(res.masteryPct, 50);
  assert.deepEqual(res.effectiveWeights, { lectures: 40, dpps: 20, pyqs: 40 });
});

test('re-normalizes cleanly when a bucket has zero denominator', () => {
  const subj = baseSubject();
  subj.dpps = []; // 0 DPPs -> 40/40 re-normalizes to 50/50
  subj.pyqSolved = 100; // 100%
  const res = computeSubjectMastery(subj);
  assert.deepEqual(res.effectiveWeights, { lectures: 50, dpps: 0, pyqs: 50 });
  assert.equal(res.masteryPct, 75);
});

test('supports custom normalized weights and overall summary', () => {
  const weights = normalizeWeights({ lectures: 60, dpps: 10, pyqs: 30 });
  assert.deepEqual(weights, { lectures: 60, dpps: 10, pyqs: 30 });

  const s1 = baseSubject();
  s1.pyqSolved = 100; // L=50, D=50, P=100 => 30 + 5 + 30 = 65%
  const s1m = computeSubjectMastery(s1, weights);
  assert.equal(s1m.masteryPct, 65);

  const overall = computeOverallMastery([s1], weights);
  assert.equal(overall.overallPct, 65);
  assert.equal(overall.lecturesDone, 2);
  assert.equal(overall.dppsDone, 1);
  assert.equal(overall.pyqSolved, 100);
});

test('normalizeWeights falls back cleanly on NaN or invalid values', () => {
  const res = normalizeWeights({
    lectures: Number.NaN,
    dpps: 'abc' as unknown as number,
    pyqs: -10,
  });
  assert.deepEqual(res, { lectures: 40, dpps: 20, pyqs: 40 });
});
