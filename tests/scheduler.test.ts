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
  deferBlockToDate,
  ensureTimetableInitialized,
  mirrorBlockToEntity,
  rebuildTodayPlan,
  recalculateFutureOnly,
  removeBlockFromDate,
  reopenDay,
  syncBlocksForEntity,
} from '../server/services/scheduler.js';
import { applyFsrsRevisionReview, createRevisionRow } from '../server/services/spacedRepetition.js';
import type { ScheduledBlock, Subject } from '../server/types.js';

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

test('never schedules a shorter chapter DPP or later lecture before earlier unfinished lectures in the same subject', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 360;
  db.settings.weekendCapacityMinutes = 360;
  db.meta.currentPaceFactor = 0.967;
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: true,
    includePyqs: false,
    includeRevisions: false,
  };
  const os: Subject = {
    id: 'gg-cs-os',
    code: 'OS',
    name: 'Operating System',
    order: 1,
    pyqTarget: 0,
    pyqSolved: 0,
    pyqLogs: [],
    chapters: [
      {
        id: 'ch-mt',
        subjectId: 'gg-cs-os',
        title: 'Multithreading',
        order: 3,
        lectures: [
          { id: 'mt-1', title: 'Multithreading — Lecture 1', order: 1, durationMinutes: 106, completed: false },
        ],
      },
      {
        id: 'ch-ps',
        subjectId: 'gg-cs-os',
        title: 'Process Synchronization',
        order: 4,
        lectures: [
          { id: 'ps-1', title: 'Process Synchronization — Lecture 1', order: 1, durationMinutes: 102, completed: false },
          { id: 'ps-2', title: 'Process Synchronization — Lecture 2', order: 2, durationMinutes: 108, completed: false },
          { id: 'ps-3', title: 'Process Synchronization — Lecture 3', order: 3, durationMinutes: 81, completed: false },
          { id: 'ps-4', title: 'Process Synchronization — Lecture 4', order: 4, durationMinutes: 105, completed: false },
        ],
      },
      {
        id: 'ch-dl',
        subjectId: 'gg-cs-os',
        title: 'Deadlock',
        order: 5,
        lectures: [
          { id: 'dl-1', title: 'Deadlock — Lecture 1', order: 1, durationMinutes: 93, completed: false },
          { id: 'dl-2', title: 'Deadlock — Lecture 2', order: 2, durationMinutes: 95, completed: false },
          { id: 'dl-3', title: 'Deadlock — Lecture 3', order: 3, durationMinutes: 90, completed: false },
        ],
      },
    ],
    dpps: [
      {
        id: 'dpp-dl-1',
        subjectId: 'gg-cs-os',
        chapterTag: 'Deadlock',
        title: 'DPP 01 · Deadlock',
        estimatedMinutes: 45,
        completed: false,
      },
    ],
  };
  db.subjects = [os];
  db.settings.activeSubjectIds = ['gg-cs-os'];

  const plans = buildScheduleFromDate(db, '2026-12-25', 7);
  const flatTitles = plans.flatMap((p) => p.blocks.map((b) => b.title));

  assert.deepEqual(flatTitles, [
    'Multithreading — Lecture 1',
    'Process Synchronization — Lecture 1',
    'Process Synchronization — Lecture 2',
    'Process Synchronization — Lecture 3',
    'Process Synchronization — Lecture 4',
    'Deadlock — Lecture 1',
    'Deadlock — Lecture 2',
    'Deadlock — Lecture 3',
    'DPP 01 · Deadlock',
  ]);
  // Today has 54m left after mt-1 (103) + ps-1 (99) + ps-2 (104), so Deadlock DPP must NOT be packed into today.
  assert.equal(plans[0].blocks.length, 3);
  assert.ok(!plans[0].blocks.some((b) => b.dppId === 'dpp-dl-1'));
  // Day 2 must keep Deadlock Lecture 2 ahead of Lecture 3 (and never pack Lecture 3 ahead of Lecture 2).
  assert.deepEqual(
    plans[1].blocks.map((b) => b.title),
    [
      'Process Synchronization — Lecture 3',
      'Process Synchronization — Lecture 4',
      'Deadlock — Lecture 1',
    ],
  );
});

test('blocking one subject preserves cross-subject packing and revision eligibility', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 150;
  db.settings.weekendCapacityMinutes = 150;
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: true,
    includePyqs: false,
    includeRevisions: false,
  };
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 90]), // 90m + 90m + 45m DPP
    makeSubject('s2', 'CN', 'Computer Networks', 2, [50]), // 50m + 45m DPP
  ];
  db.settings.activeSubjectIds = ['s1', 's2'];

  const [day1] = buildScheduleFromDate(db, '2026-12-25', 5);
  // OS Lec 1 (90) fits -> remaining 60m. OS Lec 2 (90) does not fit, so OS DPP (45) must stay blocked,
  // while CN Lec 1 (50) fits cleanly in the remaining 60m.
  assert.deepEqual(
    day1.blocks.map((b) => b.title),
    ['OS Lec 1', 'CN Lec 1'],
  );
});

