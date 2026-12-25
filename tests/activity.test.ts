import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  buildActivityHeatmap,
  buildDoneList,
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

test('buildActivityHeatmap classifies partial, baseline, +1, and +2+ overachievement tiers', () => {
  const today = '2026-12-25';
  const dPartial = addDays(today, -3);
  const dBase = addDays(today, -2);
  const dPlus1 = addDays(today, -1);
  const db = createEmptyDatabase('+0530');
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
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 60, completed: true, completedAt: dBase },
            { id: 'l2', title: 'L2', order: 2, durationMinutes: 60, completed: true, completedAt: dPlus1 },
            { id: 'l3', title: 'L3', order: 3, durationMinutes: 60, completed: true, completedAt: dPlus1 },
            { id: 'l4', title: 'L4', order: 4, durationMinutes: 60, completed: true, completedAt: today },
            { id: 'l5', title: 'L5', order: 5, durationMinutes: 60, completed: true, completedAt: today },
            { id: 'l6', title: 'L6', order: 6, durationMinutes: 60, completed: true, completedAt: today },
            { id: 'l7', title: 'L7', order: 7, durationMinutes: 60, completed: true, completedAt: dPartial },
          ],
        },
      ],
      dpps: [],
    },
  ];
  db.timetable = {
    [dPartial]: {
      date: dPartial,
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: 120,
      adjustedMinutes: 120,
      blocks: [
        { id: 'bp1', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'l7', title: 'L7', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: dPartial, locked: false, order: 1 },
        { id: 'bp2', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', title: 'Unfinished', plannedMinutes: 60, adjustedMinutes: 60, status: 'pending', locked: false, order: 2 },
      ],
    },
    [dBase]: {
      date: dBase,
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        { id: 'bb1', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'l1', title: 'L1', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: dBase, locked: false, order: 1 },
      ],
    },
    [dPlus1]: {
      date: dPlus1,
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: 60,
      adjustedMinutes: 60,
      blocks: [
        { id: 'bo1', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'l2', title: 'L2', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: dPlus1, locked: false, order: 1 },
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
        { id: 'bt1', type: 'lecture', subjectId: 'subj-os', subjectCode: 'OS', subjectName: 'OS', lectureId: 'l4', title: 'L4', plannedMinutes: 60, adjustedMinutes: 60, status: 'completed', completedAt: today, locked: false, order: 1 },
      ],
    },
  };

  const heatmap = buildActivityHeatmap(db, today, 7);
  assert.equal(heatmap.find((d) => d.date === dPartial)?.tier, 'partial');
  assert.equal(heatmap.find((d) => d.date === dBase)?.tier, 'baseline');
  assert.equal(heatmap.find((d) => d.date === dBase)?.level, 2);
  assert.equal(heatmap.find((d) => d.date === dPlus1)?.tier, 'plus1');
  assert.equal(heatmap.find((d) => d.date === dPlus1)?.level, 3);
  assert.equal(heatmap.find((d) => d.date === today)?.tier, 'plus2');
  assert.equal(heatmap.find((d) => d.date === today)?.level, 4);
});
