import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  addManualBlockToDate,
  buildScheduleFromDate,
  cleanupRemovedSubjectRefs,
  closeDay,
  computeGoalSummary,
  ensureTimetableInitialized,
  mirrorBlockToEntity,
  rebuildTodayPlan,
  syncBlocksForEntity,
} from '../server/services/scheduler.js';
import type { PyqTestSession, ScheduledBlock, Subject } from '../server/types.js';

function makeSubject(id: string, code: string, name: string, order: number, durations: number[]): Subject {
  return {
    id,
    code,
    name,
    order,
    pyqTarget: 0,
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
    plannedTests: [
      {
        id: `test-${id}-1`,
        subjectId: id,
        title: `${code} Weekly Test`,
        kind: 'weekly',
        plannedDate: '2026-12-28',
        syllabus: `${code} Core`,
        estimatedMinutes: 90,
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

function makePyqTest(id: string, title = 'GATE Mock 1'): PyqTestSession {
  return {
    id,
    title,
    mode: 'regular_mock',
    status: 'in_progress',
    durationMinutes: 60,
    elapsedSeconds: 0,
    totalMarks: 25,
    startedAt: '2026-12-25T00:00:00.000Z',
    updatedAt: '2026-12-25T00:00:00.000Z',
    items: [],
  };
}

test('SRV-C3-001: cleanupRemovedSubjectRefs preserves Daily 15 and PYQ test blocks when deleting subjects[0]', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    makeSubject('s0', 'OS', 'Operating Systems', 1, [60]),
    makeSubject('s1', 'CN', 'Computer Networks', 2, [60]),
  ];
  db.pyqTests = [makePyqTest('pyqt-1')];

  const lec = addManualBlockToDate(db, '2026-12-25', {
    type: 'lecture',
    subjectId: 's0',
    chapterId: 'ch-s0-1',
    lectureId: 'lec-s0-1',
  });
  const daily = addManualBlockToDate(db, '2026-12-25', {
    type: 'test',
    subjectId: 's0',
    pyqDailyDate: '2026-12-25',
  });
  daily.block.status = 'completed';
  const mock = addManualBlockToDate(db, '2026-12-25', {
    type: 'test',
    subjectId: 's0',
    pyqTestId: 'pyqt-1',
  });
  assert.ok(lec.block && daily.block && mock.block);

  cleanupRemovedSubjectRefs(db, ['s0']);

  const remaining = db.timetable['2026-12-25'].blocks;
  assert.equal(remaining.some((b) => b.lectureId === 'lec-s0-1'), false);
  assert.equal(remaining.some((b) => b.pyqDailyDate === '2026-12-25'), true);
  assert.equal(remaining.some((b) => b.pyqTestId === 'pyqt-1'), true);
});

test('SRV-C3-002 (intentional contract 6d69fde): addManualBlockToDate keeps closed flag and pace metrics unchanged', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 60;
  db.settings.weekendCapacityMinutes = 60;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60])];
  db.settings.activeSubjectIds = ['s1'];

  const { todayPlan } = ensureTimetableInitialized(db, '2026-12-25', 5);
  closeDay(
    db,
    {
      date: '2026-12-25',
      blockOverrides: [{ blockId: todayPlan.blocks[0].id, completed: true, actualMinutes: 90 }],
    },
    '2026-12-25',
    5,
  );
  const factorBefore = db.timetable['2026-12-25'].dailyPaceFactor;
  const ewmaBefore = db.timetable['2026-12-25'].ewmaAfter;
  const historyBefore = structuredClone(db.meta.paceHistory);

  const added = addManualBlockToDate(db, '2026-12-25', {
    type: 'lecture',
    subjectId: 's1',
    chapterId: 'ch-s1-1',
    lectureId: 'lec-s1-2',
  });
  assert.equal(added.block.locked, true);
  assert.equal(db.timetable['2026-12-25'].closed, true);
  assert.equal(db.timetable['2026-12-25'].dailyPaceFactor, factorBefore);
  assert.equal(db.timetable['2026-12-25'].ewmaAfter, ewmaBefore);
  assert.deepEqual(db.meta.paceHistory, historyBefore);
});