test('chapter-linked DPP waits for a manually locked lecture on a future date', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 300;
  db.settings.weekendCapacityMinutes = 300;
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: true,
    includePyqs: false,
    includeRevisions: false,
  };
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 90, 90])];
  db.settings.activeSubjectIds = ['s1'];

  // Manually pin OS Lec 3 onto Day 3 (2026-12-27)
  addManualBlockToDate(db, '2026-12-27', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch-s1-1',
    lectureId: 'lec-s1-3',
  });

  const plans = buildScheduleFromDate(db, '2026-12-25', 5);
  const dppDay = plans.find((p) => p.blocks.some((b) => b.dppId === 'dpp-s1-1'));
  assert.ok(dppDay);
  assert.ok(dppDay.date >= '2026-12-27');

  const flat = plans.flatMap((p) => p.blocks.map((b) => b.title));
  assert.ok(flat.indexOf('OS Lec 1') < flat.indexOf('OS DPP 01'));
  assert.ok(flat.indexOf('OS Lec 2') < flat.indexOf('OS DPP 01'));
  assert.ok(flat.indexOf('OS Lec 3') < flat.indexOf('OS DPP 01'));
});

test('unlinked DPP waits for all chapters and future locked lectures, and stays independent of due revisions', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 160;
  db.settings.weekendCapacityMinutes = 160;
  db.settings.revisionBlockMinutes = 40;
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: true,
    includePyqs: false,
    includeRevisions: true,
  };
  db.subjects = [
    {
      id: 's1',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 0,
      pyqSolved: 0,
      pyqLogs: [],
      chapters: [
        {
          id: 'ch1',
          subjectId: 's1',
          title: 'Deadlock',
          order: 1,
          lectures: [
            { id: 'l1', title: 'DL 1', order: 1, durationMinutes: 100, completed: false },
          ],
        },
      ],
      dpps: [
        {
          id: 'd-unlinked',
          subjectId: 's1',
          title: 'OS Mixed DPP',
          estimatedMinutes: 30,
          completed: false,
        },
      ],
    },
  ];
  db.revisions = [
    {
      id: 'rev1',
      subjectId: 's1',
      subjectName: 'Operating Systems',
      chapterId: 'ch0',
      chapterTitle: 'Intro',
      stageIndex: 0,
      intervalDays: 3,
      lastRevisedDate: '2026-12-20',
      nextDueDate: '2026-12-23',
      confidence: 'medium',
      totalRevisions: 1,
      autoAdded: false,
      actionMethod: 'Active Recall',
      history: [],
    },
  ];
  db.settings.activeSubjectIds = ['s1'];

  // Manually pin DL 1 onto Day 3 -> unlinked DPP must wait until >= Day 3,
  // while the due revision for already-completed chapter Intro still schedules on Day 1.
  addManualBlockToDate(db, '2026-12-27', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch1',
    lectureId: 'l1',
  });

  const plans = buildScheduleFromDate(db, '2026-12-25', 5);
  assert.deepEqual(
    plans[0].blocks.map((b) => b.title),
    ['Revise: Intro'],
  );
  assert.equal(plans[1].blocks.length, 0);
  assert.deepEqual(
    plans[2].blocks.map((b) => b.title),
    ['DL 1', 'OS Mixed DPP'],
  );
});

test('allows adding manual items to a closed day and reopens day cleanly restoring EWMA', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.settings.weekendCapacityMinutes = 240;
  db.settings.paceEwmaAlpha = 0.35;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60, 90])];
  db.settings.activeSubjectIds = ['s1'];

  const { todayPlan } = ensureTimetableInitialized(db, '2026-12-25', 5);
  const firstBlock = todayPlan.blocks[0];
  const closed = closeDay(
    db,
    {
      date: '2026-12-25',
      blockOverrides: [{ blockId: firstBlock.id, completed: true, actualMinutes: 120 }],
    },
    '2026-12-25',
    5,
  );

  assert.equal(db.timetable['2026-12-25'].closed, true);
  assert.ok(closed.newEwma > 1.0);
  assert.equal(db.meta.paceHistory.length, 1);

  // Adding a manual block on a closed day should succeed and keep it closed.
  const added = addManualBlockToDate(db, '2026-12-25', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch-s1-1',
    lectureId: 'lec-s1-4',
  });
  assert.equal(db.timetable['2026-12-25'].closed, true);
  assert.ok(added.plan.blocks.some((b) => b.lectureId === 'lec-s1-4'));

  // Reopening restores prior EWMA, removes paceHistory entry, and clears closed state.
  const reopened = reopenDay(db, '2026-12-25', 5);
  assert.equal(db.timetable['2026-12-25'].closed, false);
  assert.equal(db.timetable['2026-12-25'].closedAt, undefined);
  assert.equal(db.meta.paceHistory.length, 0);
  assert.equal(reopened.restoredEwma, 1.0);
  assert.equal(db.meta.currentPaceFactor, 1.0);

  // Pending blocks on reopened today should NOT be duplicated on tomorrow.
  const todayLecIds = new Set(db.timetable['2026-12-25'].blocks.map((b) => b.lectureId).filter(Boolean));
  const tomorrow = db.timetable['2026-12-26'];
  if (tomorrow) {
    for (const blk of tomorrow.blocks) {
      if (blk.lectureId) {
        assert.equal(todayLecIds.has(blk.lectureId), false);
      }
    }
  }
});

