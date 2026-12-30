import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  buildActivityHeatmap,
  buildDoneList,
  buildYearActivityHeatmap,
  computeNextNearestWins,
} from '../server/services/activity.js';
import { addDays } from '../server/services/spacedRepetition.js';

test('buildActivityHeatmap credits any logged progress across lectures, DPPs, PYQs, and TickTick', () => {
  const today = '2026-12-24';
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating System',
      order: 1,
      pyqTarget: 100,
      pyqSolved: 10,
      pyqLogs: [
        { id: 'p1', subjectId: 'subj-os', date: addDays(today, -2), count: 10, correctCount: 8, source: 'manual' },
      ],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Processes',
          order: 1,
          lectures: [
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 60, completed: true, completedAt: today },
            { id: 'l2', title: 'L2', order: 2, durationMinutes: 60, completed: true, completedAt: addDays(today, -3) },
            { id: 'l3', title: 'L3', order: 3, durationMinutes: 60, completed: false },
          ],
        },
      ],
      dpps: [
        { id: 'd1', subjectId: 'subj-os', title: 'DPP 1', estimatedMinutes: 30, completed: true, completedAt: addDays(today, -4) },
      ],
    },
  ];
  db.ticktickCache.sessions = [
    {
      id: 'tt-1',
      type: 1,
      title: 'OS Focus',
      tags: [],
      startTime: `${addDays(today, -5)}T10:00:00+0530`,
      endTime: `${addDays(today, -5)}T10:25:00+0530`,
      durationMinutes: 25,
      date: addDays(today, -5),
      cachedAt: `${addDays(today, -5)}T10:25:00Z`,
    },
  ];

  const heatmap = buildActivityHeatmap(db, today, 28);
  assert.equal(heatmap.length, 28);
  assert.equal(heatmap.filter((d) => d.isActive).length, 5);
  assert.equal(heatmap[heatmap.length - 1].isActive, true);
  assert.equal(heatmap[heatmap.length - 1].isToday, true);
});

test('built-in stopwatch sessions appear in both heatmap payload and Done Today list', () => {
  const today = '2026-12-26';
  const db = createEmptyDatabase('+0530');
  db.studySessions = [
    {
      id: 'sw-1',
      source: 'stopwatch',
      subjectId: 'subj-os',
      subjectCode: 'OS',
      kind: 'lecture',
      title: 'Paging Deep Dive',
      startTime: `${today}T09:00:00+0530`,
      endTime: `${today}T09:45:00+0530`,
      durationMinutes: 45,
      date: today,
    },
  ];

  const heatmap = buildActivityHeatmap(db, today, 7);
  const todayCell = heatmap.find((d) => d.date === today);
  assert.equal(todayCell?.isActive, true);
  assert.equal(todayCell?.stopwatchMinutes, 45);

  const done = buildDoneList(db, today, '+0530');
  assert.ok(done.some((item) => item.kind === 'stopwatch' && item.title === 'Paging Deep Dive' && item.minutes === 45));
});

test('buildActivityHeatmap flags past days and closed today with unfinished blocks as penalty', () => {
  const today = '2026-12-25';
  const yesterday = addDays(today, -1);
  const db = createEmptyDatabase('+0530');
  db.timetable = {
    [yesterday]: {
      date: yesterday,
      frozen: true,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        { id: 'b1', type: 'lecture', subjectId: 'os', subjectCode: 'OS', subjectName: 'OS', title: 'L1', plannedMinutes: 60, adjustedMinutes: 60, status: 'pending', locked: false, order: 1 },
      ],
    },
    [today]: {
      date: today,
      frozen: true,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        { id: 'b2', type: 'lecture', subjectId: 'os', subjectCode: 'OS', subjectName: 'OS', title: 'L2', plannedMinutes: 60, adjustedMinutes: 60, status: 'pending', locked: false, order: 1 },
      ],
    },
  };

  const openHeatmap = buildActivityHeatmap(db, today, 7);
  const yCell = openHeatmap.find((d) => d.date === yesterday);
  const tOpenCell = openHeatmap.find((d) => d.date === today);
  assert.equal(yCell?.isPenalty, true);
  assert.equal(yCell?.missedBlocks, 1);
  // Open today should NOT be flagged red before Close Day
  assert.equal(tOpenCell?.isPenalty, false);

  db.timetable[today].closed = true;
  const closedHeatmap = buildActivityHeatmap(db, today, 7);
  const tClosedCell = closedHeatmap.find((d) => d.date === today);
  assert.equal(tClosedCell?.isPenalty, true);
  assert.equal(tClosedCell?.missedBlocks, 1);
});

