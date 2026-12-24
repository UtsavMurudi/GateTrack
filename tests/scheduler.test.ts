import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  addManualBlockToDate,
  buildScheduleFromDate,
  clampPaceFactor,
  closeDay,
  computeBlockEffectiveAdjustedMinutes,
  computeEwma,
  computeGoalSummary,
  ensureTimetableInitialized,
  rebuildTodayPlan,
  removeBlockFromDate,
  syncBlocksForEntity,
} from '../server/services/scheduler.js';
import type { Subject } from '../server/types.js';

function makeSubject(id: string, code: string, name: string, order: number, durations: number[]): Subject {
  return {
    id,
    code,
    name,
    order,
    pyqTarget: 30,
    pyqSolved: 0,
    pyqLogs: [],
    dpps: [
      {
        id: `dpp-${id}-1`,
        subjectId: id,
        chapterTag: `${code} Core`,
        title: `${code} DPP 01`,
        estimatedMinutes: 45,
        completed: false,
      },
    ],
    chapters: [
      {
        id: `ch-${id}-1`,
        subjectId: id,
        title: `${code} Core`,
        order: 1,
        lectures: durations.map((d, idx) => ({
          id: `lec-${id}-${idx + 1}`,
          title: `${code} Lec ${idx + 1}`,
          order: idx + 1,
          durationMinutes: d,
          completed: false,
        })),
      },
    ],
  };
}

test('packs whole blocks only without splitting lectures and interleaves active subjects', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 200;
  db.settings.weekendCapacityMinutes = 200;
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 95, 85]),
    makeSubject('s2', 'DBMS', 'Database Systems', 2, [95, 90, 80]),
    makeSubject('s3', 'ALGO', 'Algorithms', 3, [90, 85, 90]),
  ];
  db.settings.activeSubjectIds = ['s1', 's2', 's3'];

  const plans = buildScheduleFromDate(db, '2026-12-23', 7);
  const day1 = plans[0];

  assert.ok(day1.adjustedMinutes <= day1.capacityMinutes);
  for (const plan of plans) {
    for (const blk of plan.blocks) {
      if (blk.type === 'lecture') {
        const orig = db.subjects
          .flatMap((s) => s.chapters)
          .flatMap((c) => c.lectures)
          .find((l) => l.id === blk.lectureId);
        assert.ok(orig);
        assert.equal(blk.plannedMinutes, orig.durationMinutes);
      }
    }
  }
  const day1Subjects = new Set(day1.blocks.map((b) => b.subjectId));
  assert.ok(day1Subjects.size >= 2);
});

test('Frozen Today invariant preserves non-empty today plan when initialized again', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 90]),
    makeSubject('s2', 'CN', 'Computer Networks', 2, [90, 90]),
  ];
  db.settings.activeSubjectIds = ['s1', 's2'];

  const first = ensureTimetableInitialized(db, '2026-12-23', 7);
  assert.equal(first.todayPlan.frozen, true);
  const originalBlockIds = first.todayPlan.blocks.map((b) => b.id);

  db.subjects[0].chapters[0].lectures.unshift({
    id: 'lec-urgent',
    title: 'Urgent Extra Lec',
    order: 0,
    durationMinutes: 60,
    completed: false,
  });

  const second = ensureTimetableInitialized(db, '2026-12-23', 7);
  assert.deepEqual(
    second.todayPlan.blocks.map((b) => b.id),
    originalBlockIds,
  );
  assert.equal(second.todayPlan.frozen, true);
});