test('rebuildTodayPlan avoids colliding with locked/completed block IDs', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 360;
  db.settings.weekendCapacityMinutes = 360;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 100, 100, 100])];
  db.settings.activeSubjectIds = ['s1'];

  // Initially block #2 gets id blk-2026-12-25-2-os.
  const init = ensureTimetableInitialized(db, '2026-12-25', 3);
  const second = init.todayPlan.blocks[1];
  assert.equal(second.id, 'blk-2026-12-25-2-os');

  // Complete block #2 and leave block #1 pending; add a due OS revision that sorts ahead of lectures.
  second.status = 'completed';
  second.actualMinutes = 103;
  db.revisions.push({
    id: 'rev-os-basics',
    subjectId: 's1',
    subjectName: 'Operating Systems',
    chapterTitle: 'Basics of OS',
    completedDate: '2026-12-22',
    lastRevisedDate: '2026-12-22',
    stageIndex: 0,
    intervalDays: 3,
    nextDueDate: '2026-12-25',
    confidence: 'medium',
    totalRevisions: 0,
    autoAdded: true,
    actionMethod: 'Active Recall',
    history: [],
  });

  // Remove block #1 (pending) so the surviving completed block shifts to order 1 while keeping id blk-2026-12-25-2-os.
  removeBlockFromDate(db, '2026-12-25', init.todayPlan.blocks[0].id);

  // Rebuilding today packs new OS blocks starting at dayBlocks.length + 1 === 2 — must NOT collide.
  const rebuilt = rebuildTodayPlan(db, '2026-12-25', 3);
  const ids = rebuilt.todayPlan.blocks.map((b) => b.id);
  assert.equal(ids.length, new Set(ids).size, `Expected unique block IDs, got: ${ids.join(', ')}`);
  assert.equal(rebuilt.todayPlan.blocks.find((b) => b.lectureId === second.lectureId)?.id, 'blk-2026-12-25-2-os');
});

test('ensureTimetableInitialized repairs existing duplicate block IDs without renaming unrelated blocks', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 360;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [106, 102, 108])];
  db.settings.activeSubjectIds = ['s1'];

  // Populate future days first, then inject the exact duplicate-ID shape on frozen today.
  ensureTimetableInitialized(db, '2026-12-25', 14);
  db.timetable['2026-12-25'].blocks = [
    {
      id: 'blk-2026-12-25-2-os',
      type: 'lecture',
      subjectId: 's1',
      subjectCode: 'OS',
      subjectName: 'Operating Systems',
      chapterId: 'ch-s1-1',
      lectureId: 'lec-s1-1',
      title: 'Multithreading — Lecture 1',
      plannedMinutes: 106,
      adjustedMinutes: 103,
      actualMinutes: 103,
      status: 'completed',
      locked: false,
      order: 1,
    },
    {
      id: 'blk-2026-12-25-2-os',
      type: 'revision',
      subjectId: 's1',
      subjectCode: 'OS',
      subjectName: 'Operating Systems',
      revisionId: 'rev-os-basics',
      title: 'Revise: Basics of OS',
      plannedMinutes: 40,
      adjustedMinutes: 40,
      status: 'pending',
      locked: false,
      order: 2,
    },
    {
      id: 'blk-2026-12-25-3-os',
      type: 'lecture',
      subjectId: 's1',
      subjectCode: 'OS',
      subjectName: 'Operating Systems',
      chapterId: 'ch-s1-1',
      lectureId: 'lec-s1-2',
      title: 'Process Synchronization — Lecture 1',
      plannedMinutes: 102,
      adjustedMinutes: 99,
      status: 'pending',
      locked: false,
      order: 3,
    },
    {
      id: 'blk-2026-12-25-4-os',
      type: 'lecture',
      subjectId: 's1',
      subjectCode: 'OS',
      subjectName: 'Operating Systems',
      chapterId: 'ch-s1-1',
      lectureId: 'lec-s1-3',
      title: 'Process Synchronization — Lecture 2',
      plannedMinutes: 108,
      adjustedMinutes: 104,
      status: 'pending',
      locked: false,
      order: 4,
    },
  ];

  const first = ensureTimetableInitialized(db, '2026-12-25', 14);
  assert.equal(first.changed, true);
  const ids = first.todayPlan.blocks.map((b) => b.id);
  assert.equal(ids.length, new Set(ids).size, `Expected unique block IDs, got: ${ids.join(', ')}`);
  assert.equal(ids[0], 'blk-2026-12-25-2-os');
  assert.equal(ids[2], 'blk-2026-12-25-3-os');
  assert.equal(ids[3], 'blk-2026-12-25-4-os');

  const second = ensureTimetableInitialized(db, '2026-12-25', 14);
  assert.equal(second.changed, false);
});