test('buildDoneList aggregates today completions without duplicating linked block lectures', () => {
  const today = '2026-12-24';
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'OS',
      order: 1,
      pyqTarget: 50,
      pyqSolved: 5,
      pyqLogs: [
        { id: 'p1', subjectId: 'subj-os', date: today, count: 5, correctCount: 4, source: 'manual' },
      ],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'CPU',
          order: 1,
          lectures: [
            { id: 'l1', title: 'Scheduling', order: 1, durationMinutes: 60, actualMinutes: 55, completed: true, completedAt: today },
            { id: 'l2', title: 'Deadlocks', order: 2, durationMinutes: 45, completed: true, completedAt: today },
          ],
        },
      ],
      dpps: [],
    },
  ];
  db.timetable = {
    [today]: {
      date: today,
      frozen: true,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        {
          id: 'b1',
          type: 'lecture',
          subjectId: 'subj-os',
          subjectCode: 'OS',
          subjectName: 'OS',
          lectureId: 'l1',
          title: 'Scheduling',
          plannedMinutes: 60,
          adjustedMinutes: 60,
          actualMinutes: 55,
          status: 'completed',
          locked: false,
          order: 1,
        },
      ],
    },
  };

  const done = buildDoneList(db, today);
  // b1 (dedupes l1), l2, p1
  assert.equal(done.length, 3);
  assert.ok(done.some((i) => i.id === 'blk-b1'));
  assert.ok(done.some((i) => i.id === 'lec-l2'));
  assert.ok(done.some((i) => i.id === 'pyq-p1'));
});

test('computeNextNearestWins surfaces closest tangible milestones first', () => {
  const today = '2026-12-24';
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'OS',
      order: 1,
      pyqTarget: 100,
      pyqSolved: 23,
      pyqLogs: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Paging',
          order: 1,
          lectures: [
            { id: 'l1', title: '1', order: 1, durationMinutes: 30, completed: true },
            { id: 'l2', title: '2', order: 2, durationMinutes: 30, completed: true },
            { id: 'l3', title: '3', order: 3, durationMinutes: 30, completed: true },
            { id: 'l4', title: '4', order: 4, durationMinutes: 30, completed: false },
          ],
        },
      ],
      dpps: [],
    },
  ];
  const wins = computeNextNearestWins(db, today, 3);
  assert.ok(wins.length >= 2);
  assert.equal(wins[0].id, 'subj-pyq-subj-os'); // 23/25 = 92%
  assert.equal(wins[0].remaining, 2);
  assert.equal(wins[1].remaining, 1);
  assert.equal(wins[1].pct, 75);
});

test('buildActivityHeatmap classifies partial, baseline, and +1 through +5+ overachievement tiers', () => {
  const today = '2026-12-25';
  const dPartial = addDays(today, -6);
  const dBase = addDays(today, -5);
  const dPlus1 = addDays(today, -4);
  const dPlus2 = addDays(today, -3);
  const dPlus3 = addDays(today, -2);
  const dPlus4 = addDays(today, -1);
  const db = createEmptyDatabase('+0530');
  const makeLec = (id: string, completedAt: string) => ({
    id,
    title: id.toUpperCase(),
    order: 1,
    durationMinutes: 60,
    completed: true,
    completedAt,
  });
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'OS',
      order: 1,
      pyqTarget: 50,
      pyqSolved: 0,
      pyqLogs: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Threads',
          order: 1,
          lectures: [
            makeLec('lp1', dPartial),
            makeLec('lb1', dBase),
            makeLec('l1a', dPlus1),
            makeLec('l1b', dPlus1),
            makeLec('l2a', dPlus2),
            makeLec('l2b', dPlus2),
            makeLec('l2c', dPlus2),
            makeLec('l3a', dPlus3),
            makeLec('l3b', dPlus3),
            makeLec('l3c', dPlus3),
            makeLec('l3d', dPlus3),
            makeLec('l4a', dPlus4),
            makeLec('l4b', dPlus4),
            makeLec('l4c', dPlus4),
            makeLec('l4d', dPlus4),
            makeLec('l4e', dPlus4),
            makeLec('l5a', today),
            makeLec('l5b', today),
            makeLec('l5c', today),
            makeLec('l5d', today),
            makeLec('l5e', today),
            makeLec('l5f', today),
          ],
        },
      ],
      dpps: [],
    },
  ];
  const makePlan = (date: string, lectureId: string, closed = true) => ({
    date,
    frozen: true,
    closed,
    capacityMinutes: 240,
    plannedMinutes: 60,
    adjustedMinutes: 60,
    blocks: [
      { id: `b-${date}`, type: 'lecture' as const, subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId, title: lectureId, plannedMinutes: 60, adjustedMinutes: 60, status: 'completed' as const, completedAt: date, locked: false, order: 1 },
    ],
  });
  db.timetable = {
    [dPartial]: {
      date: dPartial,
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: 120,
      adjustedMinutes: 120,
      blocks: [
        { id: 'bp1', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'lp1', title: 'lp1', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: dPartial, locked: false, order: 1 },
        { id: 'bp2', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', title: 'Unfinished', plannedMinutes: 60, adjustedMinutes: 60, status: 'pending', locked: false, order: 2 },
      ],
    },
    [dBase]: makePlan(dBase, 'lb1'),
    [dPlus1]: makePlan(dPlus1, 'l1a'),
    [dPlus2]: makePlan(dPlus2, 'l2a'),
    [dPlus3]: makePlan(dPlus3, 'l3a'),
    [dPlus4]: makePlan(dPlus4, 'l4a'),
    [today]: makePlan(today, 'l5a', false),
  };

  const heatmap = buildActivityHeatmap(db, today, 14);
  assert.equal(heatmap.find((d) => d.date === dPartial)?.tier, 'partial');
  assert.equal(heatmap.find((d) => d.date === dBase)?.tier, 'baseline');
  assert.equal(heatmap.find((d) => d.date === dBase)?.level, 2);
  assert.equal(heatmap.find((d) => d.date === dPlus1)?.tier, 'plus1');
  assert.equal(heatmap.find((d) => d.date === dPlus1)?.level, 3);
  assert.equal(heatmap.find((d) => d.date === dPlus2)?.tier, 'plus2');
  assert.equal(heatmap.find((d) => d.date === dPlus2)?.level, 4);
  assert.equal(heatmap.find((d) => d.date === dPlus3)?.tier, 'plus3');
  assert.equal(heatmap.find((d) => d.date === dPlus3)?.level, 5);
  assert.equal(heatmap.find((d) => d.date === dPlus4)?.tier, 'plus4');
  assert.equal(heatmap.find((d) => d.date === dPlus4)?.level, 6);
  assert.equal(heatmap.find((d) => d.date === today)?.tier, 'plus5');
  assert.equal(heatmap.find((d) => d.date === today)?.level, 7);
});