test('Close Day updates EWMA (alpha=0.35, clamped 0.4..2.5) and recalculates ONLY date > today', () => {
  assert.equal(clampPaceFactor(0.1), 0.4);
  assert.equal(clampPaceFactor(5.0), 2.5);
  assert.equal(computeEwma(1.0, 1.4, 0.35), 1.14);

  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.settings.weekendCapacityMinutes = 240;
  db.settings.paceEwmaAlpha = 0.35;
  db.meta.currentPaceFactor = 1.0;
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [100, 100, 100]),
    makeSubject('s2', 'DBMS', 'Database Systems', 2, [100, 100, 100]),
  ];
  db.settings.activeSubjectIds = ['s1', 's2'];

  const init = ensureTimetableInitialized(db, '2026-12-23', 7);
  const todaySnapshotBefore = JSON.stringify(init.todayPlan.blocks.map((b) => b.id));
  const firstBlock = init.todayPlan.blocks[0];
  firstBlock.status = 'completed';

  const result = closeDay(
    db,
    {
      date: '2026-12-23',
      blockOverrides: [{ blockId: firstBlock.id, actualMinutes: 150, completed: true }],
    },
    '2026-12-23',
    7,
  );

  assert.equal(result.dailyPaceFactor, 1.5);
  assert.equal(result.newEwma, 1.175);
  assert.equal(db.meta.currentPaceFactor, 1.175);
  assert.equal(JSON.stringify(db.timetable['2026-12-23'].blocks.map((b) => b.id)), todaySnapshotBefore);
  assert.equal(db.timetable['2026-12-23'].closed, true);
  assert.ok(result.recalculatedDates.every((d) => d > '2026-12-23'));

  const tomorrow = db.timetable['2026-12-24'];
  const tomorrowLecture = tomorrow.blocks.find((b) => b.type === 'lecture');
  assert.ok(tomorrowLecture);
  assert.equal(tomorrowLecture.adjustedMinutes, 118);
});

test('smooth rollover after missed days never overloads next day past capacity', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 180;
  db.settings.weekendCapacityMinutes = 180;
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [80, 80, 80]),
    makeSubject('s2', 'DBMS', 'Database Systems', 2, [80, 80, 80]),
  ];
  db.settings.activeSubjectIds = ['s1', 's2'];

  ensureTimetableInitialized(db, '2026-12-20', 7);
  const rolled = ensureTimetableInitialized(db, '2026-12-23', 7);

  assert.ok(rolled.todayPlan.adjustedMinutes <= rolled.todayPlan.capacityMinutes);
  for (const plan of rolled.futurePlans) {
    assert.ok(plan.adjustedMinutes <= plan.capacityMinutes);
  }
});

test('empty activeSubjectIds prompts user instead of scheduling all subjects', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [90]),
    makeSubject('s2', 'CN', 'Computer Networks', 2, [90]),
  ];
  db.settings.activeSubjectIds = [];

  const summary = computeGoalSummary(db, '2026-12-24');
  assert.equal(summary.status, 'no_active_subjects');
  assert.equal(summary.activeSubjectCount, 0);

  const init = ensureTimetableInitialized(db, '2026-12-24', 5);
  assert.equal(init.todayPlan.blocks.length, 0);

  // Adding an active subject auto-populates the previously empty unclosed Today plan.
  db.settings.activeSubjectIds = ['s1'];
  const after = ensureTimetableInitialized(db, '2026-12-24', 5);
  assert.ok(after.todayPlan.blocks.length > 0);
  assert.ok(after.todayPlan.blocks.every((b) => b.subjectId === 's1'));
});

