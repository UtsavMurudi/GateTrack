import type {
  AppDatabase,
  AppSettings,
  PyqSettings,
} from '../types.js';
import { DEFAULT_MASTERY_WEIGHTS } from './mastery.js';
import { addDays, isoDay, normalizeOffset, toLocalDateString } from './dateUtils.js';
import { createDefaultPyqSettingsValue } from './pyqShared.js';

export function createDefaultPyqSettings(): PyqSettings {
  return createDefaultPyqSettingsValue();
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
    examBranch: 'CSE',
    pyqSettings: createDefaultPyqSettings(),
    studyDayStartMinute: 360,
    studyDayEndMinute: 1440,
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
    studySessions: [],
    pyqAttempts: {},
    pyqAnswerOverrides: {},
    pyqDifficultyOverrides: {},
    pyqBookmarks: [],
    pyqLists: [],
    pyqTopicMappings: {},
    pyqTests: [],
    pyqSeriesCollections: [],
    pyqDailyChallenges: {},
  };
}

export function buildEffortSummary(
  db: AppDatabase,
  today: string,
): {
  dailyTotalMinutes: number;
  weeklyTotalMinutes: number;
  stopwatchMinutes: number;
  unassignedMinutes: number;
  unassignedCount: number;
  sessionCount: number;
} {
  const tzOffset = normalizeOffset(db.settings.timezoneOffset);
  const rangeStart = addDays(today, -6);
  let dailyTotalMinutes = 0;
  let weeklyTotalMinutes = 0;
  let unassignedMinutes = 0;
  let unassignedCount = 0;
  let sessionCount = 0;

  for (const s of db.studySessions ?? []) {
    const d = isoDay(s.date || s.startTime, tzOffset);
    if (!d || d < rangeStart || d > today) continue;
    const mins = Math.max(0, Math.round(s.durationMinutes || 0));
    weeklyTotalMinutes += mins;
    if (d === today) {
      dailyTotalMinutes += mins;
      sessionCount += 1;
      if (!s.subjectId) {
        unassignedMinutes += mins;
        unassignedCount += 1;
      }
    }
  }

  return {
    dailyTotalMinutes,
    weeklyTotalMinutes,
    stopwatchMinutes: dailyTotalMinutes,
    unassignedMinutes,
    unassignedCount,
    sessionCount,
  };
}
