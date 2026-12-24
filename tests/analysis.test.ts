import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  buildFinalWarSheetHtml,
  computeCalibrationInsights,
  syncPostMortemsFromSnapshot,
} from '../server/services/analysis.js';

test('syncPostMortemsFromSnapshot queues synced tests and enriches from optional questionDetails', () => {
  const db = createEmptyDatabase('+0530');
  db.gateGrindSnapshot = {
    capturedAt: '2026-12-24T00:00:00Z',
    routesScanned: [],
    aptitude: { topics: [] },
    lists: [],
    tests: [
      {
        attemptId: 'att-1',
        title: 'OS Subject Test 1',
        kind: 'subject_test',
        status: 'completed',
        score: 20,
        maxScore: 30,
        dateHint: '2026-12-20',
        questionDetails: [
          { questionRef: 'Q2', status: 'wrong', topic: 'Deadlocks', marks: 2 },
          { questionRef: 'Q5', status: 'unattempted', topic: 'Paging', marks: 1 },
          { questionRef: 'Q8', status: 'correct', topic: 'CPU', timeSeconds: 300 },
        ],
      },
      {
        attemptId: 'att-2',
        title: 'Summary Only Test',
        kind: 'regular_mock',
        status: 'completed',
        score: 45,
        maxScore: 100,
      },
    ],
  };

  const res = syncPostMortemsFromSnapshot(db);
  assert.equal(res.created, 2);
  assert.equal(res.enriched, 1);
  const pm1 = res.postMortems.find((p) => p.testKey === 'att-1');
  assert.ok(pm1);
  assert.equal(pm1.items.length, 3);
  assert.ok(pm1.items.some((i) => i.bucket === 'lucky_slow' && i.questionRef === 'Q8'));

  // Idempotent on second run
  const res2 = syncPostMortemsFromSnapshot(db);
  assert.equal(res2.created, 0);
});

test('computeCalibrationInsights flags overconfident subjects and War Sheet escapes HTML', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'os',
      code: 'OS',
      name: 'Operating System',
      order: 1,
      pyqTarget: 100,
      pyqSolved: 20,
      pyqAccuracyPct: 55,
      chapters: [],
      dpps: [],
      pyqLogs: [],
    },
  ];
  db.revisions = [
    {
      id: 'r1',
      subjectId: 'os',
      subjectName: 'OS',
      chapterTitle: 'Paging',
      stageIndex: 3,
      intervalDays: 30,
      lastRevisedDate: '2026-12-01',
      nextDueDate: '2026-12-31',
      confidence: 'high',
      totalRevisions: 2,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [],
    },
  ];
  db.mistakes = [
    {
      id: 'm1',
      bucket: 'S',
      subjectCode: 'OS',
      prompt: 'Check <NOT> keyword',
      fixRule: 'Underline negative words',
      resolved: false,
      createdAt: '2026-12-24T00:00:00Z',
      reviewedCount: 0,
    },
  ];

  const cal = computeCalibrationInsights(db);
  assert.equal(cal[0].status, 'overconfident');
  assert.equal(cal[0].gap, 35);

  const html = buildFinalWarSheetHtml(db, '2026-12-24');
  assert.match(html, /&lt;NOT&gt;/);
  assert.match(html, /Pre-Mock 10-Minute Checklist/);
  assert.match(html, /Calibration Alerts/);
});
