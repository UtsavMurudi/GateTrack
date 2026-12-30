import type {
  AppDatabase,
  BlockType,
  ConfidenceLevel,
  DayPlan,
  GateGrindAptitudeTopic,
  GateGrindProgressSnapshot,
  GateGrindSavedList,
  GateGrindTestAttempt,
  PyqLog,
  RevisionHistoryEntry,
  RevisionRow,
  ScheduledBlock,
  StudySession,
  Subject,
  TickTickSession,
} from '../types.js';
import { addDays, createRevisionRow } from '../services/spacedRepetition.js';
import { ensureTimetableInitialized } from '../services/scheduler.js';
import { initFsrsStateFromLegacy } from '../services/fsrs.js';

interface SubjectProgressProfile {
  lectureRatio: number;
  dppRatio: number;
  testRatio: number;
  pyqRatio: number;
  accuracyPct: number;
  mockDone: number;
  mockTotal: number;
  mockAvg?: number;
  /** Offset window (days ago) across which past completions are distributed. */
  startDaysAgo: number;
  endDaysAgo: number;
}

const PROGRESS_PROFILES: Record<string, SubjectProgressProfile> = {
  'gg-cs-dl': { lectureRatio: 1.0, dppRatio: 1.0, testRatio: 1.0, pyqRatio: 0.88, accuracyPct: 81.4, mockDone: 4, mockTotal: 4, mockAvg: 74.5, startDaysAgo: 365, endDaysAgo: 210 },
  'gg-cs-em': { lectureRatio: 0.92, dppRatio: 0.85, testRatio: 0.78, pyqRatio: 0.78, accuracyPct: 76.2, mockDone: 5, mockTotal: 6, mockAvg: 69.8, startDaysAgo: 350, endDaysAgo: 45 },
  'gg-cs-pds': { lectureRatio: 0.86, dppRatio: 0.82, testRatio: 0.75, pyqRatio: 0.72, accuracyPct: 79.0, mockDone: 4, mockTotal: 5, mockAvg: 72.1, startDaysAgo: 310, endDaysAgo: 80 },
  'gg-cs-os': { lectureRatio: 0.78, dppRatio: 0.67, testRatio: 0.75, pyqRatio: 0.65, accuracyPct: 73.6, mockDone: 3, mockTotal: 4, mockAvg: 66.4, startDaysAgo: 230, endDaysAgo: 2 },
  'gg-cs-algo': { lectureRatio: 0.7, dppRatio: 0.67, testRatio: 0.6, pyqRatio: 0.58, accuracyPct: 71.8, mockDone: 3, mockTotal: 5, mockAvg: 64.0, startDaysAgo: 205, endDaysAgo: 10 },
  'gg-cs-toc': { lectureRatio: 0.62, dppRatio: 0.6, testRatio: 0.5, pyqRatio: 0.5, accuracyPct: 68.5, mockDone: 2, mockTotal: 4, mockAvg: 61.5, startDaysAgo: 185, endDaysAgo: 18 },
  'gg-cs-coa': { lectureRatio: 0.55, dppRatio: 0.55, testRatio: 0.43, pyqRatio: 0.42, accuracyPct: 65.2, mockDone: 2, mockTotal: 5, mockAvg: 58.2, startDaysAgo: 150, endDaysAgo: 1 },
  'gg-cs-dbms': { lectureRatio: 0.48, dppRatio: 0.4, testRatio: 0.5, pyqRatio: 0.4, accuracyPct: 74.1, mockDone: 1, mockTotal: 4, mockAvg: 63.0, startDaysAgo: 120, endDaysAgo: 1 },
  'gg-cs-cd': { lectureRatio: 0.25, dppRatio: 0.25, testRatio: 0.0, pyqRatio: 0.18, accuracyPct: 61.0, mockDone: 0, mockTotal: 3, startDaysAgo: 70, endDaysAgo: 35 },
  'gg-cs-cn': { lectureRatio: 0.2, dppRatio: 0.2, testRatio: 0.15, pyqRatio: 0.15, accuracyPct: 62.8, mockDone: 1, mockTotal: 6, mockAvg: 54.5, startDaysAgo: 45, endDaysAgo: 1 },
};