test('SRV-C3-003: mirrorBlockToEntity clears actualMinutes on sibling unclosed-day blocks for lecture, DPP, and test', () => {
  const db = createEmptyDatabase('+0530');
  db.meta.currentPaceFactor = 1.0;
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60])];

  const cases: Array<{
    label: string;
    input: Parameters<typeof addManualBlockToDate>[2];
    match: (b: ScheduledBlock) => boolean;
    entityActual: () => number | undefined;
    expectedReset: number;
  }> = [
    {
      label: 'lecture',
      input: { type: 'lecture', subjectId: 's1', chapterId: 'ch-s1-1', lectureId: 'lec-s1-1' },
      match: (b) => b.lectureId === 'lec-s1-1',
      entityActual: () => db.subjects[0].chapters[0].lectures[0].actualMinutes,
      expectedReset: 60,
    },
    {
      label: 'dpp',
      input: { type: 'dpp', subjectId: 's1', dppId: 'dpp-s1-1' },
      match: (b) => b.dppId === 'dpp-s1-1',
      entityActual: () => db.subjects[0].dpps[0].actualMinutes,
      expectedReset: 45,
    },
    {
      label: 'test',
      input: { type: 'test', subjectId: 's1', testId: 'test-s1-1' },
      match: (b) => b.testId === 'test-s1-1',
      entityActual: () => db.subjects[0].plannedTests?.[0].actualMinutes,
      expectedReset: 90,
    },
  ];

  for (const c of cases) {
    const dayA = addManualBlockToDate(db, '2026-12-25', c.input);
    const dayB = addManualBlockToDate(db, '2026-12-26', c.input);
    dayA.block.status = 'completed';
    dayA.block.actualMinutes = 120;
    mirrorBlockToEntity(db, dayA.block, '2026-12-25', {
      status: 'completed',
      updateActualMinutes: true,
      syncOtherPlans: syncBlocksForEntity,
    });
    assert.equal(dayB.block.actualMinutes, 120, `${c.label}: sibling should receive 120`);
    assert.equal(dayB.block.adjustedMinutes, 120, `${c.label}: sibling adjustedMinutes should be 120`);

    // Simulate PATCH { actualMinutes: null }
    dayA.block.actualMinutes = undefined;
    mirrorBlockToEntity(db, dayA.block, '2026-12-25', {
      updateActualMinutes: true,
      syncOtherPlans: syncBlocksForEntity,
    });
    assert.equal(c.entityActual(), undefined, `${c.label}: entity actualMinutes should clear`);
    const siblingAfter = db.timetable['2026-12-26'].blocks.find(c.match)!;
    assert.equal(siblingAfter.actualMinutes, undefined, `${c.label}: sibling actualMinutes should clear`);
    assert.equal(siblingAfter.adjustedMinutes, c.expectedReset, `${c.label}: sibling adjustedMinutes should reset`);
  }
});

test('SRV-C3-004 & SRV-C3-005: isBlockStillValid retains cross-subject PYQ blocks with missing subjectId and drops orphaned pyqTestId', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [];
  db.pyqTests = [makePyqTest('pyqt-live', 'Live Mock'), makePyqTest('pyqt-deleted', 'Deleted Mock')];

  const daily = addManualBlockToDate(db, '2026-12-25', {
    type: 'test',
    subjectId: '',
    pyqDailyDate: '2026-12-25',
  });
  const liveMock = addManualBlockToDate(db, '2026-12-25', {
    type: 'test',
    subjectId: '',
    pyqTestId: 'pyqt-live',
  });
  const deadMock = addManualBlockToDate(db, '2026-12-25', {
    type: 'test',
    subjectId: '',
    pyqTestId: 'pyqt-deleted',
  });
  assert.equal(daily.block.subjectId, 'pw-ae');
  assert.equal(liveMock.block.subjectId, 'pw-ae');
  assert.equal(deadMock.block.subjectId, 'pw-ae');

  // Add a subject (so validSubjectIds is non-empty without 'pw-ae') and delete 'pyqt-deleted'.
  db.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60])];
  db.pyqTests = [db.pyqTests[0]];

  const rebuilt = rebuildTodayPlan(db, '2026-12-25', 3);
  const blocks = rebuilt.todayPlan.blocks;
  assert.equal(blocks.some((b) => b.pyqDailyDate === '2026-12-25'), true);
  assert.equal(blocks.some((b) => b.pyqTestId === 'pyqt-live'), true);
  assert.equal(blocks.some((b) => b.pyqTestId === 'pyqt-deleted'), false);

  // Also verify deleting a borrowed db.subjects[0] preserves live PYQ blocks on subsequent build.
  const borrowedDaily = addManualBlockToDate(db, '2026-12-26', {
    type: 'test',
    subjectId: 's1',
    pyqDailyDate: '2026-12-26',
  });
  borrowedDaily.block.status = 'completed';
  db.subjects = [];
  const [nextPlan] = buildScheduleFromDate(db, '2026-12-26', 1);
  assert.equal(nextPlan.blocks.some((b) => b.pyqDailyDate === '2026-12-26'), true);
});