test('activity heatmap and done list convert UTC timestamps into local timezone day', () => {
  const db = createEmptyDatabase('+0530');
  // 2026-12-25T20:00:00.000Z is 2026-12-26T01:30:00+0530 (IST).
  const lateNightUtc = '2026-12-25T20:00:00.000Z';
  db.subjects = [
    {
      id: 'subj-ist',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      chapters: [
        {
          id: 'ch-ist',
          subjectId: 'subj-ist',
          title: 'Paging',
          order: 1,
          lectures: [
            { id: 'lec-ist', title: 'TLB', order: 1, durationMinutes: 60, completed: true, completedAt: lateNightUtc },
          ],
        },
      ],
      dpps: [],
    },
  ];
  const heatmap = buildActivityHeatmap(db, '2026-12-26', 7, '+0530');
  assert.equal(heatmap.find((d) => d.date === '2026-12-25')?.lecturesDone, 0);
  assert.equal(heatmap.find((d) => d.date === '2026-12-26')?.lecturesDone, 1);

  const doneToday = buildDoneList(db, '2026-12-26', '+0530');
  assert.equal(doneToday.filter((i) => i.kind === 'lecture').length, 1);
  assert.equal(buildDoneList(db, '2026-12-25', '+0530').filter((i) => i.kind === 'lecture').length, 0);
});

test('completing a past day block today keeps the past day at baseline tier', () => {
  const yesterday = '2026-12-24';
  const today = '2026-12-25';
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      chapters: [
        {
          id: 'ch-os',
          subjectId: 'subj-os',
          title: 'Scheduling',
          order: 1,
          lectures: [
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 60, completed: true, completedAt: yesterday },
            { id: 'l2', title: 'L2', order: 2, durationMinutes: 60, completed: true, completedAt: today },
          ],
        },
      ],
      dpps: [],
    },
  ];
  db.timetable = {
    [yesterday]: {
      date: yesterday,
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: 120,
      adjustedMinutes: 120,
      blocks: [
        { id: 'b1', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'l1', title: 'L1', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: yesterday, locked: false, order: 1 },
        { id: 'b2', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'l2', title: 'L2', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: today, locked: false, order: 2 },
      ],
    },
  };

  const heatmap = buildActivityHeatmap(db, today, 7, '+0530');
  const yCell = heatmap.find((d) => d.date === yesterday)!;
  assert.equal(yCell.isPenalty, false);
  assert.equal(yCell.tier, 'baseline');
  assert.equal(yCell.level, 2);
});