/** Small deterministic pseudo-random helper so demo data is reproducible across reloads/tests. */
function hashUnit(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/** Convert local IST (+0530) date + minute-of-day into an ISO UTC timestamp. */
function istMinutesToUtcIso(ymd: string, minuteOfDay: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const offsetMin = 330; // +0530
  const ms = Date.UTC(y, (m || 1) - 1, d || 1, 0, minuteOfDay - offsetMin, 0);
  return new Date(ms).toISOString();
}

function istMinutesToIsoWithOffset(ymd: string, minuteOfDay: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(minuteOfDay)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${ymd}T${hh}:${mm}:00+0530`;
}

function distributeDate(startDaysAgo: number, endDaysAgo: number, index: number, total: number, today: string): string {
  if (total <= 1) return addDays(today, -endDaysAgo);
  const t = index / Math.max(1, total - 1);
  const daysAgo = Math.round(startDaysAgo + (endDaysAgo - startDaysAgo) * t);
  return addDays(today, -Math.max(0, daysAgo));
}

function buildFallbackSubjects(today: string, nowIso: string): Subject[] {
  return [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating System',
      accent: 'amber',
      order: 1,
      pyqTarget: 120,
      pyqSolved: 54,
      pyqAccuracyPct: 74,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 2, total: 5, averageScore: 68.5, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-os-1', subjectId: 'subj-os', date: addDays(today, -30), count: 24, correctCount: 19, source: 'gategrind', note: 'CPU Scheduling PYQs' },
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
          ],
        },
        {
          id: 'ch-os-2',
          subjectId: 'subj-os',
          title: 'Memory Management & Paging',
          order: 2,
          lectures: [
            { id: 'lec-os-3', title: 'Paging & TLB Access Time', order: 1, durationMinutes: 95, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-os-1', subjectId: 'subj-os', chapterTag: 'Scheduling', title: 'OS DPP 01 · Scheduling', questionCount: 15, solvedCount: 15, estimatedMinutes: 45, completed: true, completedAt: addDays(today, -6), source: 'pw' },
        { id: 'dpp-os-2', subjectId: 'subj-os', chapterTag: 'Paging', title: 'OS DPP 02 · Paging', questionCount: 15, estimatedMinutes: 45, completed: false, source: 'pw' },
      ],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'Databases',
      accent: 'olive',
      order: 2,
      pyqTarget: 110,
      pyqSolved: 38,
      pyqAccuracyPct: 72,
      source: 'pw',
      lastSyncedAt: nowIso,
      mockStats: { completed: 1, total: 4, averageScore: 62, lastUpdatedAt: nowIso },
      pyqLogs: [
        { id: 'pyq-dbms-1', subjectId: 'subj-dbms', date: addDays(today, -90), count: 20, correctCount: 15, source: 'gategrind', note: 'ER & Normalization' },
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
          ],
        },
        {
          id: 'ch-dbms-2',
          subjectId: 'subj-dbms',
          title: 'Transactions & Concurrency',
          order: 2,
          lectures: [
            { id: 'lec-dbms-2', title: 'Conflict Serializability', order: 1, durationMinutes: 85, completed: false, source: 'pw' },
          ],
        },
      ],
      dpps: [
        { id: 'dpp-dbms-1', subjectId: 'subj-dbms', chapterTag: 'Normalization', title: 'DBMS DPP 01 · BCNF Proofs', questionCount: 12, solvedCount: 12, estimatedMinutes: 40, completed: true, completedAt: addDays(today, -11), source: 'pw' },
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
      pyqAccuracyPct: 68,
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
          ],
        },
      ],
      dpps: [
        { id: 'dpp-algo-1', subjectId: 'subj-algo', chapterTag: 'Recurrences', title: 'ALGO DPP 01 · Time Complexity', questionCount: 14, estimatedMinutes: 45, completed: false, source: 'pw' },
      ],
    },
  ];
}

function hydrateTemplateSubjects(templateSubjects: Subject[], today: string, nowIso: string): Subject[] {
  const cloned = structuredClone(templateSubjects);
  for (let sIdx = 0; sIdx < cloned.length; sIdx += 1) {
    const subj = cloned[sIdx];
    subj.source = subj.source ?? 'pw';
    subj.lastSyncedAt = nowIso;
    const profile = PROGRESS_PROFILES[subj.id];
    if (!profile) continue;

    // Flatten lectures in order so partial progress stays strictly sequential
    const allLectures = subj.chapters.flatMap((ch) =>
      ch.lectures.map((lec) => ({ ch, lec })),
    );
    const completeLecCount = Math.round(allLectures.length * profile.lectureRatio);
    for (let i = 0; i < allLectures.length; i += 1) {
      const { lec } = allLectures[i];
      if (i < completeLecCount) {
        const variance = 0.92 + hashUnit(sIdx * 100 + i) * 0.22;
        lec.completed = true;
        lec.actualMinutes = Math.max(25, Math.round(lec.durationMinutes * variance));
        lec.completedAt = distributeDate(profile.startDaysAgo, profile.endDaysAgo, i, completeLecCount, today);
      } else {
        lec.completed = false;
        delete lec.completedAt;
        delete lec.actualMinutes;
      }
    }

    // Mark chapters whose lectures are all complete as autoAddedToRevision
    for (const ch of subj.chapters) {
      if (ch.lectures.length > 0 && ch.lectures.every((l) => l.completed)) {
        ch.autoAddedToRevision = true;
      }
    }

    // Complete DPPs proportionally
    const completeDppCount = Math.round(subj.dpps.length * profile.dppRatio);
    for (let i = 0; i < subj.dpps.length; i += 1) {
      const dpp = subj.dpps[i];
      if (i < completeDppCount) {
        const variance = 0.9 + hashUnit(sIdx * 200 + i) * 0.25;
        dpp.completed = true;
        dpp.solvedCount = dpp.questionCount ?? 15;
        dpp.actualMinutes = Math.max(20, Math.round((dpp.estimatedMinutes || 45) * variance));
        dpp.completedAt = distributeDate(profile.startDaysAgo - 4, profile.endDaysAgo, i, completeDppCount, today);
      }
    }

    // Complete planned tests proportionally
    const tests = subj.plannedTests ?? [];
    const completeTestCount = Math.round(tests.length * profile.testRatio);
    for (let i = 0; i < tests.length; i += 1) {
      const test = tests[i];
      if (i < completeTestCount) {
        test.completed = true;
        test.actualMinutes = test.estimatedMinutes ?? (test.kind === 'full_syllabus' ? 165 : 85);
        test.completedAt = distributeDate(profile.startDaysAgo - 10, profile.endDaysAgo, i, completeTestCount, today);
      }
    }

    // Populate PYQ totals & logs
    const solvedTotal = Math.round(subj.pyqTarget * profile.pyqRatio);
    subj.pyqSolved = solvedTotal;
    subj.pyqAccuracyPct = profile.accuracyPct;
    subj.mockStats = {
      completed: profile.mockDone,
      total: profile.mockTotal,
      averageScore: profile.mockAvg,
      lastUpdatedAt: nowIso,
    };

    const logs: PyqLog[] = [];
    const logCount = Math.max(2, Math.min(8, Math.ceil(solvedTotal / 28)));
    let remaining = solvedTotal;
    for (let i = 0; i < logCount && remaining > 0; i += 1) {
      const isLast = i === logCount - 1;
      const chunk = isLast ? remaining : Math.max(8, Math.round(remaining / (logCount - i)));
      remaining -= chunk;
      const acc = (profile.accuracyPct - 6 + hashUnit(sIdx * 300 + i) * 12) / 100;
      const correct = Math.max(0, Math.min(chunk, Math.round(chunk * acc)));
      const ch = subj.chapters[Math.min(i, Math.max(0, subj.chapters.length - 1))];
      logs.push({
        id: `demo-pyq-${subj.code.toLowerCase()}-${i + 1}`,
        subjectId: subj.id,
        chapterId: ch?.id,
        date: distributeDate(profile.startDaysAgo - 2, profile.endDaysAgo, i, logCount, today),
        count: chunk,
        correctCount: correct,
        minutesSpent: Math.round(chunk * (2.6 + hashUnit(sIdx * 50 + i) * 0.9)),
        source: 'gategrind',
        note: ch ? `${ch.title} PYQs` : `${subj.code} Mixed PYQs`,
      });
    }
    subj.pyqLogs = logs;
  }

  return cloned;
}

function buildRevisionsForDemo(subjects: Subject[], today: string): RevisionRow[] {
  const completedChapters: Array<{ subject: Subject; chapterId: string; chapterTitle: string }> = [];
  for (const subj of subjects) {
    for (const ch of subj.chapters) {
      if (ch.lectures.length > 0 && ch.lectures.every((l) => l.completed)) {
        completedChapters.push({ subject: subj, chapterId: ch.id, chapterTitle: ch.title });
      }
    }
  }
  if (completedChapters.length === 0) return [];

  const desiredCount = Math.min(12, completedChapters.length);
  const rows: RevisionRow[] = [];
  const step = Math.max(1, Math.floor(completedChapters.length / desiredCount));

  // Curated schedule mix: overdue step-back, due today, and healthy upcoming reviews
  const scheduleSpecs: Array<{
    stageIndex: number;
    daysAgo: number;
    confidence: ConfidenceLevel;
    stepBack?: boolean;
    extraHistoryDays?: number[];
  }> = [
    { stageIndex: 2, daysAgo: 17, confidence: 'low', stepBack: true, extraHistoryDays: [365, 180, 90, 30] },
    { stageIndex: 1, daysAgo: 8, confidence: 'medium', extraHistoryDays: [180, 60, 21] },
    { stageIndex: 1, daysAgo: 7, confidence: 'medium', extraHistoryDays: [90, 30] },
    { stageIndex: 2, daysAgo: 14, confidence: 'high', extraHistoryDays: [120, 44] },
    { stageIndex: 0, daysAgo: 2, confidence: 'high', extraHistoryDays: [14] },
    { stageIndex: 3, daysAgo: 18, confidence: 'high', extraHistoryDays: [210, 90, 48] },
    { stageIndex: 4, daysAgo: 25, confidence: 'high', extraHistoryDays: [240, 120, 65] },
    { stageIndex: 2, daysAgo: 9, confidence: 'medium', extraHistoryDays: [45, 22] },
    { stageIndex: 1, daysAgo: 4, confidence: 'medium', extraHistoryDays: [20] },
    { stageIndex: 3, daysAgo: 12, confidence: 'high', extraHistoryDays: [160, 72] },
    { stageIndex: 0, daysAgo: 1, confidence: 'medium', extraHistoryDays: [9] },
    { stageIndex: 2, daysAgo: 11, confidence: 'high', extraHistoryDays: [88, 30] },
  ];

  for (let i = 0; i < desiredCount; i += 1) {
    const pick = completedChapters[Math.min(completedChapters.length - 1, i * step)];
    const spec = scheduleSpecs[i % scheduleSpecs.length];
    const row = createRevisionRow({
      id: `rev-demo-${i + 1}`,
      subjectId: pick.subject.id,
      subjectName: pick.subject.name,
      chapterId: pick.chapterId,
      chapterTitle: pick.chapterTitle,
      date: addDays(today, -spec.daysAgo),
      stageIndex: spec.stageIndex,
      confidence: spec.confidence,
      autoAdded: true,
    });

    const historyDates = [...(spec.extraHistoryDays ?? []), spec.daysAgo].sort((a, b) => b - a);
    const history: RevisionHistoryEntry[] = historyDates.map((dAgo, idx) => {
      const conf: ConfidenceLevel =
        idx === historyDates.length - 1
          ? spec.confidence
          : idx === 0
            ? 'medium'
            : 'high';
      const prevStage = Math.max(0, spec.stageIndex - (historyDates.length - idx));
      const nextStage = Math.min(7, prevStage + 1);
      return {
        date: addDays(today, -dAgo),
        confidence: conf,
        prevStage,
        nextStage,
        prevIntervalDays: [3, 7, 14, 30, 60, 120, 180, 240][prevStage],
        nextIntervalDays: [3, 7, 14, 30, 60, 120, 180, 240][nextStage],
        actionMethod: conf === 'low' ? 'Low Step-Back Repair: Re-read weak subtopic notes -> solve 5-10 guided examples' : 'Active Recall + Timed PYQ Sprint',
      };
    });

    row.history = history;
    row.totalRevisions = history.length;
    row.completedDate = addDays(today, -(historyDates[0] + 5));
    row.fsrs = initFsrsStateFromLegacy(row.intervalDays, spec.confidence, history.length);
    if (spec.stepBack) {
      row.lastStepBack = true;
      row.fsrs.lapses = 2;
      row.actionMethod = 'Low Step-Back Repair: Re-read weak subtopic notes -> solve 5-10 guided examples -> re-test in short interval';
    }
    rows.push(row);
  }

  return rows;
}

function currentIstMinutes(tzOffset = '+0530'): number {
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(tzOffset);
  const sign = m && m[1] === '-' ? -1 : 1;
  const offsetMin = m ? sign * (Number(m[2]) * 60 + Number(m[3])) : 330;
  const now = new Date();
  const utcMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  return ((utcMin + offsetMin) % 1440 + 1440) % 1440;
}

function buildYearStudySessions(subjects: Subject[], today: string, nowIstMin: number): StudySession[] {
  const usable = subjects.filter((s) => s.chapters.length > 0);
  const pool = usable.length > 0 ? usable : subjects;
  if (pool.length === 0) return [];

  const kinds: BlockType[] = ['lecture', 'dpp', 'pyq', 'revision', 'test'];
  const sessions: StudySession[] = [];
  let seq = 1;

  for (let daysAgo = 364; daysAgo >= 0; daysAgo -= 1) {
    const date = addDays(today, -daysAgo);
    const r = hashUnit(daysAgo * 7 + 13);
    // Keep last 14 days active for a realistic streak; sprinkle natural rest days across the year.
    const isRestDay = daysAgo > 14 && daysAgo !== 30 && daysAgo !== 90 && daysAgo !== 180 && daysAgo !== 364 && r < 0.14;
    if (isRestDay) continue;

    // Gentle seasonal hour drift so the 52-week ridgeline looks organic & lived in
    const weekIdx = Math.floor((364 - daysAgo) / 7);
    const morningShift = Math.round(Math.sin(weekIdx / 7) * 45);
    const isWeekend = new Date(`${date}T12:00:00Z`).getUTCDay() % 6 === 0;
    const isToday = daysAgo === 0;

    const slotCount = isToday ? 2 : isWeekend ? 3 : r > 0.62 ? 3 : 2;
    const baseStarts = [
      Math.max(390, 420 + morningShift), // ~7:00 AM
      840 + Math.round((hashUnit(daysAgo + 91) - 0.5) * 90), // ~2:00 PM
      1155 + Math.round((hashUnit(daysAgo + 211) - 0.5) * 90), // ~7:15 PM
    ];

    for (let slot = 0; slot < slotCount; slot += 1) {
      const subj = pool[(daysAgo + slot * 3) % pool.length];
      const kind = kinds[(daysAgo + slot * 2) % kinds.length];
      let startMin = baseStarts[slot];
      const rawDuration = Math.round((isWeekend ? 75 : 55) + hashUnit(daysAgo * 19 + slot * 7) * 55);
      // Never place today's demo sessions in the future relative to NOW
      if (isToday) {
        if (slot >= 2) break;
        const maxEnd = Math.max(0, nowIstMin - 5);
        if (slot === 0) {
          startMin = Math.min(startMin, Math.max(0, maxEnd - 30));
          if (maxEnd <= startMin) break;
        } else if (startMin >= maxEnd) {
          break;
        }
      }
      const endMin = Math.min(
        isToday ? Math.max(0, nowIstMin - 5) : 1430,
        startMin + rawDuration,
      );
      if (endMin <= startMin) continue;

      const labelMap: Record<BlockType, string> = {
        lecture: `${subj.code} Video Lecture`,
        dpp: `${subj.code} DPP Practice`,
        pyq: `${subj.code} PYQ Sprint`,
        revision: `${subj.code} FSRS Recall`,
        test: `${subj.code} Topic Quiz`,
      };

      sessions.push({
        id: `demo-ss-${seq}`,
        source: 'stopwatch',
        subjectId: subj.id,
        subjectCode: subj.code,
        kind,
        title: labelMap[kind],
        startTime: istMinutesToUtcIso(date, startMin),
        endTime: istMinutesToUtcIso(date, endMin),
        durationMinutes: endMin - startMin,
        date,
      });
      seq += 1;
    }
  }

  return sessions;
}

function buildRecentTickTickSessions(subjects: Subject[], today: string, nowIso: string, nowIstMin: number): TickTickSession[] {
  const findByCode = (code: string) => subjects.find((s) => s.code === code) ?? subjects[0];
  const os = findByCode('OS');
  const dbms = findByCode('DBMS');
  const coa = findByCode('COA');
  const cn = findByCode('CN');
  const algo = findByCode('ALGO');

  const rows: Array<{
    id: string;
    daysAgo: number;
    startMin: number;
    endMin: number;
    title: string;
    tags: string[];
    subject?: Subject;
  }> = [
    { id: 'tt-demo-1', daysAgo: 0, startMin: 420, endMin: 515, title: 'OS Paging & TLB Notes', tags: ['OS'], subject: os },
    { id: 'tt-demo-2', daysAgo: 0, startMin: 525, endMin: 585, title: 'DBMS Indexing PYQ Sprint', tags: ['#DBMS'], subject: dbms },
    { id: 'tt-demo-3', daysAgo: 1, startMin: 900, endMin: 935, title: 'Unassigned Formula Flashcards', tags: [] },
    { id: 'tt-demo-4', daysAgo: 1, startMin: 450, endMin: 560, title: 'COA Pipeline Hazards', tags: ['COA'], subject: coa },
    { id: 'tt-demo-5', daysAgo: 1, startMin: 1140, endMin: 1215, title: 'CN Subnetting Practice', tags: ['CN'], subject: cn },
    { id: 'tt-demo-6', daysAgo: 2, startMin: 435, endMin: 550, title: 'ALGO Graph Algorithms', tags: ['ALGO'], subject: algo },
    { id: 'tt-demo-7', daysAgo: 3, startMin: 480, endMin: 575, title: 'OS Synchronization DPPs', tags: ['OS'], subject: os },
    { id: 'tt-demo-8', daysAgo: 4, startMin: 1110, endMin: 1190, title: 'DBMS Transactions Deep Dive', tags: ['DBMS'], subject: dbms },
  ];

  return rows
    .filter((r) => {
      if (r.daysAgo !== 0) return true;
      return r.startMin < nowIstMin - 5;
    })
    .map((r) => {
      const date = addDays(today, -r.daysAgo);
      const endMin = r.daysAgo === 0 ? Math.min(r.endMin, Math.max(r.startMin + 1, nowIstMin - 5)) : r.endMin;
      return {
        id: r.id,
        type: 1,
        title: r.title,
        taskId: `tt-task-${r.id}`,
        taskTitle: r.title,
        tags: r.tags,
        startTime: istMinutesToIsoWithOffset(date, r.startMin),
        endTime: istMinutesToIsoWithOffset(date, endMin),
        durationMinutes: endMin - r.startMin,
        date,
        subjectId: r.subject?.id,
        autoMatchedBy: r.subject ? 'subject_code' : undefined,
        manualAssignment: false,
        cachedAt: nowIso,
      };
    });
}

function buildRecentClosedPlans(subjects: Subject[], today: string): Record<string, DayPlan> {
  const activePool = subjects.filter((s) => s.chapters.length > 0);
  const plans: Record<string, DayPlan> = {};

  for (let daysAgo = 7; daysAgo >= 1; daysAgo -= 1) {
    const date = addDays(today, -daysAgo);
    const subjA = activePool[daysAgo % activePool.length];
    const subjB = activePool[(daysAgo + 2) % activePool.length];
    const subjC = activePool[(daysAgo + 4) % activePool.length];
    const hasRollover = daysAgo === 3;
    const isOverachieved = daysAgo === 1 || daysAgo === 4;

    const blocks: ScheduledBlock[] = [
      {
        id: `demo-closed-${daysAgo}-1`,
        type: 'lecture',
        subjectId: subjA.id,
        subjectCode: subjA.code,
        subjectName: subjA.name,
        title: `${subjA.code} Core Lecture`,
        plannedMinutes: 75,
        adjustedMinutes: 80,
        actualMinutes: 82,
        status: 'completed',
        locked: false,
        completedAt: istMinutesToUtcIso(date, 520),
        order: 1,
      },
      {
        id: `demo-closed-${daysAgo}-2`,
        type: 'dpp',
        subjectId: subjB.id,
        subjectCode: subjB.code,
        subjectName: subjB.name,
        title: `${subjB.code} DPP Practice`,
        plannedMinutes: 45,
        adjustedMinutes: 48,
        actualMinutes: hasRollover ? undefined : 50,
        status: hasRollover ? 'skipped' : 'completed',
        locked: false,
        completedAt: hasRollover ? undefined : istMinutesToUtcIso(date, 900),
        order: 2,
      },
      {
        id: `demo-closed-${daysAgo}-3`,
        type: 'pyq',
        subjectId: subjC.id,
        subjectCode: subjC.code,
        subjectName: subjC.name,
        title: `${subjC.code} PYQ Sprint`,
        plannedMinutes: 60,
        adjustedMinutes: 64,
        actualMinutes: isOverachieved ? 85 : 66,
        status: 'completed',
        locked: false,
        completedAt: istMinutesToUtcIso(date, 1210),
        order: 3,
      },
    ];

    const planned = blocks.reduce((acc, b) => acc + b.plannedMinutes, 0);
    const adjusted = blocks.reduce((acc, b) => acc + b.adjustedMinutes, 0);
    plans[date] = {
      date,
      frozen: true,
      closed: true,
      capacityMinutes: 240,
      plannedMinutes: planned,
      adjustedMinutes: adjusted,
      blocks,
      dailyPaceFactor: hasRollover ? 1.04 : 1.08,
      ewmaAfter: 1.06 + (7 - daysAgo) * 0.003,
      closedAt: istMinutesToUtcIso(date, 1340),
      note: isOverachieved ? 'Finished ahead of schedule and added an extra PYQ sprint.' : undefined,
    };
  }

  return plans;
}

function buildGateGrindSnapshot(subjects: Subject[], today: string, nowIso: string): GateGrindProgressSnapshot {
  const byCode = (code: string) => subjects.find((s) => s.code === code);
  const totalSolved = subjects.reduce((sum, s) => sum + s.pyqSolved, 0);
  const totalTarget = subjects.reduce((sum, s) => sum + s.pyqTarget, 0);
  const syllabusDone = subjects.reduce(
    (sum, s) => sum + s.chapters.reduce((cSum, ch) => cSum + ch.lectures.filter((l) => l.completed).length, 0),
    0,
  );
  const syllabusTotal = subjects.reduce(
    (sum, s) => sum + s.chapters.reduce((cSum, ch) => cSum + ch.lectures.length, 0),
    0,
  );

  const lists: GateGrindSavedList[] = [
    {
      id: 'gg-list-os-sync',
      name: 'OS Tricky Sync & Paging PYQs',
      itemCount: 28,
      updatedAt: addDays(today, -2),
      subjectId: byCode('OS')?.id,
      subjectName: byCode('OS')?.name ?? 'Operating System',
      showOnPass: 'all',
    },
    {
      id: 'gg-list-dbms-norm',
      name: 'DBMS Normalization Edge Cases',
      itemCount: 21,
      updatedAt: addDays(today, -4),
      subjectId: byCode('DBMS')?.id,
      subjectName: byCode('DBMS')?.name ?? 'Databases',
      showOnPass: '2plus',
    },
    {
      id: 'gg-list-algo-dp',
      name: 'ALGO Recurrences & DP Must-Do',
      itemCount: 34,
      updatedAt: addDays(today, -6),
      subjectId: byCode('ALGO')?.id,
      subjectName: byCode('ALGO')?.name ?? 'Algorithms',
      showOnPass: '3plus',
    },
    {
      id: 'gg-list-em-la',
      name: 'EM Linear Algebra High-Yield',
      itemCount: 30,
      updatedAt: addDays(today, -9),
      subjectId: byCode('EM')?.id,
      subjectName: byCode('EM')?.name ?? 'Engineering Mathematics',
      showOnPass: 'all',
    },
  ];

  const tests: GateGrindTestAttempt[] = [
    {
      title: 'Digital Logic Subject Test',
      kind: 'subject_test',
      attemptId: 'gg-att-dl-1',
      subjectId: byCode('DL')?.id,
      subjectName: byCode('DL')?.name ?? 'Digital Logic',
      score: 21.67,
      maxScore: 25,
      accuracyPercent: 86.7,
      status: 'completed',
      dateHint: addDays(today, -210),
    },
    {
      title: 'Engineering Maths Full Subject Test',
      kind: 'subject_test',
      attemptId: 'gg-att-em-1',
      subjectId: byCode('EM')?.id,
      subjectName: byCode('EM')?.name ?? 'Engineering Mathematics',
      score: 19.33,
      maxScore: 25,
      accuracyPercent: 77.3,
      status: 'completed',
      dateHint: addDays(today, -45),
    },
    {
      title: 'OS Processes & Memory Checkpoint',
      kind: 'checkpoint',
      attemptId: 'gg-att-os-1',
      subjectId: byCode('OS')?.id,
      subjectName: byCode('OS')?.name ?? 'Operating System',
      score: 17.67,
      maxScore: 25,
      accuracyPercent: 73.6,
      status: 'completed',
      dateHint: addDays(today, -5),
    },
    {
      title: 'DBMS SQL & Normalization Test',
      kind: 'subject_test',
      attemptId: 'gg-att-dbms-1',
      subjectId: byCode('DBMS')?.id,
      subjectName: byCode('DBMS')?.name ?? 'Databases',
      score: 18.0,
      maxScore: 25,
      accuracyPercent: 74.1,
      status: 'completed',
      dateHint: addDays(today, -12),
    },
    {
      title: 'GATE CS Demo Mock #01 (Mixed)',
      kind: 'regular_mock',
      attemptId: 'gg-att-mock-1',
      score: 64.33,
      maxScore: 100,
      accuracyPercent: 75.8,
      status: 'completed',
      dateHint: addDays(today, -7),
    },
  ];

  const aptitudeTopics: GateGrindAptitudeTopic[] = [
    { title: 'Quantitative Aptitude · Ratios & Percentages', weightage: 'High', completed: true, attempts: 24, accuracyPercent: 83.3 },
    { title: 'Data Interpretation & Charts', weightage: 'Medium', completed: true, attempts: 18, accuracyPercent: 77.8 },
    { title: 'Analytical & Spatial Aptitude', weightage: 'Medium', completed: false, attempts: 12, accuracyPercent: 66.7 },
    { title: 'Verbal Ability · Critical Reasoning', weightage: 'High', completed: false, attempts: 15, accuracyPercent: 73.3 },
  ];

  return {
    branch: 'CS',
    overallPyqSolved: totalSolved,
    overallPyqTotal: totalTarget,
    syllabusDone,
    syllabusTotal,
    streakDays: 14,
    bestStreakDays: 29,
    accuracyPercent: 74.6,
    totalAttempts: Math.round(totalSolved * 1.12),
    correctAttempts: Math.round(totalSolved * 0.746),
    apiVersion: 1,
    capturedAt: nowIso,
    routesScanned: ['progress', 'lists', 'tests', 'aptitude'],
    aptitude: {
      dailyCompleted: true,
      timedTestsTaken: 4,
      topics: aptitudeTopics,
    },
    lists,
    tests,
  };
}

/**
 * Deterministic, lived-in demo workspace so visitors can explore every GateTrack module immediately,
 * with full-year history for Heatmap, Study Clock, 52-week Ridgeline, Highlights, and PYQ Grind.
 */
export function buildDemoWorkspace(
  createEmptyDatabase: (tzOffset?: string) => AppDatabase,
  getTodayLocal: (tzOffset?: string) => string,
  saveDatabase: (db: AppDatabase) => void,
  templateSubjects?: Subject[],
): AppDatabase {
  const today = getTodayLocal('+0530');
  const nowIso = new Date().toISOString();
  const db = createEmptyDatabase('+0530');
  db.meta.isDemo = true;
  db.meta.prepStartDate = addDays(today, -365);
  db.meta.setupDismissed = true;
  db.meta.currentPaceFactor = 1.08;
  db.meta.lastPwSyncAt = nowIso;
  db.meta.lastGateGrindSyncAt = nowIso;
  db.meta.lastTickTickSyncAt = nowIso;
  db.meta.paceHistory = [
    {
      date: addDays(today, -6),
      plannedMinutes: 180,
      actualMinutes: 194,
      dailyFactor: 1.078,
      ewmaAfter: 1.032,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
    {
      date: addDays(today, -5),
      plannedMinutes: 180,
      actualMinutes: 190,
      dailyFactor: 1.056,
      ewmaAfter: 1.04,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
    {
      date: addDays(today, -4),
      plannedMinutes: 180,
      actualMinutes: 205,
      dailyFactor: 1.139,
      ewmaAfter: 1.075,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
    {
      date: addDays(today, -3),
      plannedMinutes: 180,
      actualMinutes: 148,
      dailyFactor: 1.04,
      ewmaAfter: 1.063,
      completedBlocks: 2,
      rolledOverBlocks: 1,
    },
    {
      date: addDays(today, -2),
      plannedMinutes: 210,
      actualMinutes: 225,
      dailyFactor: 1.071,
      ewmaAfter: 1.066,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
    {
      date: addDays(today, -1),
      plannedMinutes: 180,
      actualMinutes: 204,
      dailyFactor: 1.133,
      ewmaAfter: 1.08,
      completedBlocks: 3,
      rolledOverBlocks: 0,
    },
  ];

  const subjects =
    templateSubjects && templateSubjects.length > 0
      ? hydrateTemplateSubjects(templateSubjects, today, nowIso)
      : buildFallbackSubjects(today, nowIso);

  const nowIstMin = currentIstMinutes('+0530');
  db.subjects = subjects;
  db.revisions = buildRevisionsForDemo(subjects, today);
  db.studySessions = buildYearStudySessions(subjects, today, nowIstMin);
  db.timetable = buildRecentClosedPlans(subjects, today);
  db.gateGrindSnapshot = buildGateGrindSnapshot(subjects, today, nowIso);

  db.ticktickCache = {
    lastSyncedAt: nowIso,
    taskTitles: {
      'tt-task-tt-demo-1': 'OS Paging & TLB Notes',
      'tt-task-tt-demo-2': 'DBMS Indexing PYQ Sprint',
      'tt-task-tt-demo-4': 'COA Pipeline Hazards',
    },
    sessions: buildRecentTickTickSessions(subjects, today, nowIso, nowIstMin),
  };

  const preferredActive = ['gg-cs-os', 'gg-cs-dbms', 'gg-cs-coa', 'gg-cs-cn'];
  const activeIds = subjects
    .filter((s) => preferredActive.includes(s.id))
    .map((s) => s.id);
  db.settings.activeSubjectIds =
    activeIds.length > 0 ? activeIds : subjects.slice(0, 3).map((s) => s.id);

  ensureTimetableInitialized(db, today, 14);
  saveDatabase(db);
  return db;
}
