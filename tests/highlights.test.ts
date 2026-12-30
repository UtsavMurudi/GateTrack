import assert from 'node:assert/strict';
import test from 'node:test';
import type { AppDatabase } from '../server/types.js';
import {
  buildOnThisDay,
  buildStatsPoster,
  buildWrappedSummary,
} from '../server/services/highlights.js';

function createEmptyDb(): AppDatabase {
  return {
    meta: {
      schemaVersion: 1,
      isDemo: false,
      lastDateOpened: '2026-12-26',
      currentPaceFactor: 1,
      paceHistory: [],
      setupDismissed: true,
    },
    settings: {
      examDate: '2028-02-05',
      timezoneOffset: '+0530',
      weekdayCapacityMinutes: 240,
      weekendCapacityMinutes: 300,
      dppDefaultMinutes: 45,
      pyqBlockMinutes: 60,
      revisionBlockMinutes: 30,
      masteryWeights: { lectures: 0.4, dpps: 0.25, pyqs: 0.35 },
      paceEwmaAlpha: 0.35,
      themeMode: 'dark',
      dailyEffortTargetMinutes: 180,
      weeklyEffortTargetMinutes: 1200,
    },
    subjects: [],
    revisions: [],
    timetable: {},
    ticktickCache: { sessions: [], taskTitles: {} },
    studySessions: [],
  };
}

function createRichDb(): AppDatabase {
  const db = createEmptyDb();
  db.subjects = [
    {
      id: 'sub-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 200,
      pyqSolved: 120,
      pyqAccuracyPct: 82,
      chapters: [
        {
          id: 'ch-vm',
          subjectId: 'sub-os',
          title: 'Virtual Memory',
          order: 1,
          lectures: [
            {
              id: 'lec-1',
              title: 'Paging Basics',
              order: 1,
              durationMinutes: 90,
              completed: true,
              completedAt: '2026-11-26T10:00:00.000Z',
            },
            {
              id: 'lec-2',
              title: 'TLB & Thrashing',
              order: 2,
              durationMinutes: 75,
              completed: true,
              completedAt: '2026-12-10T10:00:00.000Z',
            },
          ],
        },
      ],
      dpps: [
        {
          id: 'dpp-1',
          subjectId: 'sub-os',
          title: 'OS DPP 1',
          estimatedMinutes: 45,
          completed: true,
          completedAt: '2026-12-11T10:00:00.000Z',
        },
      ],
      pyqLogs: [
        { id: 'p-1', subjectId: 'sub-os', date: '2026-12-12', count: 25, correctCount: 20, source: 'manual' },
        { id: 'p-2', subjectId: 'sub-os', date: '2026-09-27', count: 15, correctCount: 10, source: 'manual' },
      ],
    },
    {
      id: 'sub-cn',
      code: 'CN',
      name: 'Computer Networks',
      order: 2,
      pyqTarget: 150,
      pyqSolved: 40,
      pyqAccuracyPct: 60,
      chapters: [],
      dpps: [],
      pyqLogs: [],
    },
  ];
  db.revisions = [
    {
      id: 'rev-1',
      subjectId: 'sub-os',
      subjectName: 'Operating Systems',
      chapterId: 'ch-vm',
      chapterTitle: 'Virtual Memory',
      stageIndex: 3,
      intervalDays: 30,
      lastRevisedDate: '2026-12-15',
      nextDueDate: '2027-01-14',
      confidence: 'high',
      totalRevisions: 3,
      autoAdded: true,
      actionMethod: 'Re-solve TLB traps',
      history: [
        {
          date: '2026-11-25',
          confidence: 'low',
          prevStage: 0,
          nextStage: 1,
          prevIntervalDays: 3,
          nextIntervalDays: 7,
          actionMethod: 'Read notes',
          prevFsrs: { stability: 3, difficulty: 6, reps: 1, lapses: 1 },
        },
        {
          date: '2026-12-15',
          confidence: 'high',
          prevStage: 1,
          nextStage: 3,
          prevIntervalDays: 7,
          nextIntervalDays: 30,
          actionMethod: 'Timed recall',
          prevFsrs: { stability: 8, difficulty: 5, reps: 2, lapses: 1 },
        },
      ],
      fsrs: { stability: 34.5, difficulty: 4.8, reps: 3, lapses: 1 },
    },
  ];
  // 3 late-night sessions (>22:00 IST => >=16:30 UTC)
  db.studySessions = [
    {
      id: 's1',
      source: 'stopwatch',
      subjectId: 'sub-os',
      subjectCode: 'OS',
      kind: 'lecture',
      title: 'TLB & Thrashing',
      startTime: '2026-12-10T17:30:00.000Z', // 23:00 IST
      endTime: '2026-12-10T18:30:00.000Z',
      durationMinutes: 60,
      date: '2026-12-10',
    },
    {
      id: 's2',
      source: 'stopwatch',
      subjectId: 'sub-os',
      subjectCode: 'OS',
      kind: 'pyq',
      title: 'OS PYQ Set',
      startTime: '2026-12-12T18:00:00.000Z', // 23:30 IST
      endTime: '2026-12-12T19:00:00.000Z',
      durationMinutes: 60,
      date: '2026-12-12',
    },
    {
      id: 's3',
      source: 'stopwatch',
      subjectId: 'sub-os',
      subjectCode: 'OS',
      kind: 'revision',
      title: 'VM Recall',
      startTime: '2026-12-15T17:00:00.000Z', // 22:30 IST
      endTime: '2026-12-15T17:45:00.000Z',
      durationMinutes: 45,
      date: '2026-12-15',
    },
  ];
  db.gateGrindSnapshot = {
    capturedAt: '2026-12-20T10:00:00.000Z',
    routesScanned: ['/tests'],
    aptitude: { topics: [] },
    lists: [],
    tests: [
      { title: 'OS Subject Mock 1', kind: 'subject_test', score: 74, maxScore: 100, status: 'completed', dateHint: '2026-12-18' },
    ],
  };
  return db;
}