test('chapter-linked DPPs follow immediately after their chapter lectures, and PYQs follow after chapters+DPPs when enabled', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 600;
  db.settings.weekendCapacityMinutes = 600;
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: true,
    includePyqs: true,
    includeRevisions: false,
  };
  const subj: Subject = {
    id: 's1',
    code: 'EM',
    name: 'Engineering Math',
    order: 1,
    pyqTarget: 30,
    pyqSolved: 0,
    pyqLogs: [],
    chapters: [
      {
        id: 'ch1',
        subjectId: 's1',
        title: 'Calculus',
        order: 1,
        lectures: [
          { id: 'l1', title: 'Calc 1', order: 1, durationMinutes: 60, completed: false },
          { id: 'l2', title: 'Calc 2', order: 2, durationMinutes: 60, completed: false },
        ],
      },
      {
        id: 'ch2',
        subjectId: 's1',
        title: 'Linear Algebra',
        order: 2,
        lectures: [
          { id: 'l3', title: 'LA 1', order: 1, durationMinutes: 60, completed: false },
        ],
      },
    ],
    dpps: [
      { id: 'd-unlinked', subjectId: 's1', title: 'Mixed DPP', estimatedMinutes: 40, completed: false },
      { id: 'd-ch1', subjectId: 's1', chapterTag: 'Calculus', title: 'Calc DPP', estimatedMinutes: 45, completed: false },
      { id: 'd-ch2', subjectId: 's1', chapterId: 'ch2', title: 'LA DPP', estimatedMinutes: 45, completed: false },
    ],
  };
  db.subjects = [subj];
  db.settings.activeSubjectIds = ['s1'];

  const [day1] = buildScheduleFromDate(db, '2026-12-24', 2);
  const titles = day1.blocks.map((b) => b.title);
  assert.deepEqual(titles, [
    'Calc 1',
    'Calc 2',
    'Calc DPP',
    'LA 1',
    'LA DPP',
    'Mixed DPP',
    'EM PYQ Set 1',
    'EM PYQ Set 2',
  ]);
});

test('per-subject deadlines drive urgency weighting, over-capacity status, and drop completed active subjects', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 180;
  db.settings.weekendCapacityMinutes = 180;
  db.subjects = [
    makeSubject('s1', 'DL', 'Digital Logic', 1, [90, 90, 90, 90]), // 360 + 45 = 405m
    makeSubject('s2', 'PDS', 'Programming DS', 2, [90, 90]), // 180 + 45 = 225m
    makeSubject('s3', 'DONE', 'Done Subject', 3, []),
  ];
  db.subjects[2].dpps = [];
  db.settings.activeSubjectIds = ['s1', 's2', 's3'];
  db.settings.subjectTargetDates = {
    s1: '2026-12-26', // 2 days -> 203m/day
    s2: '2027-01-03', // 10 days -> 23m/day
  };

  const summary = computeGoalSummary(db, '2026-12-24');
  assert.deepEqual(summary.completedSubjectIds, ['s3']);
  assert.equal(summary.activeSubjectCount, 2);
  assert.equal(summary.requiredMinutesPerDay, 203 + 23);
  assert.equal(summary.status, 'behind');
  assert.ok(summary.daysBehind >= 1);

  // Today stays capped at daily capacity (180m) and prioritizes urgent s1 first.
  const [day1] = buildScheduleFromDate(db, '2026-12-24', 5);
  assert.ok(day1.adjustedMinutes <= 180);
  assert.equal(day1.blocks[0].subjectId, 's1');
});

test('supports 4+ active subjects without hidden 2-3 cap', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 400;
  db.settings.weekendCapacityMinutes = 400;
  db.settings.parallelSubjectsCap = 2; // legacy cap must NOT restrict active subjects
  db.subjects = [
    makeSubject('s1', 'S1', 'Subject 1', 1, [60]),
    makeSubject('s2', 'S2', 'Subject 2', 2, [60]),
    makeSubject('s3', 'S3', 'Subject 3', 3, [60]),
    makeSubject('s4', 'S4', 'Subject 4', 4, [60]),
  ];
  db.settings.activeSubjectIds = ['s1', 's2', 's3', 's4'];

  const [day1] = buildScheduleFromDate(db, '2026-12-24', 2);
  const distinct = new Set(day1.blocks.map((b) => b.subjectId));
  assert.equal(distinct.size, 4);
});