test('reopenDay on an earlier day never overwrites a later closed day', () => {
  const db = createEmptyDatabase();
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60, 60])];
  db.settings.activeSubjectIds = ['s1'];
  ensureTimetableInitialized(db, '2026-12-23', 14);
  closeDay(db, { date: '2026-12-23', totalActualMinutes: 120 }, '2026-12-23', 14);
  closeDay(db, { date: '2026-12-24', totalActualMinutes: 150, note: 'keep-me' }, '2026-12-24', 14);

  reopenDay(db, '2026-12-23', 14);
  assert.equal(db.timetable['2026-12-23'].closed, false);
  assert.equal(db.timetable['2026-12-24'].closed, true);
  assert.equal(db.timetable['2026-12-24'].note, 'keep-me');
});

test('PYQ blocks are not duplicated on tomorrow when includePyqs is enabled', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 60;
  db.settings.weekendCapacityMinutes = 60;
  db.settings.pyqBlockMinutes = 60;
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: false,
    includePyqs: true,
    includeRevisions: false,
  };
  db.subjects = [
    {
      ...makeSubject('s1', 'OS', 'Operating Systems', 1, []),
      pyqTarget: 45,
      pyqSolved: 0,
    },
  ];
  db.settings.activeSubjectIds = ['s1'];

  ensureTimetableInitialized(db, '2026-12-25', 5);
  const todayTitles = db.timetable['2026-12-25'].blocks.map((b) => b.title);
  assert.deepEqual(todayTitles, ['OS PYQ Set 1']);

  const future = recalculateFutureOnly(db, '2026-12-25', 4);
  const tomorrowTitles = future[0].blocks.map((b) => b.title);
  assert.deepEqual(tomorrowTitles, ['OS PYQ Set 2']);
});

test('closeDay on an earlier date replays subsequent paceHistory entries', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.settings.weekendCapacityMinutes = 240;
  db.settings.paceEwmaAlpha = 0.5;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60, 60])];
  db.settings.activeSubjectIds = ['s1'];

  ensureTimetableInitialized(db, '2026-12-23', 14);
  // Day 1: factor = 2.0 (120 / 60) -> ewma = 0.5*1.0 + 0.5*2.0 = 1.5
  closeDay(db, { date: '2026-12-23', totalActualMinutes: 120 }, '2026-12-23', 14);
  // Day 2: factor = 1.0 -> ewma = 0.5*1.5 + 0.5*1.0 = 1.25
  const day2Planned = db.timetable['2026-12-24'].plannedMinutes || 60;
  closeDay(db, { date: '2026-12-24', totalActualMinutes: day2Planned }, '2026-12-24', 14);

  // Re-close Day 1 with actual = 60 (factor = 1.0) -> Day 1 ewma = 1.0, Day 2 MUST replay to 1.0!
  closeDay(db, { date: '2026-12-23', totalActualMinutes: 60 }, '2026-12-23', 14);
  const h1 = db.meta.paceHistory.find((h) => h.date === '2026-12-23')!;
  const h2 = db.meta.paceHistory.find((h) => h.date === '2026-12-24')!;
  assert.equal(h2.prevEwma, h1.ewmaAfter);
  assert.equal(db.meta.currentPaceFactor, h2.ewmaAfter);
  assert.equal(db.timetable['2026-12-24'].closed, true);
});

test('closeDay syncs duplicate pinned blocks on other unclosed days', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60])];
  db.settings.activeSubjectIds = ['s1'];

  ensureTimetableInitialized(db, '2026-12-23', 5);
  const lecBlock = db.timetable['2026-12-23'].blocks[0];
  assert.ok(lecBlock.lectureId);

  // Pin the same lecture onto tomorrow as well.
  db.timetable['2026-12-24'].blocks.unshift({
    ...lecBlock,
    id: 'blk-dup-tomorrow',
    status: 'pending',
    locked: true,
    completedAt: undefined,
    actualMinutes: undefined,
    order: 0,
  });

  closeDay(
    db,
    {
      date: '2026-12-23',
      blockOverrides: [{ blockId: lecBlock.id, completed: true, actualMinutes: 75 }],
    },
    '2026-12-23',
    5,
  );

  // Future recalculation keeps locked blocks; the pinned duplicate must now be completed with 75m actual.
  const dupAfter = db.timetable['2026-12-24'].blocks.find((b) => b.id === 'blk-dup-tomorrow');
  assert.ok(dupAfter);
  assert.equal(dupAfter.status, 'completed');
  assert.equal(dupAfter.actualMinutes, 75);
});