test('SRV-C3-006: Daily 15 auto-pin displacing blocks from full Today re-queues them into futurePlans', () => {
  // Case 1: initial build with auto-pin enabled
  const db1 = createEmptyDatabase('+0530');
  db1.settings.weekdayCapacityMinutes = 120;
  db1.settings.weekendCapacityMinutes = 120;
  db1.settings.pyqSettings = {
    includeSolutionsPdfs: false,
    showQuarantinedGa: false,
    dailyChallengeUntimed: false,
    includePartialPapers: true,
    customPresets: [],
    ...(db1.settings.pyqSettings ?? {}),
    dailyChallengeEnabled: true,
    dailyChallengeAutoPin: true,
    dailyChallengeMinutes: 30,
  };
  db1.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: false,
    includePyqs: false,
    includeRevisions: false,
  };
  db1.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60])];
  db1.settings.activeSubjectIds = ['s1'];

  const init1 = ensureTimetableInitialized(db1, '2026-12-25', 4);
  assert.equal(init1.todayPlan.blocks.some((b) => b.pyqDailyDate === '2026-12-25'), true);
  assert.deepEqual(
    init1.todayPlan.blocks.filter((b) => b.lectureId).map((b) => b.lectureId),
    ['lec-s1-1'],
  );
  assert.equal(init1.futurePlans[0].blocks[0].lectureId, 'lec-s1-2');
  const all1 = [init1.todayPlan, ...init1.futurePlans].flatMap((p) => p.blocks).map((b) => b.lectureId).filter(Boolean);
  assert.deepEqual(all1, ['lec-s1-1', 'lec-s1-2', 'lec-s1-3']);

  // Case 2: existing initialized full Today + existing futurePlans, then auto-pin enabled
  const db2 = createEmptyDatabase('+0530');
  db2.settings.weekdayCapacityMinutes = 120;
  db2.settings.weekendCapacityMinutes = 120;
  db2.settings.timetableGoal = {
    mode: 'hours_per_day',
    includeDpps: false,
    includePyqs: false,
    includeRevisions: false,
  };
  db2.subjects = [makeSubject('s1', 'OS', 'Operating Systems', 1, [60, 60, 60])];
  db2.settings.activeSubjectIds = ['s1'];
  ensureTimetableInitialized(db2, '2026-12-25', 4);

  db2.settings.pyqSettings = {
    includeSolutionsPdfs: false,
    showQuarantinedGa: false,
    dailyChallengeUntimed: false,
    includePartialPapers: true,
    customPresets: [],
    ...(db2.settings.pyqSettings ?? {}),
    dailyChallengeEnabled: true,
    dailyChallengeAutoPin: true,
    dailyChallengeMinutes: 30,
  };
  const afterPin = ensureTimetableInitialized(db2, '2026-12-25', 4);
  assert.equal(afterPin.changed, true);
  assert.equal(afterPin.todayPlan.blocks.some((b) => b.pyqDailyDate === '2026-12-25'), true);
  assert.equal(afterPin.futurePlans[0].blocks[0].lectureId, 'lec-s1-2');
  const all2 = [afterPin.todayPlan, ...afterPin.futurePlans].flatMap((p) => p.blocks).map((b) => b.lectureId).filter(Boolean);
  assert.deepEqual(all2, ['lec-s1-1', 'lec-s1-2', 'lec-s1-3']);
});

test('SRV-C3-007: computeGoalSummary reflects tighter per-subject deadline in daysBehind under active_in_days mode', () => {
  const db = createEmptyDatabase('+0530');
  db.settings.weekdayCapacityMinutes = 240;
  db.settings.weekendCapacityMinutes = 240;
  db.settings.timetableGoal = {
    mode: 'active_in_days',
    targetDate: '2027-01-14', // today + 20
    includeDpps: false,
    includePyqs: false,
    includeRevisions: false,
  };
  db.subjects = [
    makeSubject('sA', 'OS', 'Operating Systems', 1, [600, 600]), // 1200m
    makeSubject('sB', 'CN', 'Computer Networks', 2, [600]), // 600m
  ];
  db.settings.activeSubjectIds = ['sA', 'sB'];
  db.settings.subjectTargetDates = {
    sA: '2026-12-27', // today + 2 -> 600m/day, ceil(1200/240) - 2 = 3 days behind
  };

  const summary = computeGoalSummary(db, '2026-12-25');
  assert.equal(summary.requiredMinutesPerDay, 630);
  assert.equal(summary.status, 'behind');
  assert.equal(summary.daysBehind, 3);
});

test('GET /api/timetable initializes via cloned draft and persists safely in isolated GCC_DATA_DIR', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-tt-route-'));
  const origDataDir = process.env.GCC_DATA_DIR;
  const origEnvFile = process.env.GCC_ENV_FILE;
  let server: http.Server | undefined;
  try {
    process.env.GCC_DATA_DIR = tempDir;
    process.env.GCC_ENV_FILE = path.join(tempDir, '.env');
    const { createApp } = await import('../server/index.js');
    const store = await import('../server/store.js');
    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/timetable`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { today: string; todayPlan: { date: string; frozen: boolean }; futurePlans: unknown[] };
    assert.equal(body.todayPlan.date, body.today);
    assert.equal(body.todayPlan.frozen, true);
    assert.equal(body.futurePlans.length, 13);
    assert.equal(fs.existsSync(store.DB_PATH), true);
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    if (origDataDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = origDataDir;
    if (origEnvFile === undefined) delete process.env.GCC_ENV_FILE;
    else process.env.GCC_ENV_FILE = origEnvFile;
    fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