test('rebuildTodayPlan preserves completed and locked blocks while manual add/remove leave curriculum intact', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 90]),
    makeSubject('s2', 'CN', 'Computer Networks', 2, [90, 90]),
  ];
  db.settings.activeSubjectIds = ['s1'];

  const init = ensureTimetableInitialized(db, '2026-12-24', 5);
  const first = init.todayPlan.blocks[0];
  first.status = 'completed';

  // Manually pin a lecture from inactive subject s2
  const added = addManualBlockToDate(db, '2026-12-24', {
    type: 'lecture',
    subjectId: 's2',
    chapterId: 'ch-s2-1',
    lectureId: 'lec-s2-1',
  });
  assert.equal(added.block.locked, true);

  // Duplicate pin rejected
  assert.throws(() =>
    addManualBlockToDate(db, '2026-12-24', {
      type: 'lecture',
      subjectId: 's2',
      chapterId: 'ch-s2-1',
      lectureId: 'lec-s2-1',
    }),
  );

  // Switch active list and rebuild Today -> completed s1 block + pinned s2 block survive
  db.settings.activeSubjectIds = [];
  const rebuilt = rebuildTodayPlan(db, '2026-12-24', 5);
  const survivingIds = new Set(rebuilt.todayPlan.blocks.map((b) => b.lectureId));
  assert.ok(survivingIds.has(first.lectureId));
  assert.ok(survivingIds.has('lec-s2-1'));

  // Remove the pinned pending block -> lecture remains incomplete in curriculum
  removeBlockFromDate(db, '2026-12-24', added.block.id);
  assert.ok(!db.timetable['2026-12-24'].blocks.some((b) => b.id === added.block.id));
  assert.equal(db.subjects[1].chapters[0].lectures[0].completed, false);
});

test('syncBlocksForEntity enforces actual time when completed, planned time when pending, and skips closed days', () => {
  const db = createEmptyDatabase('+0530');
  db.meta.currentPaceFactor = 1.2;
  db.settings.weekdayCapacityMinutes = 300;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 60])];
  db.settings.activeSubjectIds = ['s1'];

  const init = ensureTimetableInitialized(db, '2026-12-24', 5);
  const lecBlock = init.todayPlan.blocks.find((b) => b.lectureId === 'lec-s1-1')!;
  const dppBlock = init.todayPlan.blocks.find((b) => b.dppId === 'dpp-s1-1')!;
  assert.ok(lecBlock && dppBlock);

  // While pending, actualMinutes must NOT override adjustedMinutes
  syncBlocksForEntity(db, { lectureId: 'lec-s1-1' }, { actualMinutes: 55 });
  assert.equal(lecBlock.actualMinutes, 55);
  assert.equal(lecBlock.adjustedMinutes, Math.round(90 * 1.2));

  // Once completed with actualMinutes, adjustedMinutes equals actualMinutes
  syncBlocksForEntity(db, { lectureId: 'lec-s1-1' }, { status: 'completed', actualMinutes: 42 });
  assert.equal(lecBlock.adjustedMinutes, 42);
  assert.equal(
    init.todayPlan.adjustedMinutes,
    init.todayPlan.blocks.reduce((sum, b) => sum + b.adjustedMinutes, 0),
  );

  // DPP completion with actualMinutes mirrors into adjustedMinutes
  syncBlocksForEntity(db, { dppId: 'dpp-s1-1' }, { status: 'completed', actualMinutes: 30 });
  assert.equal(dppBlock.adjustedMinutes, 30);

  // Unchecking reverts adjustedMinutes back to planned / pace-adjusted
  syncBlocksForEntity(db, { lectureId: 'lec-s1-1' }, { status: 'pending' });
  assert.equal(lecBlock.adjustedMinutes, Math.round(90 * 1.2));
  assert.equal(
    computeBlockEffectiveAdjustedMinutes(
      { type: 'dpp', plannedMinutes: 45, status: 'pending', actualMinutes: 30 },
      1.2,
    ),
    45,
  );

  // Permanently closed day is untouched
  init.todayPlan.closed = true;
  const closedAdjusted = lecBlock.adjustedMinutes;
  syncBlocksForEntity(db, { lectureId: 'lec-s1-1' }, { status: 'completed', actualMinutes: 77 });
  assert.equal(lecBlock.adjustedMinutes, closedAdjusted);
});