function seedClosedDayWithRollover() {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 260;
  db.settings.weekendCapacityMinutes = 260;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [90, 90, 90, 90])];
  db.settings.activeSubjectIds = ['s1'];
  db.revisions = [
    {
      id: 'rev-os-1',
      subjectId: 's1',
      subjectName: 'Operating Systems',
      chapterTitle: 'Basics of OS',
      stageIndex: 0,
      intervalDays: 3,
      lastRevisedDate: '2026-12-22',
      nextDueDate: '2026-12-25',
      confidence: 'medium',
      totalRevisions: 0,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [],
    },
  ];
  ensureTimetableInitialized(db, '2026-12-25', 14);
  const lec1Block = db.timetable['2026-12-25'].blocks.find((b) => b.lectureId === 'lec-s1-1');
  assert.ok(lec1Block);
  closeDay(
    db,
    {
      date: '2026-12-25',
      blockOverrides: [{ blockId: lec1Block.id, completed: true, actualMinutes: 90 }],
    },
    '2026-12-25',
    14,
  );
  return db;
}

test('recalculateFutureOnly after closeDay preserves rolled-over pending blocks and due revision', () => {
  const db = seedClosedDayWithRollover();
  // Simulate updating capacity in Settings later the same evening (still 2026-12-25).
  db.settings.weekdayCapacityMinutes = 480;
  db.settings.weekendCapacityMinutes = 480;

  const future = recalculateFutureOnly(db, '2026-12-25', 13);
  const tomorrow = future[0];
  assert.equal(tomorrow.date, '2026-12-26');
  const keys = tomorrow.blocks.map((b) => b.revisionId ?? b.lectureId);
  assert.deepEqual(keys.slice(0, 4), ['rev-os-1', 'lec-s1-2', 'lec-s1-3', 'lec-s1-4']);
  assert.equal(keys.includes('lec-s1-1'), false);
});

test('ensureTimetableInitialized after closeDay with missing future day preserves rolled-over blocks', () => {
  const db = seedClosedDayWithRollover();
  delete db.timetable['2027-01-07'];

  const res = ensureTimetableInitialized(db, '2026-12-25', 14);
  assert.equal(res.changed, true);
  const tomorrow = db.timetable['2026-12-26'];
  const keys = tomorrow.blocks.map((b) => b.revisionId ?? b.lectureId);
  assert.equal(keys[0], 'rev-os-1');
  assert.equal(keys[1], 'lec-s1-2');
  assert.equal(keys.includes('lec-s1-1'), false);
});

test('rebuildTodayPlan when today is already closed preserves rolled-over pending blocks on tomorrow', () => {
  const db = seedClosedDayWithRollover();
  const closedSnapshot = JSON.stringify(db.timetable['2026-12-25'].blocks.map((b) => b.id));

  const rebuilt = rebuildTodayPlan(db, '2026-12-25', 14);
  assert.equal(rebuilt.todayPlan.closed, true);
  assert.equal(JSON.stringify(rebuilt.todayPlan.blocks.map((b) => b.id)), closedSnapshot);
  const tomorrowKeys = rebuilt.futurePlans[0].blocks.map((b) => b.revisionId ?? b.lectureId);
  assert.equal(tomorrowKeys[0], 'rev-os-1');
  assert.equal(tomorrowKeys[1], 'lec-s1-2');
  assert.equal(tomorrowKeys.includes('lec-s1-1'), false);
});

test('closeDay mirrors completed and unchecked revision blocks to FSRS queue', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60])];
  db.settings.activeSubjectIds = ['s1'];
  db.revisions = [
    {
      id: 'rev-os-1',
      subjectId: 's1',
      subjectName: 'Operating Systems',
      chapterTitle: 'Scheduling',
      stageIndex: 0,
      intervalDays: 3,
      lastRevisedDate: '2026-12-20',
      nextDueDate: '2026-12-23',
      confidence: 'medium',
      totalRevisions: 0,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [],
    },
  ];
  ensureTimetableInitialized(db, '2026-12-25', 5);
  const revBlk = db.timetable['2026-12-25'].blocks.find((b) => b.revisionId === 'rev-os-1');
  assert.ok(revBlk);

  closeDay(
    db,
    {
      date: '2026-12-25',
      blockOverrides: [{ blockId: revBlk.id, completed: true }],
    },
    '2026-12-25',
    5,
  );
  assert.equal(db.revisions[0].totalRevisions, 1);
  assert.equal(db.revisions[0].lastRevisedDate, '2026-12-25');
  assert.ok(db.revisions[0].nextDueDate > '2026-12-25');

  // Re-closing with completed: false reverts the review logged on 2026-12-25.
  closeDay(
    db,
    {
      date: '2026-12-25',
      blockOverrides: [{ blockId: revBlk.id, completed: false }],
    },
    '2026-12-25',
    5,
  );
  assert.equal(db.revisions[0].totalRevisions, 0);
  assert.equal(db.revisions[0].lastRevisedDate, '2026-12-20');
});

