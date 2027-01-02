import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAccuracyRadarData,
  pickAxisJumpIndex,
  type RadarTestItem,
} from '../src/utils/testRadar.js';
import type { Subject } from '../server/types.js';

function makeSubject(id: string, code: string, name: string, chapters: Array<[string, string]>): Pick<Subject, 'id' | 'code' | 'name' | 'chapters'> {
  return {
    id,
    code,
    name,
    chapters: chapters.map(([cid, title], idx) => ({
      id: cid,
      subjectId: id,
      title,
      order: idx + 1,
      lectures: [],
    })),
  };
}

const SUBJECTS = [
  makeSubject('sub-os', 'OS', 'Operating Systems', [
    ['ch-cpu', 'CPU Scheduling'],
    ['ch-mem', 'Memory Management'],
  ]),
  makeSubject('sub-dbms', 'DBMS', 'Databases', [
    ['ch-tx', 'Transactions'],
    ['ch-sql', 'SQL & Algebra'],
  ]),
  makeSubject('sub-algo', 'ALGO', 'Algorithms', [
    ['ch-dp', 'Dynamic Programming'],
  ]),
];

test('buildAccuracyRadarData groups multi-subject tests by subject code and counts all questions in ceiling', () => {
  const items: RadarTestItem[] = [
    { subjectId: 'sub-os', chapterId: 'ch-cpu', marks: 2, correct: true },
    { subjectId: 'sub-os', chapterId: 'ch-mem', marks: 1, correct: false },
    { subjectId: 'sub-os', chapterId: 'ch-mem', marks: 2, correct: null, skipped: true },
    { subjectId: 'sub-dbms', chapterId: 'ch-tx', marks: 2, correct: true },
    { subjectId: 'sub-dbms', chapterId: 'ch-sql', marks: 1, correct: null, selfChecked: true },
    { subjectId: 'sub-algo', chapterId: 'ch-dp', marks: 2, correct: true },
  ];

  const byQs = buildAccuracyRadarData(items, SUBJECTS, 'questions');
  assert.equal(byQs.mode, 'subjects');
  assert.equal(byQs.maxTotal, 3);
  assert.deepEqual(byQs.axes.map((a) => a.shortLabel), ['OS', 'DBMS', 'ALGO']);

  const os = byQs.axes[0];
  assert.equal(os.total, 3);
  assert.equal(os.correct, 1);
  assert.equal(os.wrongCount, 1);
  assert.equal(os.skippedCount, 1);
  assert.equal(os.accuracyPct, 33);

  const dbms = byQs.axes[1];
  assert.equal(dbms.total, 2);
  assert.equal(dbms.correct, 1);
  assert.equal(dbms.selfCheckCount, 1);
  assert.equal(dbms.accuracyPct, 50);

  const byMarks = buildAccuracyRadarData(items, SUBJECTS, 'marks');
  assert.equal(byMarks.maxTotal, 5);
  assert.equal(byMarks.axes[0].total, 5);
  assert.equal(byMarks.axes[0].correct, 2);
  assert.equal(byMarks.axes[0].accuracyPct, 40);
  assert.equal(byMarks.axes[1].total, 3);
  assert.equal(byMarks.axes[1].correct, 2);
});

test('buildAccuracyRadarData switches to chapters when test covers a single subject', () => {
  const items: RadarTestItem[] = [
    { subjectId: 'sub-os', chapterId: 'ch-cpu', marks: 1, correct: true },
    { subjectId: 'sub-os', chapterId: 'ch-cpu', marks: 2, correct: true },
    { subjectId: 'sub-os', chapterId: 'ch-mem', marks: 2, correct: false },
    { subjectId: 'sub-os', chapterId: 'ch-unmapped', marks: 1, correct: null, skipped: true },
  ];

  const data = buildAccuracyRadarData(items, SUBJECTS, 'questions');
  assert.equal(data.mode, 'chapters');
  assert.deepEqual(data.axes.map((a) => a.label), ['CPU Scheduling', 'Memory Management', 'Unassigned']);
  assert.equal(data.axes[0].accuracyPct, 100);
});

test('buildAccuracyRadarData falls back to topicHint when single subject maps to one chapter', () => {
  const items: RadarTestItem[] = [
    { subjectId: 'sub-algo', chapterId: 'ch-dp', topicHint: 'Knapsack', marks: 2, correct: true },
    { subjectId: 'sub-algo', chapterId: 'ch-dp', topicHint: 'LCS', marks: 1, correct: false },
    { subjectId: 'sub-algo', chapterId: 'ch-dp', topicHint: 'Matrix Chain', marks: 2, correct: null, skipped: true },
  ];

  const data = buildAccuracyRadarData(items, SUBJECTS, 'questions');
  assert.equal(data.mode, 'topics');
  assert.deepEqual(data.axes.map((a) => a.label), ['Knapsack', 'LCS', 'Matrix Chain']);
});

test('buildAccuracyRadarData caps at top 9 axes plus Other when more than 10 exist', () => {
  const items: RadarTestItem[] = Array.from({ length: 12 }, (_, idx) => ({
    subjectHint: `Subject ${String(idx + 1).padStart(2, '0')}`,
    marks: (idx === 0 ? 2 : 1) as 1 | 2,
    correct: idx % 2 === 0,
  }));

  const data = buildAccuracyRadarData(items, [], 'questions');
  assert.equal(data.axes.length, 10);
  const other = data.axes[9];
  assert.equal(other.shortLabel, 'Other');
  assert.equal(other.label, 'Other (3 subjects)');
  assert.equal(other.questionCount, 3);
  assert.equal(other.questionIndices.length, 3);
});

test('pickAxisJumpIndex prefers wrong, then skipped, then self-check, then first question', () => {
  const items: RadarTestItem[] = [
    { subjectId: 'sub-os', chapterId: 'ch-cpu', marks: 1, correct: true },
    { subjectId: 'sub-os', chapterId: 'ch-cpu', marks: 1, correct: null, skipped: true },
    { subjectId: 'sub-os', chapterId: 'ch-cpu', marks: 1, correct: false },
  ];
  const data = buildAccuracyRadarData(items, SUBJECTS, 'questions');
  assert.equal(pickAxisJumpIndex(data.axes[0], items), 2);
});