test('buildWrappedSummary handles empty database safely', () => {
  const res = buildWrappedSummary(createEmptyDb(), '2026-12-26', 'month');
  assert.equal(res.hasData, false);
  assert.equal(res.totalMinutes, 0);
  assert.equal(res.topSubject, null);
  assert.equal(res.comebackChapter, null);
  assert.equal(res.studyRhythm.activeDays, 0);
  assert.equal(res.persona.title, 'AWAITING SIGNAL');
  assert.ok(res.availableKeys.length >= 1);
});

test('buildWrappedSummary detects midnight persona, top subject, comeback chapter, and trap', () => {
  const res = buildWrappedSummary(createRichDb(), '2026-12-26', 'month', '2026-12');
  assert.equal(res.hasData, true);
  assert.equal(res.periodLabel, 'DECEMBER 2026');
  assert.equal(res.totalMinutes, 165);
  assert.equal(res.totalLectures, 1);
  assert.equal(res.totalDpps, 1);
  assert.equal(res.totalPyqs, 25);
  assert.equal(res.totalRevisions, 1);
  assert.equal(res.persona.title, 'THE MIDNIGHT ARCHITECT');
  assert.equal(res.topSubject?.code, 'OS');
  assert.equal(res.comebackChapter?.chapterTitle, 'Virtual Memory');
  assert.ok(res.studyRhythm.activeDays > 0);
  assert.ok(res.miniBreakdown.length >= 4);
  assert.ok(res.studyRhythm.peakDayLabel);
});

test('buildStatsPoster aggregates totals, weekday distribution, and 4 favorites without diary', () => {
  const poster = buildStatsPoster(createRichDb(), '2026-12-26', 'year');
  assert.equal(poster.periodLabel, 'YEAR 2026');
  assert.equal(poster.totals.minutes, 165);
  assert.equal(poster.totals.hours, 2.8);
  assert.equal(poster.totals.pyqs, 40);
  assert.equal(poster.totals.mocksCompleted, 1);
  assert.equal(poster.byWeekday.length, 7);
  const weekdayMinSum = poster.byWeekday.reduce((acc, w) => acc + w.minutes, 0);
  assert.equal(weekdayMinSum, 165);
  assert.equal(poster.favorites.length, 4);
  assert.equal(poster.favorites[0].slot, 'Top Subject');
  assert.equal(poster.favorites[2].title, 'OS Subject Mock 1');
});

test('buildStatsPoster all-time fallback sums every completed lecture when no stopwatch sessions exist', () => {
  const db = createEmptyDb();
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      dpps: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Memory',
          order: 1,
          lectures: [
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 90, completed: true, completedAt: '2026-10-01' },
            { id: 'l2', title: 'L2', order: 2, durationMinutes: 90, completed: true, completedAt: '2026-10-02' },
            { id: 'l3', title: 'L3', order: 3, durationMinutes: 60, completed: true, completedAt: '2026-10-03' },
          ],
        },
      ],
    },
  ];
  const poster = buildStatsPoster(db, '2026-12-26', 'all');
  assert.equal(poster.bySubject[0]?.code, 'OS');
  assert.equal(poster.bySubject[0]?.hours, 4);

  const yearPoster = buildStatsPoster(db, '2026-12-26', 'year');
  assert.equal(yearPoster.bySubject[0]?.code, 'OS');
  assert.equal(yearPoster.bySubject[0]?.hours, 4);
  assert.equal(yearPoster.totals.minutes, 0);

  const monthPoster = buildStatsPoster(db, '2026-12-26', 'month');
  assert.equal(monthPoster.bySubject[0]?.hours, 0);
});