test('closing an earlier unclosed day uses prior EWMA instead of double-counting later pace history', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.settings.weekendCapacityMinutes = 240;
  db.settings.paceEwmaAlpha = 0.5;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60, 60])];
  db.settings.activeSubjectIds = ['s1'];

  ensureTimetableInitialized(db, '2026-12-23', 14);
  // Close Dec 24 first with factor 2.0 -> ewma = 0.5*1.0 + 0.5*2.0 = 1.5
  const day2Planned = db.timetable['2026-12-24'].plannedMinutes || 60;
  closeDay(db, { date: '2026-12-24', totalActualMinutes: day2Planned * 2 }, '2026-12-24', 14);
  assert.equal(db.meta.currentPaceFactor, 1.5);

  // Now close Dec 23 for the first time with factor 1.0 -> must start from 1.0, NOT 1.5.
  const day1Planned = db.timetable['2026-12-23'].plannedMinutes || 60;
  closeDay(db, { date: '2026-12-23', totalActualMinutes: day1Planned }, '2026-12-23', 14);
  const h1 = db.meta.paceHistory.find((h) => h.date === '2026-12-23')!;
  const h2 = db.meta.paceHistory.find((h) => h.date === '2026-12-24')!;
  assert.equal(h1.prevEwma, 1.0);
  assert.equal(h1.ewmaAfter, 1.0);
  assert.equal(h2.prevEwma, 1.0);
  assert.equal(h2.ewmaAfter, 1.5);
  assert.equal(db.meta.currentPaceFactor, 1.5);
});

test('planned tests can be pinned manually and scheduled when includeTests is enabled', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 300;
  db.settings.weekendCapacityMinutes = 300;
  const subj = makeSubject('s1', 'OS', 'Operating Systems', 1, [60]);
  subj.dpps = [];
  subj.plannedTests = [
    {
      id: 'pt-weekly-1',
      subjectId: 's1',
      title: 'Weekly Test 1',
      kind: 'weekly',
      plannedDate: '2026-12-28',
      syllabus: 'Processes & Scheduling',
      completed: false,
    },
    {
      id: 'pt-full-1',
      subjectId: 's1',
      title: 'Full Syllabus Mock',
      kind: 'full_syllabus',
      plannedDate: '2027-01-10',
      syllabus: 'All chapters',
      completed: false,
    },
  ];
  db.subjects = [subj];
  db.settings.activeSubjectIds = ['s1'];

  // Opt-in: excluded from goal summary & auto-schedule when includeTests is false (default)
  const summaryOff = computeGoalSummary(db, '2026-12-26');
  assert.equal(summaryOff.subjectStatuses[0].remainingTests, 0);
  assert.equal(summaryOff.activeRemainingMinutes, 60);

  const plansOff = buildScheduleFromDate(db, '2026-12-26', 3);
  assert.equal(plansOff.flatMap((p) => p.blocks).filter((b) => b.type === 'test').length, 0);

  // Manual pinning works regardless of includeTests
  const added = addManualBlockToDate(db, '2026-12-26', {
    type: 'test',
    subjectId: 's1',
    testId: 'pt-weekly-1',
  });
  assert.equal(added.block.type, 'test');
  assert.equal(added.block.testId, 'pt-weekly-1');
  assert.equal(added.block.plannedMinutes, 90);
  assert.equal(added.block.locked, true);
  assert.throws(
    () => addManualBlockToDate(db, '2026-12-26', { type: 'test', subjectId: 's1', testId: 'pt-weekly-1' }),
    /already on this day/i,
  );

  // Enabling includeTests adds remaining tests to summary and schedule
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: false,
    includePyqs: false,
    includeRevisions: false,
    includeTests: true,
  };
  const summaryOn = computeGoalSummary(db, '2026-12-26');
  assert.equal(summaryOn.subjectStatuses[0].remainingTests, 2);
  assert.equal(summaryOn.activeRemainingMinutes, 60 + 90 + 180);

  const plansOn = buildScheduleFromDate(db, '2026-12-26', 3);
  const testBlocks = plansOn.flatMap((p) => p.blocks).filter((b) => b.type === 'test');
  assert.equal(testBlocks.length, 2);
  assert.ok(testBlocks.some((b) => b.testId === 'pt-full-1' && b.plannedMinutes === 180));

  // closeDay mirrors test completion and actualMinutes onto plannedTests
  closeDay(
    db,
    {
      date: '2026-12-26',
      blockOverrides: [{ blockId: added.block.id, completed: true, actualMinutes: 82 }],
    },
    '2026-12-26',
    5,
  );
  assert.equal(subj.plannedTests[0].completed, true);
  assert.equal(subj.plannedTests[0].actualMinutes, 82);
});