test('buildActivityHeatmap credits built-in GateTrack stopwatch studySessions without TickTick', () => {
  const today = '2026-12-26';
  const db = createEmptyDatabase('+0530');
  db.studySessions = [
    {
      id: 'sw-1',
      source: 'stopwatch',
      kind: 'lecture',
      title: 'OS Paging',
      startTime: '2026-12-25T20:00:00.000Z', // 2026-12-26 01:30 IST
      endTime: '2026-12-25T21:00:00.000Z',
      durationMinutes: 60,
      date: '2026-12-26',
    },
  ];
  const heatmap = buildActivityHeatmap(db, today, 7, '+0530');
  const tCell = heatmap.find((d) => d.date === today)!;
  assert.equal(tCell.isActive, true);
  assert.equal(tCell.ticktickMinutes, 0);
  assert.ok(tCell.score >= 2);
  assert.equal(heatmap.find((d) => d.date === '2026-12-25')?.isActive, false);
});

test('C2-BUG-4: buildDoneList deduplicates completed timetable revision blocks against revision history', () => {
  const today = '2026-12-30';
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 50,
      pyqSolved: 0,
      pyqLogs: [],
      chapters: [],
      dpps: [],
    },
  ];
  db.revisions = [
    {
      id: 'rev-1',
      subjectId: 'subj-os',
      subjectName: 'Operating Systems',
      chapterTitle: 'Paging',
      stageIndex: 1,
      intervalDays: 7,
      lastRevisedDate: today,
      nextDueDate: addDays(today, 7),
      confidence: 'high',
      totalRevisions: 1,
      autoAdded: false,
      actionMethod: 'Active Recall',
      history: [
        {
          date: today,
          confidence: 'high',
          prevStage: 0,
          nextStage: 1,
          prevIntervalDays: 3,
          nextIntervalDays: 7,
          actionMethod: 'Active Recall',
        },
      ],
    },
  ];
  db.timetable = {
    [today]: {
      date: today,
      frozen: true,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 40,
      adjustedMinutes: 40,
      blocks: [
        {
          id: 'blk-rev-1',
          type: 'revision',
          subjectId: 'subj-os',
          subjectCode: 'OS',
          subjectName: 'Operating Systems',
          revisionId: 'rev-1',
          title: 'Revise: Paging',
          plannedMinutes: 40,
          adjustedMinutes: 40,
          status: 'completed',
          completedAt: today,
          locked: false,
          order: 1,
        },
      ],
    },
  };

  const done = buildDoneList(db, today, '+0530');
  assert.equal(done.length, 1);
  assert.equal(done[0].kind, 'block');
  assert.equal(done[0].id, 'blk-blk-rev-1');
});

test('buildYearActivityHeatmap resets on Jan 1 for common and leap years and flags future days safely', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Intro',
          order: 1,
          lectures: [
            { id: 'l-2027', title: 'End 2027', order: 1, durationMinutes: 60, completed: true, completedAt: '2027-12-31' },
            { id: 'l-2028', title: 'Start 2028', order: 2, durationMinutes: 60, completed: true, completedAt: '2028-01-01' },
          ],
        },
      ],
      dpps: [],
    },
  ];
  // Future day with an unfinished block (even if marked closed) must never appear as penalty or active.
  db.timetable = {
    '2028-06-15': {
      date: '2028-06-15',
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        {
          id: 'b-future',
          type: 'lecture',
          subjectId: 'subj-os',
          subjectCode: 'OS',
          subjectName: 'OS',
          title: 'Future Lecture',
          plannedMinutes: 60,
          adjustedMinutes: 60,
          status: 'pending',
          locked: false,
          order: 1,
        },
      ],
    },
  };

  // Common year (2027)
  const y2027 = buildYearActivityHeatmap(db, '2027-01-02', '+0530');
  assert.equal(y2027.length, 365);
  assert.equal(y2027[0].date, '2027-01-01');
  assert.equal(y2027[y2027.length - 1].date, '2027-12-31');
  assert.equal(y2027[0].isFuture, undefined);
  assert.equal(y2027[1].isToday, true);
  assert.equal(y2027[1].isFuture, undefined);
  assert.equal(y2027[2].isFuture, true);
  // Activity logged on 2027-12-31 is in the future when today is 2027-01-02.
  assert.equal(y2027[y2027.length - 1].isActive, false);

  // Leap year (2028): resets on Jan 1 and excludes 2027-12-31
  const y2028 = buildYearActivityHeatmap(db, '2028-01-01', '+0530');
  assert.equal(y2028.length, 366);
  assert.equal(y2028[0].date, '2028-01-01');
  assert.equal(y2028[0].isToday, true);
  assert.equal(y2028[0].isActive, true);
  assert.equal(y2028[y2028.length - 1].date, '2028-12-31');
  assert.ok(y2028.some((d) => d.date === '2028-02-29'));
  assert.equal(y2028.some((d) => d.date === '2027-12-31'), false);
  const futureCell = y2028.find((d) => d.date === '2028-06-15')!;
  assert.equal(futureCell.isFuture, true);
  assert.equal(futureCell.isPenalty, false);
  assert.equal(futureCell.missedBlocks, 0);
  assert.equal(futureCell.isActive, false);
});