test('buildOnThisDay finds 30d/90d echoes with grace window', () => {
  const db = createRichDb();
  const res = buildOnThisDay(db, '2026-12-26');
  assert.ok(res.echoes.some((e) => e.offsetDays === 30));
  assert.ok(res.echoes.some((e) => e.offsetDays === 90));
});

test('buildOnThisDay handles empty database safely', () => {
  const res = buildOnThisDay(createEmptyDb(), '2026-12-26');
  assert.equal(res.echoes.length, 0);
  assert.equal(res.earliestActivityDate, null);
  assert.equal(res.daysTracked, 0);
});

test('buildWrappedSummary keeps per-subject minutes aligned with headline stopwatch total', () => {
  const db = createEmptyDb();
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      dpps: [],
      chapters: [],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'DBMS',
      order: 2,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      dpps: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-dbms',
          title: 'Normalization',
          order: 1,
          lectures: [
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 90, completed: true, completedAt: '2026-12-20' },
          ],
        },
      ],
    },
  ];
  db.studySessions = [
    {
      id: 'sw-1',
      source: 'stopwatch',
      subjectId: 'subj-os',
      subjectCode: 'OS',
      kind: 'lecture',
      title: 'OS Study',
      startTime: '2026-12-20T09:00:00+0530',
      endTime: '2026-12-20T09:20:00+0530',
      durationMinutes: 20,
      date: '2026-12-20',
    },
  ];

  const summary = buildWrappedSummary(db, '2026-12-26', 'month', '2026-12');
  assert.equal(summary.totalMinutes, 20);
  if (summary.topSubject) {
    assert.ok(summary.topSubject.minutes <= summary.totalMinutes);
  }
});

test('buildStatsPoster scope=all includes undated pyqLogs consistently with lectures and DPPs', () => {
  const db = createEmptyDb();
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 50,
      pyqSolved: 15,
      pyqLogs: [
        { id: 'p1', subjectId: 'subj-os', date: '2026-12-20', count: 10, source: 'manual' },
        { id: 'p2', subjectId: 'subj-os', date: '', count: 5, source: 'manual' },
      ],
      dpps: [
        {
          id: 'd1',
          subjectId: 'subj-os',
          title: 'DPP 1',
          estimatedMinutes: 30,
          completed: true,
        },
      ],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-os',
          title: 'Processes',
          order: 1,
          lectures: [
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 60, completed: true },
          ],
        },
      ],
    },
  ];

  const poster = buildStatsPoster(db, '2026-12-26', 'all');
  assert.equal(poster.totals.lectures, 1);
  assert.equal(poster.totals.dpps, 1);
  assert.equal(poster.totals.pyqs, 15);
});

test('buildStatsPoster excludes checkpoints and aptitude drills from mocks and scopes by date', () => {
  const db = createRichDb();
  db.gateGrindSnapshot!.tests.push(
    { title: 'CP1', kind: 'checkpoint', score: 20, maxScore: 20, status: 'completed', dateHint: '2026-12-19' },
    { title: 'Apt Timed', kind: 'aptitude_timed', score: 15, maxScore: 15, status: 'completed', dateHint: '2026-12-20' },
    { title: 'Old Full Mock', kind: 'regular_mock', score: 82, maxScore: 100, status: 'completed', dateHint: '2026-10-05' },
  );

  const monthPoster = buildStatsPoster(db, '2026-12-26', 'month');
  assert.equal(monthPoster.totals.mocksCompleted, 1);
  assert.equal(monthPoster.favorites[2].title, 'OS Subject Mock 1');

  const yearPoster = buildStatsPoster(db, '2026-12-26', 'year');
  assert.equal(yearPoster.totals.mocksCompleted, 2);
  assert.equal(yearPoster.favorites[2].title, 'Old Full Mock');
});