test('mirrorBlockToEntity keeps revision history chronological when editing or completing an earlier date', () => {
  const db = createEmptyDatabase();
  let rev = createRevisionRow({
    id: 'r1',
    subjectId: 's1',
    subjectName: 'OS',
    chapterId: 'c1',
    chapterTitle: 'VM',
    date: '2026-12-20',
  });
  rev = applyFsrsRevisionReview(rev, 'medium', '2026-12-28');
  rev = applyFsrsRevisionReview(rev, 'high', '2026-12-29');
  db.revisions.push(rev);

  const blk: ScheduledBlock = {
    id: 'b1',
    type: 'revision',
    subjectId: 's1',
    subjectCode: 'OS',
    subjectName: 'OS',
    chapterId: 'c1',
    revisionId: 'r1',
    title: 'Revise: VM',
    plannedMinutes: 40,
    adjustedMinutes: 40,
    status: 'completed',
    locked: false,
    order: 1,
  };
  mirrorBlockToEntity(db, blk, '2026-12-28', { confidence: 'high' });
  assert.deepEqual(
    db.revisions[0].history.map((h) => h.date),
    ['2026-12-28', '2026-12-29'],
  );
  assert.equal(db.revisions[0].lastRevisedDate, '2026-12-29');
  assert.equal(blk.confidence, 'high');

  // Unlogged earlier date inserted strictly before a later review also stays chronological.
  let rev2 = createRevisionRow({
    id: 'r2',
    subjectId: 's1',
    subjectName: 'OS',
    chapterId: 'c2',
    chapterTitle: 'Paging',
    date: '2026-12-15',
  });
  rev2 = applyFsrsRevisionReview(rev2, 'high', '2026-12-29');
  db.revisions.push(rev2);
  const blk2: ScheduledBlock = { ...blk, id: 'b2', chapterId: 'c2', revisionId: 'r2', title: 'Revise: Paging' };
  mirrorBlockToEntity(db, blk2, '2026-12-22', { status: 'completed', confidence: 'medium' });
  assert.deepEqual(
    db.revisions[1].history.map((h) => h.date),
    ['2026-12-22', '2026-12-29'],
  );
  assert.equal(db.revisions[1].lastRevisedDate, '2026-12-29');
  assert.equal(blk2.confidence, 'medium');
});

test('C2-BUG-1: closing an uninitialized past date does not clobber or unfreeze today or rewind lastDateOpened', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60])];
  db.settings.activeSubjectIds = ['s1'];

  const init = ensureTimetableInitialized(db, '2026-12-30', 14);
  assert.equal(init.todayPlan.frozen, true);
  assert.equal(db.meta.lastDateOpened, '2026-12-30');
  const todayBlocksBefore = init.todayPlan.blocks.map((b) => b.id);
  assert.ok(todayBlocksBefore.length > 0);
  const pastDate = '2026-12-20';
  assert.equal(pastDate in db.timetable, false);

  const result = closeDay(db, { date: pastDate, note: 'retro' }, '2026-12-30', 14);
  assert.equal(result.closedDate, pastDate);
  const closedPast = db.timetable[pastDate];
  assert.ok(closedPast);
  assert.equal(closedPast.closed, true);
  assert.equal(closedPast.blocks.length, 0);
  assert.equal(db.timetable['2026-12-30'].frozen, true);
  assert.deepEqual(
    db.timetable['2026-12-30'].blocks.map((b) => b.id),
    todayBlocksBefore,
  );
  assert.equal(db.meta.lastDateOpened, '2026-12-30');
});

test('C2-BUG-2: marking a completed revision block skipped reverts the review and clears confidence', () => {
  const db = createEmptyDatabase('+0530');
  db.revisions = [
    createRevisionRow({
      id: 'rev-skip-1',
      subjectId: 's1',
      subjectName: 'Operating Systems',
      chapterId: 'c1',
      chapterTitle: 'Deadlocks',
      date: '2026-12-20',
      stageIndex: 0,
      confidence: 'medium',
    }),
  ];
  const blk: ScheduledBlock = {
    id: 'blk-rev-1',
    type: 'revision',
    subjectId: 's1',
    subjectCode: 'OS',
    subjectName: 'Operating Systems',
    chapterId: 'c1',
    revisionId: 'rev-skip-1',
    title: 'Revise: Deadlocks',
    plannedMinutes: 40,
    adjustedMinutes: 40,
    status: 'completed',
    locked: false,
    order: 1,
  };

  mirrorBlockToEntity(db, blk, '2026-12-30', { status: 'completed', confidence: 'high' });
  assert.equal(db.revisions[0].totalRevisions, 1);
  assert.equal(blk.confidence, 'high');

  blk.status = 'skipped';
  mirrorBlockToEntity(db, blk, '2026-12-30', { status: 'skipped' });
  assert.equal(db.revisions[0].totalRevisions, 0);
  assert.equal(db.revisions[0].lastRevisedDate, '2026-12-20');
  assert.equal(db.revisions[0].history.length, 0);
  assert.equal(blk.confidence, undefined);
});

