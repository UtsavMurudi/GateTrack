import type { AppDatabase, AppSettings, Subject, TickTickFocusResponse } from '@shared/types';
import { DEFAULT_MASTERY_WEIGHTS } from '@shared/services/mastery';
import { addDays, normalizeOffset, toLocalDateString } from '@shared/services/dateUtils';
import { buildDemoWorkspace } from '@shared/fixtures/demoWorkspace';
import subjectsTemplateJson from '@shared/fixtures/subjectsTemplate.json';
import { readStringPref, writeStringPref } from '@/utils/theme';

export const DEMO_STORAGE_KEY = 'gcc-demo-db:v1';

const templateSubjects = (subjectsTemplateJson as unknown as { subjects: Subject[] }).subjects;

let memoryDb: AppDatabase | null = null;

export function getDemoTemplateSubjects(): Subject[] {
  return structuredClone(templateSubjects);
}

export function getDemoTodayLocal(tzOffset = '+0530'): string {
  return toLocalDateString(new Date().toISOString(), tzOffset);
}

export function createDemoDefaultSettings(): AppSettings {
  return {
    examDate: '2028-02-05',
    timezoneOffset: '+0530',
    weekdayCapacityMinutes: 240,
    weekendCapacityMinutes: 360,
    dppDefaultMinutes: 45,
    pyqBlockMinutes: 60,
    revisionBlockMinutes: 40,
    masteryWeights: { ...DEFAULT_MASTERY_WEIGHTS },
    paceEwmaAlpha: 0.35,
    themeMode: 'auto',
    dailyEffortTargetMinutes: 240,
    weeklyEffortTargetMinutes: 1680,
    autoApplyGateGrindApi: false,
    activeSubjectIds: [],
    subjectTargetDates: {},
    srDesiredRetention: 0.9,
    timetableGoal: {
      mode: 'hours_per_day',
      includeDpps: true,
      includePyqs: false,
      includeRevisions: true,
      includeTests: false,
    },
  };
}

export function createDemoEmptyDatabase(tzOffset = '+0530'): AppDatabase {
  const today = getDemoTodayLocal(tzOffset);
  return {
    meta: {
      schemaVersion: 1,
      isDemo: true,
      prepStartDate: today,
      lastDateOpened: today,
      currentPaceFactor: 1.0,
      paceHistory: [],
      setupDismissed: true,
    },
    settings: createDemoDefaultSettings(),
    subjects: [],
    revisions: [],
    timetable: {},
    ticktickCache: {
      sessions: [],
      taskTitles: {},
    },
    studySessions: [],
  };
}

export function saveDemoDatabase(db: AppDatabase): void {
  memoryDb = db;
  writeStringPref(DEMO_STORAGE_KEY, JSON.stringify(db));
}

export function getDemoDatabase(): AppDatabase {
  if (memoryDb) return memoryDb;
  try {
    const raw = readStringPref(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppDatabase;
      if (
        parsed &&
        Array.isArray(parsed.subjects) &&
        Array.isArray(parsed.revisions) &&
        parsed.timetable &&
        typeof parsed.timetable === 'object' &&
        parsed.ticktickCache &&
        Array.isArray(parsed.ticktickCache.sessions) &&
        parsed.settings &&
        parsed.meta &&
        Array.isArray(parsed.meta.paceHistory)
      ) {
        memoryDb = parsed;
        return memoryDb;
      }
    }
  } catch {
    // Corrupt entry — fall through to fresh demo workspace
  }
  return resetDemoDatabase();
}

export function mutateDemoDatabase<T>(fn: (db: AppDatabase) => T): T {
  const db = getDemoDatabase();
  const result = fn(db);
  saveDemoDatabase(db);
  return result;
}

export function resetDemoDatabase(): AppDatabase {
  return buildDemoWorkspace(
    createDemoEmptyDatabase,
    getDemoTodayLocal,
    saveDemoDatabase,
    templateSubjects,
  );
}

export function wipeDemoDatabase(): AppDatabase {
  const tz = memoryDb?.settings.timezoneOffset ?? '+0530';
  const fresh = createDemoEmptyDatabase(tz);
  fresh.meta.isDemo = false;
  saveDemoDatabase(fresh);
  return fresh;
}

export function buildDemoTickTickFocusResponse(
  db: AppDatabase,
  date: string,
  source: TickTickFocusResponse['source'] = 'cache',
  warning?: string,
): TickTickFocusResponse {
  const rangeStart = addDays(date, -6);
  const rangeEnd = date;
  const weeklyFiltered = db.ticktickCache.sessions.filter(
    (s) => s.date >= rangeStart && s.date <= rangeEnd && s.type === 1,
  );
  const dailyFiltered = weeklyFiltered.filter((s) => s.date === date);

  let dailyTotalMinutes = 0;
  let stopwatchMinutes = 0;
  let unassignedMinutes = 0;
  let unassignedCount = 0;
  const subjectTotals = new Map<string, { minutes: number; stopwatchMinutes: number }>();

  for (const s of dailyFiltered) {
    dailyTotalMinutes += s.durationMinutes;
    stopwatchMinutes += s.durationMinutes;
    if (!s.subjectId) {
      unassignedMinutes += s.durationMinutes;
      unassignedCount += 1;
    } else {
      const cur = subjectTotals.get(s.subjectId) ?? { minutes: 0, stopwatchMinutes: 0 };
      cur.minutes += s.durationMinutes;
      cur.stopwatchMinutes += s.durationMinutes;
      subjectTotals.set(s.subjectId, cur);
    }
  }

  const weeklyTotalMinutes = weeklyFiltered.reduce((sum, s) => sum + s.durationMinutes, 0);
  const bySubject = [...subjectTotals.entries()].map(([subjectId, t]) => {
    const subj = db.subjects.find((s) => s.id === subjectId);
    return {
      subjectId,
      subjectCode: subj?.code ?? 'SUB',
      subjectName: subj?.name ?? 'Unknown Subject',
      minutes: t.minutes,
      stopwatchMinutes: t.stopwatchMinutes,
    };
  });

  return {
    date,
    rangeStart,
    rangeEnd,
    timezoneOffset: normalizeOffset(db.settings.timezoneOffset),
    source,
    warning,
    dailyTotalMinutes,
    weeklyTotalMinutes,
    stopwatchMinutes,
    unassignedMinutes,
    unassignedCount,
    bySubject,
    sessions: dailyFiltered,
    allCachedSessions: db.ticktickCache.sessions
      .filter((s) => s.type === 1 && s.date >= rangeStart && s.date <= rangeEnd)
      .sort((a, b) => b.startTime.localeCompare(a.startTime)),
  };
}
