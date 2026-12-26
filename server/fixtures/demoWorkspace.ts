import type { AppDatabase, Subject } from '../types.js';
import { addDays, createRevisionRow } from '../services/spacedRepetition.js';
import { ensureTimetableInitialized } from '../services/scheduler.js';

/**
 * Clearly-badged optional demo workspace so the user can explore every module immediately,
 * with one-click wipe back to a clean empty workspace.
 */
export function buildDemoWorkspace(
  createEmptyDatabase: (tzOffset?: string) => AppDatabase,
  getTodayLocal: (tzOffset?: string) => string,
  saveDatabase: (db: AppDatabase) => void,
): AppDatabase {
  const today = getTodayLocal('+0530');
  const nowIso = new Date().toISOString();
  const db = createEmptyDatabase('+0530');
  db.meta.isDemo = true;
  db.meta.setupDismissed = true;
  db.meta.currentPaceFactor = 1.08;
  db.meta.lastPwSyncAt = nowIso;
  db.meta.lastGateGrindSyncAt = nowIso;
  db.meta.lastTickTickSyncAt = nowIso;
  db.meta.paceHistory = [
    {
      date: addDays(today, -3),
      plannedMinutes: 180,
      actualMinutes: 195,
      dailyFactor: 1.083,
      ewmaAfter: 1.029,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
    {
      date: addDays(today, -2),
      plannedMinutes: 210,
      actualMinutes: 225,
      dailyFactor: 1.071,
      ewmaAfter: 1.044,
      completedBlocks: 3,
      rolledOverBlocks: 1,
    },
    {
      date: addDays(today, -1),
      plannedMinutes: 195,
      actualMinutes: 224,
      dailyFactor: 1.149,
      ewmaAfter: 1.08,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
  ];

  const subjects: Subject[] = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      accent: 'amber',
      order: 1,
      pyqTarget: 120,
      pyqSolved: 54,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 2, total: 5, averageScore: 68.5, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-os-1', subjectId: 'subj-os', date: addDays(today, -4), count: 24, correctCount: 19, source: 'gategrind', note: 'CPU Scheduling PYQs' },
        { id: 'pyq-os-2', subjectId: 'subj-os', date: addDays(today, -1), count: 30, correctCount: 23, source: 'gategrind', note: 'Deadlocks & Sync' },
      ],
      chapters: [
        {
          id: 'ch-os-1',
          subjectId: 'subj-os',
          title: 'Processes & CPU Scheduling',
          order: 1,
          autoAddedToRevision: true,
          lectures: [
            { id: 'lec-os-1', title: 'Process States & Fork()', order: 1, durationMinutes: 85, actualMinutes: 90, completed: true, completedAt: addDays(today, -9), source: 'pw' },
            { id: 'lec-os-2', title: 'FCFS, SJF & SRTF', order: 2, durationMinutes: 95, actualMinutes: 102, completed: true, completedAt: addDays(today, -8), source: 'pw' },
            { id: 'lec-os-3', title: 'Round Robin & MLFQ', order: 3, durationMinutes: 80, actualMinutes: 84, completed: true, completedAt: addDays(today, -7), source: 'pw' },
          ],
        },
        {
          id: 'ch-os-2',
          subjectId: 'subj-os',
          title: 'Memory Management & Paging',
          order: 2,
          lectures: [
            { id: 'lec-os-4', title: 'Paging & TLB Access Time', order: 1, durationMinutes: 95, completed: false, source: 'pw' },
            { id: 'lec-os-5', title: 'Multi-Level Paging', order: 2, durationMinutes: 90, completed: false, source: 'pw' },
            { id: 'lec-os-6', title: 'Page Replacement Algorithms', order: 3, durationMinutes: 105, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-os-1', subjectId: 'subj-os', chapterTag: 'Scheduling', title: 'OS DPP 01 · Scheduling', questionCount: 15, solvedCount: 15, estimatedMinutes: 45, completed: true, completedAt: addDays(today, -6), source: 'pw' },
        { id: 'dpp-os-2', subjectId: 'subj-os', chapterTag: 'Sync', title: 'OS DPP 02 · Semaphores', questionCount: 15, estimatedMinutes: 45, completed: false, source: 'pw' },
        { id: 'dpp-os-3', subjectId: 'subj-os', chapterTag: 'Paging', title: 'OS DPP 03 · Address Translation', questionCount: 18, estimatedMinutes: 50, completed: false, source: 'pw' },
      ],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'Database Management Systems',
      accent: 'olive',
      order: 2,
      pyqTarget: 110,
      pyqSolved: 38,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 1, total: 4, averageScore: 62, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-dbms-1', subjectId: 'subj-dbms', date: addDays(today, -5), count: 20, correctCount: 15, source: 'gategrind', note: 'ER & Normalization' },
        { id: 'pyq-dbms-2', subjectId: 'subj-dbms', date: addDays(today, -2), count: 18, correctCount: 14, source: 'gategrind', note: 'Relational Algebra' },
      ],
      chapters: [
        {
          id: 'ch-dbms-1',
          subjectId: 'subj-dbms',
          title: 'Normalization & FD Closure',
          order: 1,
          autoAddedToRevision: true,
          lectures: [
            { id: 'lec-dbms-1', title: 'Functional Dependencies & Keys', order: 1, durationMinutes: 90, actualMinutes: 94, completed: true, completedAt: addDays(today, -15), source: 'pw' },
            { id: 'lec-dbms-2', title: '1NF, 2NF, 3NF & BCNF', order: 2, durationMinutes: 100, actualMinutes: 108, completed: true, completedAt: addDays(today, -13), source: 'pw' },
          ],
        },
        {
          id: 'ch-dbms-2',
          subjectId: 'subj-dbms',
          title: 'Transactions & Concurrency',
          order: 2,
          lectures: [
            { id: 'lec-dbms-3', title: 'Conflict Serializability', order: 1, durationMinutes: 85, completed: false, source: 'pw' },
            { id: 'lec-dbms-4', title: '2PL & Timestamp Ordering', order: 2, durationMinutes: 95, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-dbms-1', subjectId: 'subj-dbms', chapterTag: 'Normalization', title: 'DBMS DPP 01 · BCNF Proofs', questionCount: 12, solvedCount: 12, estimatedMinutes: 40, completed: true, completedAt: addDays(today, -11), source: 'pw' },
        { id: 'dpp-dbms-2', subjectId: 'subj-dbms', chapterTag: 'Transactions', title: 'DBMS DPP 02 · Schedules', questionCount: 15, estimatedMinutes: 45, completed: false, source: 'pw' },
      ],
    },
    {
      id: 'subj-algo',
      code: 'ALGO',
      name: 'Algorithms',
      accent: 'cobalt',
      order: 3,
      pyqTarget: 100,
      pyqSolved: 22,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 1, total: 4, averageScore: 59, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-algo-1', subjectId: 'subj-algo', date: addDays(today, -3), count: 22, correctCount: 15, source: 'gategrind', note: 'Asymptotics & Recurrences' },
      ],
      chapters: [
        {
          id: 'ch-algo-1',
          subjectId: 'subj-algo',
          title: 'Asymptotic Analysis & Recurrences',
          order: 1,
          autoAddedToRevision: true,
          lectures: [
            { id: 'lec-algo-1', title: 'Master Theorem Edge Cases', order: 1, durationMinutes: 75, actualMinutes: 80, completed: true, completedAt: addDays(today, -6), source: 'pw' },
          ],
        },
        {
          id: 'ch-algo-2',
          subjectId: 'subj-algo',
          title: 'Greedy & Graph Algorithms',
          order: 2,
          lectures: [
            { id: 'lec-algo-2', title: 'Dijkstra & Bellman-Ford', order: 1, durationMinutes: 90, completed: false, source: 'pw' },
            { id: 'lec-algo-3', title: 'MST: Kruskal & Prim', order: 2, durationMinutes: 80, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-algo-1', subjectId: 'subj-algo', chapterTag: 'Recurrences', title: 'ALGO DPP 01 · Time Complexity', questionCount: 14, estimatedMinutes: 45, completed: false, source: 'pw' },
      ],
    },
  ];

  db.subjects = subjects;

  db.revisions = [
    createRevisionRow({
      id: 'rev-demo-1',
      subjectId: 'subj-dbms',
      subjectName: 'Database Management Systems',
      chapterId: 'ch-dbms-1',
      chapterTitle: 'Normalization & FD Closure',
      date: addDays(today, -15),
      stageIndex: 2, // 14d -> overdue by 1 day!
      confidence: 'low',
      autoAdded: true,
    }),
    createRevisionRow({
      id: 'rev-demo-2',
      subjectId: 'subj-os',
      subjectName: 'Operating Systems',
      chapterId: 'ch-os-1',
      chapterTitle: 'Processes & CPU Scheduling',
      date: addDays(today, -7),
      stageIndex: 1, // 7d -> due today!
      confidence: 'medium',
      autoAdded: true,
    }),
    createRevisionRow({
      id: 'rev-demo-3',
      subjectId: 'subj-algo',
      subjectName: 'Algorithms',
      chapterId: 'ch-algo-1',
      chapterTitle: 'Asymptotic Analysis & Recurrences',
      date: addDays(today, -2),
      stageIndex: 0, // 3d -> upcoming
      confidence: 'high',
      autoAdded: true,
    }),
  ];
  // Flag first row as step-back example visually
  db.revisions[0].lastStepBack = true;
  db.revisions[0].actionMethod = 'Low Step-Back Repair: Re-read weak subtopic notes -> solve 5-10 guided examples -> re-test in short interval';

  db.ticktickCache = {
    lastSyncedAt: nowIso,
    taskTitles: {
      'tt-task-1': 'OS Morning Lecture Notes',
      'tt-task-2': 'DBMS PYQ Sprint',
    },
    sessions: [
      {
        id: 'tt-demo-1',
        type: 1,
        title: 'OS Morning Lecture Notes',
        taskId: 'tt-task-1',
        taskTitle: 'OS Morning Lecture Notes',
        tags: ['OS'],
        startTime: `${today}T07:00:00+0530`,
        endTime: `${today}T08:35:00+0530`,
        durationMinutes: 95,
        date: today,
        subjectId: 'subj-os',
        autoMatchedBy: 'subject_code',
        manualAssignment: false,
        cachedAt: nowIso,
      },
      {
        id: 'tt-demo-2',
        type: 1,
        title: 'DBMS PYQ Sprint',
        taskId: 'tt-task-2',
        taskTitle: 'DBMS PYQ Sprint',
        tags: ['#DBMS'],
        startTime: `${today}T10:15:00+0530`,
        endTime: `${today}T11:05:00+0530`,
        durationMinutes: 50,
        date: today,
        subjectId: 'subj-dbms',
        autoMatchedBy: 'subject_code',
        manualAssignment: false,
        cachedAt: nowIso,
      },
      {
        id: 'tt-demo-3',
        type: 1,
        title: 'Unassigned Revision Drill',
        tags: [],
        startTime: `${today}T14:00:00+0530`,
        endTime: `${today}T14:35:00+0530`,
        durationMinutes: 35,
        date: today,
        manualAssignment: false,
        cachedAt: nowIso,
      },
      {
        id: 'tt-demo-4',
        type: 1,
        title: 'ALGO Master Theorem',
        tags: ['ALGO'],
        startTime: `${addDays(today, -1)}T09:00:00+0530`,
        endTime: `${addDays(today, -1)}T11:10:00+0530`,
        durationMinutes: 130,
        date: addDays(today, -1),
        subjectId: 'subj-algo',
        autoMatchedBy: 'subject_code',
        manualAssignment: false,
        cachedAt: nowIso,
      },
    ],
  };

  db.settings.activeSubjectIds = ['subj-os', 'subj-dbms', 'subj-algo'];
  ensureTimetableInitialized(db, today, 14);
  saveDatabase(db);
  return db;
}