test('buildStatsPoster does not mix lecture fallback hours with stopwatch totals and includes undated revisions in scope=all', () => {
  const db = createEmptyDb();
  db.subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      dpps: [],
      chapters: [],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'DBMS',
      order: 2,
      pyqTarget: 10,
      pyqSolved: 0,
      pyqLogs: [],
      dpps: [],
      chapters: [
        {
          id: 'ch-1',
          subjectId: 'subj-dbms',
          title: 'Normalization',
          order: 1,
          lectures: [
            { id: 'l1', title: 'L1', order: 1, durationMinutes: 90, completed: true, completedAt: '2026-12-20' },
          ],
        },
      ],
    },
  ];
  db.studySessions = [
    {
      id: 'sw-1',
      source: 'stopwatch',
      subjectId: 'subj-os',
      subjectCode: 'OS',
      kind: 'lecture',
      title: 'OS Study',
      startTime: '2026-12-20T09:00:00+0530',
      endTime: '2026-12-20T09:20:00+0530',
      durationMinutes: 20,
      date: '2026-12-20',
    },
  ];
  db.revisions = [
    {
      id: 'rev-undated',
      subjectId: 'subj-os',
      subjectName: 'Operating Systems',
      chapterTitle: 'Deadlocks',
      stageIndex: 0,
      intervalDays: 3,
      lastRevisedDate: '2026-12-20',
      nextDueDate: '2026-12-23',
      confidence: 'high',
      totalRevisions: 1,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [
        {
          date: '',
          confidence: 'high',
          prevStage: 0,
          nextStage: 1,
          prevIntervalDays: 3,
          nextIntervalDays: 7,
          actionMethod: 'Recall',
        },
      ],
    },
  ];

  const monthPoster = buildStatsPoster(db, '2026-12-26', 'month');
  assert.equal(monthPoster.totals.hours, 0.3);
  assert.equal(monthPoster.bySubject.find((s) => s.code === 'DBMS')?.hours, 0);

  const allPoster = buildStatsPoster(db, '2026-12-26', 'all');
  assert.equal(allPoster.totals.revisions, 1);
});

test('buildWrappedSummary counts revision history entries in peakDayActions', () => {
  const db = createEmptyDb();
  db.revisions = [
    {
      id: 'rev-1',
      subjectId: 'subj-os',
      subjectName: 'Operating Systems',
      chapterTitle: 'VM',
      stageIndex: 2,
      intervalDays: 14,
      lastRevisedDate: '2026-12-20',
      nextDueDate: '2027-01-03',
      confidence: 'high',
      totalRevisions: 3,
      autoAdded: false,
      actionMethod: 'Recall',
      history: [
        { date: '2026-12-20', confidence: 'low', prevStage: 0, nextStage: 0, prevIntervalDays: 3, nextIntervalDays: 1, actionMethod: '' },
        { date: '2026-12-20', confidence: 'medium', prevStage: 0, nextStage: 1, prevIntervalDays: 1, nextIntervalDays: 7, actionMethod: '' },
        { date: '2026-12-20', confidence: 'high', prevStage: 1, nextStage: 2, prevIntervalDays: 7, nextIntervalDays: 14, actionMethod: '' },
      ],
    },
  ];

  const summary = buildWrappedSummary(db, '2026-12-26', 'month', '2026-12');
  assert.equal(summary.studyRhythm.peakDayActions, 4); // 1 baseline active-day + 3 revision entries
});

test('ignores non-positive pyqLogs correction entries across OnThisDay, Poster, and Wrapped', () => {
  const db = createEmptyDb();
  db.subjects = [
    {
      id: 'sub-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      pyqTarget: 100,
      pyqSolved: 15,
      pyqLogs: [
        // 30 days before 2026-12-26 (inside ±2d window) and in a separate month
        { id: 'neg-30', subjectId: 'sub-os', date: '2026-11-26', count: -5, source: 'gategrind' },
        { id: 'zero-30', subjectId: 'sub-os', date: '2026-11-25', count: 0, source: 'gategrind' },
        // Bridge day between two active days in December
        { id: 'neg-bridge', subjectId: 'sub-os', date: '2026-12-11', count: -2, source: 'gategrind' },
      ],
      dpps: [],
      chapters: [],
    },
  ];

  // C3-BUG-1 & C3-BUG-2: On This Day ignores negative/zero correction logs
  const otd = buildOnThisDay(db, '2026-12-26');
  assert.equal(otd.echoes.length, 0);
  assert.equal(otd.earliestActivityDate, null);
  assert.equal(otd.daysTracked, 0);

  // C3-BUG-2 & C3-BUG-4: Wrapped does not create empty periods or count negative logs as active
  const wrapped = buildWrappedSummary(db, '2026-12-26', 'month', '2026-12');
  assert.equal(wrapped.hasData, false);
  assert.equal(wrapped.activeDaysInPeriod, 0);
  assert.equal(wrapped.bestStreakDays, 0);
  assert.deepEqual(
    wrapped.availableKeys.map((k) => k.key),
    ['2026-12'],
  );

  // C3-BUG-3: Poster does not bridge streaks or bump weekday actions on negative correction days
  db.subjects[0].pyqLogs.push(
    { id: 'pos-10', subjectId: 'sub-os', date: '2026-12-10', count: 5, source: 'manual' },
    { id: 'pos-12', subjectId: 'sub-os', date: '2026-12-12', count: 5, source: 'manual' },
  );
  const poster = buildStatsPoster(db, '2026-12-26', 'month');
  assert.equal(poster.totals.pyqs, 10);
  assert.equal(poster.totals.longestStreak, 1); // 2026-12-11 (-2) must NOT bridge Dec 10 and Dec 12
  // 2026-12-11 is a Friday (index 4 in Mon-first array)
  assert.equal(poster.byWeekday[4].actions, 0);
});
