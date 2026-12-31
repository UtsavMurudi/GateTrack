import type {
  AppDatabase,
  AppSettings,
  PyqSettings,
  TickTickFocusResponse,
} from '../types.js';
import { DEFAULT_MASTERY_WEIGHTS } from './mastery.js';
import { addDays, normalizeOffset, toLocalDateString } from './dateUtils.js';

export function createDefaultPyqSettings(): PyqSettings {
  return {
    includeSolutionsPdfs: false,
    showQuarantinedGa: false,
    dailyChallengeEnabled: true,
    dailyChallengeAutoPin: false,
    dailyChallengeMinutes: 30,
    dailyChallengeUntimed: false,
    includePartialPapers: false,
    customPresets: [],
  };
}

export function createDefaultSettings(): AppSettings {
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
    ticktickTaskSync: {
      enabled: false,
      autoSync: true,
      horizonDays: 7,
      includeSkipped: false,
    },
    examBranch: 'CSE',
    pyqSettings: createDefaultPyqSettings(),
  };
}

export function createEmptyDatabase(
  tzOffset = '+0530',
  opts?: { isDemo?: boolean; setupDismissed?: boolean },
): AppDatabase {
  const normalizedOffset = normalizeOffset(tzOffset);
  const today = toLocalDateString(new Date().toISOString(), normalizedOffset);
  return {
    meta: {
      schemaVersion: 1,
      isDemo: Boolean(opts?.isDemo),
      prepStartDate: today,
      lastDateOpened: today,
      currentPaceFactor: 1.0,
      paceHistory: [],
      setupDismissed: Boolean(opts?.setupDismissed),
    },
    settings: {
      ...createDefaultSettings(),
      timezoneOffset: normalizedOffset,
    },
    subjects: [],
    revisions: [],
    timetable: {},
    ticktickCache: {
      sessions: [],
      taskTitles: {},
      taskLinks: {},
    },
    studySessions: [],
    pyqAttempts: {},
    pyqAnswerOverrides: {},
    pyqDifficultyOverrides: {},
    pyqBookmarks: [],
    pyqTopicMappings: {},
    pyqTests: [],
    pyqSeriesCollections: [],
    pyqDailyChallenges: {},
  };
}

export function buildTickTickFocusResponse(
  db: AppDatabase,
  date: string,
  source: TickTickFocusResponse['source'],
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

  const subjectTotals = new Map<
    string,
    { minutes: number; stopwatchMinutes: number }
  >();

  for (const s of dailyFiltered) {
    dailyTotalMinutes += s.durationMinutes;
    stopwatchMinutes += s.durationMinutes;

    if (!s.subjectId) {
      unassignedMinutes += s.durationMinutes;
      unassignedCount += 1;
    } else {
      const cur = subjectTotals.get(s.subjectId) ?? {
        minutes: 0,
        stopwatchMinutes: 0,
      };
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