test('C2-BUG-3 & C2-BUG-6: hours_per_day reports on_track, ignores stale targetDate, and excludes undated subjects from daysBehind', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.settings.weekendCapacityMinutes = 240;
  db.subjects = [
    makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60]), // 120 + 45 = 165m
    makeSubject('s2', 'CN', 'Computer Networks', 2, [240, 240, 240, 240, 240]), // huge undated
  ];
  db.settings.activeSubjectIds = ['s1', 's2'];
  db.settings.timetableGoal = {
    mode: 'hours_per_day',
    targetDate: '2026-12-26', // stale targetDate from earlier mode
    includeDpps: true,
    includePyqs: false,
    includeRevisions: false,
  };

  const unconstrained = computeGoalSummary(db, '2026-12-25');
  assert.equal(unconstrained.status, 'on_track');
  assert.equal(unconstrained.targetDate, undefined);
  assert.equal(unconstrained.daysUntilTarget, undefined);
  assert.equal(unconstrained.daysBehind, 0);

  // Adding a tight per-subject deadline on s1 (165m in 1 day, cap 240m -> not behind)
  // must NOT pull s2's huge undated minutes into daysBehind or use stale goal.targetDate.
  db.settings.subjectTargetDates = { s1: '2026-12-26' };
  const dated = computeGoalSummary(db, '2026-12-25');
  assert.equal(dated.targetDate, undefined);
  assert.equal(dated.requiredMinutesPerDay, 165);
  assert.equal(dated.daysBehind, 0);
  assert.equal(dated.status, 'on_track');

  // If s1 itself exceeds capacity (165m * 2 -> 330m in 1 day vs 240m cap), daysBehind reflects only s1.
  db.subjects[0].chapters[0].lectures.push({
    id: 'lec-s1-extra',
    title: 'OS Lec Extra',
    order: 3,
    durationMinutes: 200,
    completed: false,
  });
  const over = computeGoalSummary(db, '2026-12-25');
  assert.equal(over.status, 'behind');
  assert.equal(over.daysBehind, 1); // ceil(365 / 240) - 1 = 1 (not inflated by s2)
});

test('C2-BUG-8: addManualBlockToDate generates unique IDs across rapid add/remove/add in same ms', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60])];
  const first = addManualBlockToDate(db, '2026-12-30', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch-s1-1',
    lectureId: 'lec-s1-1',
  });
  const second = addManualBlockToDate(db, '2026-12-30', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch-s1-1',
    lectureId: 'lec-s1-2',
  });
  removeBlockFromDate(db, '2026-12-30', first.block.id);
  const third = addManualBlockToDate(db, '2026-12-30', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch-s1-1',
    lectureId: 'lec-s1-3',
  });
  assert.notEqual(second.block.id, third.block.id);
  const ids = db.timetable['2026-12-30'].blocks.map((b) => b.id);
  assert.equal(ids.length, new Set(ids).size);
});

test('deferBlockToDate preserves pyqDailyDate and pyqTestId blocks', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60])];
  db.pyqTests = [
    {
      id: 'pyqt-1',
      title: 'GATE 2024 Mock',
      mode: 'regular_mock',
      status: 'in_progress',
      durationMinutes: 180,
      elapsedSeconds: 0,
      totalMarks: 100,
      startedAt: '2026-12-30T00:00:00Z',
      updatedAt: '2026-12-30T00:00:00Z',
      items: [],
    },
  ];
  const daily = addManualBlockToDate(db, '2026-12-30', {
    type: 'test',
    subjectId: 's1',
    pyqDailyDate: '2026-12-30',
  });
  const deferredDaily = deferBlockToDate(db, '2026-12-30', daily.block.id, '2026-12-31');
  assert.equal(deferredDaily.block.pyqDailyDate, '2026-12-30');
  assert.equal(deferredDaily.fromPlan.blocks.some((b) => b.pyqDailyDate === '2026-12-30'), false);

  const mock = addManualBlockToDate(db, '2026-12-30', {
    type: 'test',
    subjectId: 's1',
    pyqTestId: 'pyqt-1',
  });
  const deferredMock = deferBlockToDate(db, '2026-12-30', mock.block.id, '2026-12-31');
  assert.equal(deferredMock.block.pyqTestId, 'pyqt-1');
  assert.equal(deferredMock.fromPlan.blocks.some((b) => b.pyqTestId === 'pyqt-1'), false);
});

