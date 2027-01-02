import fs from 'node:fs';
import path from 'node:path';
import type {
  AppDatabase,
  AppSettings,
  BackupInfo,
  BackupVerificationResult,
  DiagnosticsReport,
  GateBranchCode,
  PyqSettings,
  Subject,
} from './types.js';
import {
  createDefaultPyqSettings,
  createDefaultSettings,
  createEmptyDatabase,
} from './services/dbDefaults.js';
export { createDefaultPyqSettings, createDefaultSettings, createEmptyDatabase };
import { clampDesiredRetention, initFsrsStateFromLegacy } from './services/fsrs.js';
import {
  isValidTimezoneOffset,
  isoWeekKeyFromYmd,
  normalizeOffset,
  toLocalDateString,
} from './services/dateUtils.js';
import { writeFileDurable } from './services/fsUtils.js';
import { buildDemoWorkspace } from './fixtures/demoWorkspace.js';
import { loadSubjectsTemplate } from './services/subjectSeed.js';
import {
  DEFAULT_STUDY_DAY_END_MINUTE,
  DEFAULT_STUDY_DAY_START_MINUTE,
  isValidIsoDate,
  parseFiniteFloat,
  parseFiniteInt,
} from './services/validation.js';
import { isValidBranchCode } from './services/branchSyllabus.js';
import {
  MAX_DAILY_CHALLENGE_MINUTES,
  MIN_DAILY_CHALLENGE_MINUTES,
} from './services/pyqShared.js';

export const DATA_DIR = process.env.GCC_DATA_DIR
  ? path.resolve(process.env.GCC_DATA_DIR)
  : path.join(process.cwd(), 'server', 'data');
export const DB_PATH = path.join(DATA_DIR, 'db.json');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

/** Read up to the last `maxLines` non-empty lines from the trailing `maxBytes` of a log file. */
export function readLogTail(filePath: string, maxLines = 50, maxBytes = 16 * 1024): string[] {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0) return [];
    const readSize = Math.min(stat.size, maxBytes);
    const start = stat.size - readSize;
    const buffer = Buffer.alloc(readSize);
    fd = fs.openSync(filePath, 'r');
    fs.readSync(fd, buffer, 0, readSize, start);
    const raw = buffer.toString('utf8');
    // Drop the potentially truncated leading line when we started mid-file.
    const trimmed = start > 0 ? raw.slice(raw.indexOf('\n') + 1) : raw;
    const lines = trimmed.split(/\r?\n/).filter((line) => line.length > 0);
    return lines.slice(-maxLines);
  } catch {
    return [];
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}
const GFS_RECENT_KEEP = 5;
const GFS_DAILY_KEEP = 7;
const GFS_WEEKLY_KEEP = 4;
const GFS_MONTHLY_KEEP = 12;

/**
 * Pure Grandfather-Father-Son (7d / 4w / 12m) backup retention selector.
 * Always keeps the newest `GFS_RECENT_KEEP` files so rapid pre-wipe/pre-demo snapshots remain safe.
 */
export function selectGfsBackupsToKeep(
  files: Array<{ name: string; mtime: number }>,
  tzOffset = '+0530',
): { keep: Set<string>; tiers: Map<string, 'recent' | 'daily' | 'weekly' | 'monthly'> } {
  const sorted = [...files].sort((a, b) => b.mtime - a.mtime);
  const keep = new Set<string>();
  const tiers = new Map<string, 'recent' | 'daily' | 'weekly' | 'monthly'>();
  const seenDays = new Set<string>();
  const seenWeeks = new Set<string>();
  const seenMonths = new Set<string>();

  for (let i = 0; i < sorted.length; i += 1) {
    const f = sorted[i];
    const d = new Date(f.mtime);
    const dayKey = toLocalDateString(d.toISOString(), tzOffset);
    const weekKey = isoWeekKeyFromYmd(dayKey);
    const monthKey = dayKey.slice(0, 7);

    if (i < GFS_RECENT_KEEP) {
      keep.add(f.name);
      tiers.set(f.name, 'recent');
    }
    if (!seenDays.has(dayKey) && seenDays.size < GFS_DAILY_KEEP) {
      seenDays.add(dayKey);
      keep.add(f.name);
      if (!tiers.has(f.name)) tiers.set(f.name, 'daily');
    }
    if (!seenWeeks.has(weekKey) && seenWeeks.size < GFS_WEEKLY_KEEP) {
      seenWeeks.add(weekKey);
      keep.add(f.name);
      if (!tiers.has(f.name)) tiers.set(f.name, 'weekly');
    }
    if (!seenMonths.has(monthKey) && seenMonths.size < GFS_MONTHLY_KEEP) {
      seenMonths.add(monthKey);
      keep.add(f.name);
      if (!tiers.has(f.name)) tiers.set(f.name, 'monthly');
    }
  }
  return { keep, tiers };
}

export function getTodayLocal(tzOffset = '+0530'): string {
  return toLocalDateString(new Date().toISOString(), tzOffset);
}

function ensureDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
}

function assertValidSubjectArray(subjects: unknown): Subject[] {
  if (!Array.isArray(subjects)) {
    throw new Error('Invalid backup schema: "subjects" must be an array.');
  }
  for (let i = 0; i < subjects.length; i += 1) {
    const s = subjects[i] as Record<string, unknown> | null;
    if (!s || typeof s !== 'object' || typeof s.id !== 'string' || typeof s.name !== 'string') {
      throw new Error(`Invalid backup schema: subjects[${i}] must have string id and name.`);
    }
    if (!Array.isArray(s.chapters) || !Array.isArray(s.dpps)) {
      throw new Error(`Invalid backup schema: subjects[${i}] must contain chapters and dpps arrays.`);
    }
    if (s.pyqLogs !== undefined) {
      if (!Array.isArray(s.pyqLogs)) {
        throw new Error(`Invalid backup schema: subjects[${i}].pyqLogs must be an array.`);
      }
      for (let j = 0; j < s.pyqLogs.length; j += 1) {
        const log = s.pyqLogs[j] as unknown;
        if (!log || typeof log !== 'object' || Array.isArray(log)) {
          throw new Error(`Invalid backup schema: subjects[${i}].pyqLogs[${j}] must be an object.`);
        }
      }
    }
    for (let j = 0; j < s.chapters.length; j += 1) {
      const ch = s.chapters[j] as Record<string, unknown> | null;
      if (!ch || typeof ch !== 'object' || typeof ch.id !== 'string' || !Array.isArray(ch.lectures)) {
        throw new Error(`Invalid backup schema: subjects[${i}].chapters[${j}] must have string id and lectures array.`);
      }
      for (let k = 0; k < ch.lectures.length; k += 1) {
        const lec = ch.lectures[k] as Record<string, unknown> | null;
        if (!lec || typeof lec !== 'object' || typeof lec.id !== 'string') {
          throw new Error(`Invalid backup schema: subjects[${i}].chapters[${j}].lectures[${k}] must be an object with string id.`);
        }
      }
    }
  }
  return subjects as Subject[];
}

function normalizeLoadedDb(raw: Partial<AppDatabase>, strict = false): AppDatabase {
  const isPlain = Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw);
  if (strict && !isPlain) {
    throw new Error('Invalid backup JSON: expected a top-level object.');
  }
  const safeRaw: Partial<AppDatabase> = isPlain ? raw : {};
  const base = createEmptyDatabase(safeRaw.settings?.timezoneOffset);
  if (strict) {
    if (safeRaw.subjects !== undefined) {
      assertValidSubjectArray(safeRaw.subjects);
    } else {
      throw new Error('Invalid backup schema: missing "subjects" array.');
    }
    if (safeRaw.revisions !== undefined) {
      if (!Array.isArray(safeRaw.revisions)) {
        throw new Error('Invalid backup schema: "revisions" must be an array.');
      }
      for (let i = 0; i < safeRaw.revisions.length; i += 1) {
        const rev = safeRaw.revisions[i] as unknown as Record<string, unknown> | null;
        if (
          !rev ||
          typeof rev !== 'object' ||
          Array.isArray(rev) ||
          typeof rev.id !== 'string' ||
          !rev.id.trim() ||
          typeof rev.chapterTitle !== 'string' ||
          !rev.chapterTitle.trim() ||
          !isValidIsoDate(rev.lastRevisedDate)
        ) {
          throw new Error(
            `Invalid backup schema: revisions[${i}] must have string id, chapterTitle, and valid YYYY-MM-DD lastRevisedDate.`,
          );
        }
      }
    }
    if (safeRaw.studySessions !== undefined) {
      if (!Array.isArray(safeRaw.studySessions)) {
        throw new Error('Invalid backup schema: "studySessions" must be an array.');
      }
      for (let i = 0; i < safeRaw.studySessions.length; i += 1) {
        const sess = safeRaw.studySessions[i] as unknown as Record<string, unknown> | null;
        if (
          !sess ||
          typeof sess !== 'object' ||
          Array.isArray(sess) ||
          typeof sess.id !== 'string' ||
          !sess.id.trim() ||
          typeof sess.startTime !== 'string' ||
          typeof sess.endTime !== 'string' ||
          !Number.isFinite(Date.parse(sess.startTime)) ||
          !Number.isFinite(Date.parse(sess.endTime))
        ) {
          throw new Error(
            `Invalid backup schema: studySessions[${i}] must have string id and valid startTime/endTime timestamps.`,
          );
        }
      }
    }
  }
  const rawSettings =
    safeRaw.settings && typeof safeRaw.settings === 'object' && !Array.isArray(safeRaw.settings)
      ? (safeRaw.settings as unknown as Record<string, unknown>)
      : {};
  const restSettings = { ...rawSettings };
  delete restSettings.showScrews;
  delete restSettings.ticktickTaskSync;
  delete restSettings.ticktickPomodoroEnabled;
  delete restSettings.ticktickStopwatchEnabled;
  delete restSettings.parallelSubjectsCap;
  delete restSettings.examDate;
  delete restSettings.timezoneOffset;
  delete restSettings.themeMode;
  delete restSettings.masteryWeights;

  const sanitizeSettingInt = (
    key: keyof AppSettings,
    min: number,
    max: number,
    fallback: number,
  ): number => {
    const rawVal = rawSettings[key];
    delete restSettings[key];
    if (rawVal === undefined) return fallback;
    const parsed = parseFiniteInt(rawVal, min, max, false);
    if (parsed === null) {
      if (strict) {
        throw new Error(`Invalid backup schema: settings.${key} must be an integer between ${min} and ${max}.`);
      }
      return fallback;
    }
    return parsed;
  };
  const sanitizeSettingFloat = (
    key: keyof AppSettings,
    min: number,
    max: number,
    fallback: number,
  ): number => {
    const rawVal = rawSettings[key];
    delete restSettings[key];
    if (rawVal === undefined) return fallback;
    const parsed = parseFiniteFloat(rawVal, min, max, false);
    if (parsed === null) {
      if (strict) {
        throw new Error(`Invalid backup schema: settings.${key} must be a finite number between ${min} and ${max}.`);
      }
      return fallback;
    }
    return parsed;
  };

  let examDate = base.settings.examDate;
  if (rawSettings.examDate !== undefined) {
    if (isValidIsoDate(rawSettings.examDate)) {
      examDate = rawSettings.examDate;
    } else if (strict) {
      throw new Error('Invalid backup schema: settings.examDate must be a valid YYYY-MM-DD date.');
    }
  }
  let timezoneOffset = base.settings.timezoneOffset;
  if (rawSettings.timezoneOffset !== undefined) {
    if (isValidTimezoneOffset(rawSettings.timezoneOffset)) {
      timezoneOffset = normalizeOffset(rawSettings.timezoneOffset);
    } else if (strict) {
      throw new Error(
        'Invalid backup schema: settings.timezoneOffset must be a valid UTC offset between -12:00 and +14:00.',
      );
    }
  }
  const themeMode: AppSettings['themeMode'] =
    rawSettings.themeMode === 'auto' ||
    rawSettings.themeMode === 'light' ||
    rawSettings.themeMode === 'dark'
      ? rawSettings.themeMode
      : base.settings.themeMode;

  const weekdayCapacityMinutes = sanitizeSettingInt(
    'weekdayCapacityMinutes',
    60,
    720,
    base.settings.weekdayCapacityMinutes,
  );
  const weekendCapacityMinutes = sanitizeSettingInt(
    'weekendCapacityMinutes',
    60,
    840,
    base.settings.weekendCapacityMinutes,
  );
  const dppDefaultMinutes = sanitizeSettingInt(
    'dppDefaultMinutes',
    15,
    180,
    base.settings.dppDefaultMinutes,
  );
  const pyqBlockMinutes = sanitizeSettingInt(
    'pyqBlockMinutes',
    20,
    180,
    base.settings.pyqBlockMinutes,
  );
  const revisionBlockMinutes = sanitizeSettingInt(
    'revisionBlockMinutes',
    15,
    120,
    base.settings.revisionBlockMinutes,
  );
  const dailyEffortTargetMinutes = sanitizeSettingInt(
    'dailyEffortTargetMinutes',
    30,
    720,
    base.settings.dailyEffortTargetMinutes,
  );
  const weeklyEffortTargetMinutes = sanitizeSettingInt(
    'weeklyEffortTargetMinutes',
    60,
    5040,
    base.settings.weeklyEffortTargetMinutes,
  );
  const studyDayStartMinute = sanitizeSettingInt(
    'studyDayStartMinute',
    0,
    1439,
    base.settings.studyDayStartMinute ?? DEFAULT_STUDY_DAY_START_MINUTE,
  );
  const rawStudyDayEnd = sanitizeSettingInt(
    'studyDayEndMinute',
    0,
    1440,
    base.settings.studyDayEndMinute ?? DEFAULT_STUDY_DAY_END_MINUTE,
  );
  const studyDayEndMinute = rawStudyDayEnd === 0 ? 1440 : rawStudyDayEnd;
  const paceEwmaAlpha = sanitizeSettingFloat(
    'paceEwmaAlpha',
    0.05,
    0.95,
    base.settings.paceEwmaAlpha,
  );

  let masteryWeights = { ...base.settings.masteryWeights };
  if (rawSettings.masteryWeights !== undefined) {
    const rw = rawSettings.masteryWeights;
    if (!rw || typeof rw !== 'object' || Array.isArray(rw)) {
      if (strict) {
        throw new Error('Invalid backup schema: settings.masteryWeights must be an object.');
      }
    } else {
      const rwObj = rw as Record<string, unknown>;
      const lectures =
        rwObj.lectures === undefined
          ? base.settings.masteryWeights.lectures
          : parseFiniteFloat(rwObj.lectures, 0, 1000, false);
      const dpps =
        rwObj.dpps === undefined
          ? base.settings.masteryWeights.dpps
          : parseFiniteFloat(rwObj.dpps, 0, 1000, false);
      const pyqs =
        rwObj.pyqs === undefined
          ? base.settings.masteryWeights.pyqs
          : parseFiniteFloat(rwObj.pyqs, 0, 1000, false);
      if (lectures === null || dpps === null || pyqs === null) {
        if (strict) {
          throw new Error('Invalid backup schema: settings.masteryWeights values must be between 0 and 1000.');
        }
      } else {
        masteryWeights = { lectures, dpps, pyqs };
      }
    }
  }
  const rawSubjects: Subject[] = Array.isArray(raw.subjects)
    ? raw.subjects.map((s) => ({
        ...s,
        source:
          (s.source as string | undefined) === 'gategrind' ? 'import' : s.source,
        chapters: Array.isArray(s.chapters) ? s.chapters : [],
        dpps: Array.isArray(s.dpps) ? s.dpps : [],
        pyqLogs: Array.isArray(s.pyqLogs)
          ? s.pyqLogs
              .filter(
                (l): l is NonNullable<Subject['pyqLogs'][number]> =>
                  Boolean(l && typeof l === 'object' && !Array.isArray(l)),
              )
              .map((l) =>
                (l.source as string) === 'gategrind'
                  ? { ...l, source: 'import' as const }
                  : l,
              )
          : [],
        pyqTarget: typeof s.pyqTarget === 'number' && Number.isFinite(s.pyqTarget) ? s.pyqTarget : 0,
        pyqSolved: typeof s.pyqSolved === 'number' && Number.isFinite(s.pyqSolved) ? s.pyqSolved : 0,
        order: typeof s.order === 'number' && Number.isFinite(s.order) ? s.order : 0,
      }))
    : [];
  const validSubjectIds = new Set(rawSubjects.map((s) => s.id));
  const rawActiveIds = Array.isArray(raw.settings?.activeSubjectIds)
    ? raw.settings!.activeSubjectIds
    : [];
  const activeSubjectIds = [...new Set(rawActiveIds.filter((id) => validSubjectIds.has(id)))];
  const rawTargetDates =
    raw.settings?.subjectTargetDates && typeof raw.settings.subjectTargetDates === 'object'
      ? raw.settings.subjectTargetDates
      : {};
  const subjectTargetDates: Record<string, string> = {};
  for (const [subjId, dateVal] of Object.entries(rawTargetDates)) {
    if (validSubjectIds.has(subjId) && isValidIsoDate(dateVal)) {
      subjectTargetDates[subjId] = dateVal;
    }
  }
  const rawGoal = raw.settings?.timetableGoal;
  const goalMode: 'hours_per_day' | 'active_in_days' | 'syllabus_in_days' =
    rawGoal?.mode === 'active_in_days' || rawGoal?.mode === 'syllabus_in_days'
      ? rawGoal.mode
      : 'hours_per_day';
  const timetableGoal = {
    mode: goalMode,
    targetDate: isValidIsoDate(rawGoal?.targetDate) ? rawGoal.targetDate : undefined,
    includeDpps: rawGoal?.includeDpps !== false,
    includePyqs: Boolean(rawGoal?.includePyqs),
    includeRevisions: rawGoal?.includeRevisions !== false,
    includeTests: Boolean(rawGoal?.includeTests),
  };

  const rawExamBranch = rawSettings.examBranch;
  delete restSettings.examBranch;
  const examBranch: GateBranchCode = isValidBranchCode(rawExamBranch)
    ? rawExamBranch
    : 'CSE';

  const rawSecondaryBranch = rawSettings.secondaryBranch;
  delete restSettings.secondaryBranch;
  const secondaryBranch: GateBranchCode | undefined =
    isValidBranchCode(rawSecondaryBranch) && rawSecondaryBranch !== examBranch
      ? rawSecondaryBranch
      : undefined;

  const rawPyqSettings =
    rawSettings.pyqSettings && typeof rawSettings.pyqSettings === 'object' && !Array.isArray(rawSettings.pyqSettings)
      ? (rawSettings.pyqSettings as Record<string, unknown>)
      : {};
  delete restSettings.pyqSettings;
  const defaultPyq = createDefaultPyqSettings();
  const dailyChallengeMinutes =
    rawPyqSettings.dailyChallengeMinutes !== undefined
      ? (parseFiniteInt(
          rawPyqSettings.dailyChallengeMinutes,
          MIN_DAILY_CHALLENGE_MINUTES,
          MAX_DAILY_CHALLENGE_MINUTES,
          true,
        ) ?? defaultPyq.dailyChallengeMinutes)
      : defaultPyq.dailyChallengeMinutes;
  const pyqSettings: PyqSettings = {
    includeSolutionsPdfs: Boolean(rawPyqSettings.includeSolutionsPdfs),
    showQuarantinedGa: Boolean(rawPyqSettings.showQuarantinedGa),
    dailyChallengeEnabled: rawPyqSettings.dailyChallengeEnabled !== false,
    dailyChallengeAutoPin: Boolean(rawPyqSettings.dailyChallengeAutoPin),
    dailyChallengeMinutes,
    dailyChallengeUntimed: Boolean(rawPyqSettings.dailyChallengeUntimed),
    includePartialPapers: Boolean(rawPyqSettings.includePartialPapers),
    customPresets: Array.isArray(rawPyqSettings.customPresets)
      ? rawPyqSettings.customPresets.filter(
          (p): p is PyqSettings['customPresets'][number] =>
            Boolean(p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string' && typeof (p as { name?: unknown }).name === 'string'),
        )
      : [],
  };

  const normalizedMeta = { ...base.meta, ...(raw.meta ?? {}) } as Record<string, unknown>;
  delete normalizedMeta.lastGateGrindSyncAt;
  delete normalizedMeta.lastTickTickSyncAt;

  // One-time idempotent migration: copy legacy TickTick stopwatch sessions (type === 1)
  // into studySessions before stripping legacy ticktickCache fields.
  const studySessions = Array.isArray(raw.studySessions) ? [...raw.studySessions] : [];
  const rawLegacy = raw as Record<string, unknown>;
  const rawTickTickCache =
    rawLegacy.ticktickCache && typeof rawLegacy.ticktickCache === 'object' && !Array.isArray(rawLegacy.ticktickCache)
      ? (rawLegacy.ticktickCache as { sessions?: unknown[] })
      : null;
  const legacySessions = Array.isArray(rawTickTickCache?.sessions) ? rawTickTickCache.sessions : [];
  if (legacySessions.length > 0) {
    const validSubjectById = new Map(rawSubjects.map((s) => [s.id, s]));
    for (const item of legacySessions) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const s = item as Record<string, unknown>;
      if (s.type !== 1 || typeof s.id !== 'string' || !s.id.trim()) continue;
      const startMs = Date.parse(String(s.startTime ?? ''));
      const endMs = Date.parse(String(s.endTime ?? ''));
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
      const migratedId = `tt-mig-${s.id.trim()}`;
      const isDup = studySessions.some(
        (existing) =>
          existing.id === migratedId ||
          (Math.abs(Date.parse(existing.startTime) - startMs) < 1000 &&
            Math.abs(Date.parse(existing.endTime) - endMs) < 1000),
      );
      if (isDup) continue;
      const startIso = new Date(startMs).toISOString();
      const endIso = new Date(endMs).toISOString();
      const subj = typeof s.subjectId === 'string' ? validSubjectById.get(s.subjectId) : undefined;
      const rawTitle = String(s.taskTitle || s.title || 'TickTick Stopwatch').trim();
      const rawDate = typeof s.date === 'string' && isValidIsoDate(s.date) ? s.date : undefined;
      const rawMins = Number(s.durationMinutes);
      studySessions.push({
        id: migratedId,
        source: 'stopwatch',
        ...(subj ? { subjectId: subj.id, subjectCode: subj.code } : {}),
        kind: 'lecture',
        title: (rawTitle || 'TickTick Stopwatch').slice(0, 160),
        startTime: startIso,
        endTime: endIso,
        durationMinutes: Math.max(
          1,
          Math.round(Number.isFinite(rawMins) && rawMins > 0 ? rawMins : (endMs - startMs) / 60_000),
        ),
        date: rawDate ?? toLocalDateString(startIso, timezoneOffset),
      });
    }
  }

  return {
    meta: normalizedMeta as unknown as AppDatabase['meta'],
    settings: {
      ...base.settings,
      ...(restSettings as Partial<AppSettings>),
      examDate,
      timezoneOffset,
      themeMode,
      weekdayCapacityMinutes,
      weekendCapacityMinutes,
      dppDefaultMinutes,
      pyqBlockMinutes,
      revisionBlockMinutes,
      dailyEffortTargetMinutes,
      weeklyEffortTargetMinutes,
      paceEwmaAlpha,
      masteryWeights,
      activeSubjectIds,
      subjectTargetDates,
      timetableGoal,
      srDesiredRetention: clampDesiredRetention(raw.settings?.srDesiredRetention),
      examBranch,
      ...(secondaryBranch ? { secondaryBranch } : {}),
      pyqSettings,
      studyDayStartMinute,
      studyDayEndMinute,
    },
    subjects: rawSubjects,
    revisions: Array.isArray(raw.revisions)
      ? raw.revisions.map((r) =>
          r.fsrs
            ? r
            : {
                ...r,
                fsrs: initFsrsStateFromLegacy(
                  r.intervalDays || 3,
                  r.confidence || 'medium',
                  r.totalRevisions || 0,
                ),
              },
        )
      : [],
    timetable:
      raw.timetable && typeof raw.timetable === 'object' && !Array.isArray(raw.timetable)
        ? Object.fromEntries(
            Object.entries(raw.timetable).filter(
              ([, plan]) => Boolean(plan && typeof plan === 'object' && Array.isArray(plan.blocks)),
            ),
          )
        : {},
    studySessions,
    pyqAttempts:
      raw.pyqAttempts && typeof raw.pyqAttempts === 'object' && !Array.isArray(raw.pyqAttempts)
        ? raw.pyqAttempts
        : {},
    pyqAnswerOverrides:
      raw.pyqAnswerOverrides && typeof raw.pyqAnswerOverrides === 'object' && !Array.isArray(raw.pyqAnswerOverrides)
        ? raw.pyqAnswerOverrides
        : {},
    pyqDifficultyOverrides:
      raw.pyqDifficultyOverrides &&
      typeof raw.pyqDifficultyOverrides === 'object' &&
      !Array.isArray(raw.pyqDifficultyOverrides)
        ? Object.fromEntries(
            Object.entries(raw.pyqDifficultyOverrides).filter(
              ([, v]) => v === 'easy' || v === 'normal' || v === 'difficult' || v === 'untagged',
            ),
          )
        : {},
    pyqBookmarks: Array.isArray(raw.pyqBookmarks)
      ? [...new Set(raw.pyqBookmarks.filter((id): id is string => typeof id === 'string' && id.trim().length > 0))]
      : [],
    pyqLists: Array.isArray(raw.pyqLists)
      ? (() => {
          const seenIds = new Set<string>();
          const nowIso = new Date().toISOString();
          const out: NonNullable<AppDatabase['pyqLists']> = [];
          for (const entry of raw.pyqLists) {
            if (!entry || typeof entry !== 'object') continue;
            const id = typeof entry.id === 'string' ? entry.id.trim() : '';
            const name = typeof entry.name === 'string' ? entry.name.trim() : '';
            if (!id || !name || seenIds.has(id)) continue;
            seenIds.add(id);
            const questionIds = Array.isArray(entry.questionIds)
              ? [...new Set(entry.questionIds.filter((q): q is string => typeof q === 'string' && q.trim().length > 0))]
              : [];
            const createdAt =
              typeof entry.createdAt === 'string' && Number.isFinite(Date.parse(entry.createdAt))
                ? entry.createdAt
                : nowIso;
            const updatedAt =
              typeof entry.updatedAt === 'string' && Number.isFinite(Date.parse(entry.updatedAt))
                ? entry.updatedAt
                : createdAt;
            out.push({ id, name, questionIds, createdAt, updatedAt });
          }
          return out;
        })()
      : [],
    pyqTopicMappings:
      raw.pyqTopicMappings && typeof raw.pyqTopicMappings === 'object' && !Array.isArray(raw.pyqTopicMappings)
        ? raw.pyqTopicMappings
        : {},
    pyqTests: Array.isArray(raw.pyqTests)
      ? raw.pyqTests.filter(
          (t): t is NonNullable<AppDatabase['pyqTests']>[number] =>
            Boolean(t && typeof t === 'object' && typeof t.id === 'string' && Array.isArray(t.items)),
        )
      : [],
    pyqSeriesCollections: Array.isArray(raw.pyqSeriesCollections)
      ? raw.pyqSeriesCollections.filter(
          (s): s is NonNullable<AppDatabase['pyqSeriesCollections']>[number] =>
            Boolean(s && typeof s === 'object' && typeof s.id === 'string' && Array.isArray(s.papers)),
        )
      : [],
    pyqDailyChallenges:
      raw.pyqDailyChallenges && typeof raw.pyqDailyChallenges === 'object' && !Array.isArray(raw.pyqDailyChallenges)
        ? raw.pyqDailyChallenges
        : {},
  };
}

let cachedDb: AppDatabase | null = null;
let dbEpoch = 0;

export function getDbEpoch(): number {
  return dbEpoch;
}

function cleanupStaleTempFiles(): void {
  const cleanDir = (dir: string, predicate: (name: string) => boolean) => {
    try {
      for (const file of fs.readdirSync(dir)) {
        if (!predicate(file)) continue;
        try {
          fs.unlinkSync(path.join(dir, file));
        } catch {
          // ignore locked or transient temp files
        }
      }
    } catch {
      // ignore cleanup failures
    }
  };
  cleanDir(DATA_DIR, (f) => f.startsWith('db.json.') && f.endsWith('.tmp'));
  cleanDir(BACKUPS_DIR, (f) => f.endsWith('.tmp'));
}

export function loadDatabase(): AppDatabase {
  ensureDirs();
  cleanupStaleTempFiles();
  if (!fs.existsSync(DB_PATH)) {
    const empty = createEmptyDatabase();
    dbEpoch += 1;
    saveDatabase(empty);
    return empty;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf-8')) as Partial<AppDatabase>;
    cachedDb = normalizeLoadedDb(raw);
    dbEpoch += 1;
    return cachedDb;
  } catch (err) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const corruptCopy = `${DB_PATH}.corrupt.${stamp}`;
    try {
      fs.copyFileSync(DB_PATH, corruptCopy);
    } catch {
      // ignore if unreadable
    }
    console.error(`[GCC] Failed to load ${DB_PATH} (saved copy to ${corruptCopy}):`, err);

    // Try latest valid backup if primary db.json is corrupted
    const backups = listBackups();
    let recovered: AppDatabase | null = null;
    let recoveredFilename: string | null = null;
    for (const b of backups) {
      try {
        const raw = JSON.parse(
          fs.readFileSync(path.join(BACKUPS_DIR, b.filename), 'utf-8'),
        ) as Partial<AppDatabase>;
        recovered = normalizeLoadedDb(raw, true);
        recoveredFilename = b.filename;
        break;
      } catch {
        // continue checking older backup
      }
    }
    if (recovered && recoveredFilename) {
      saveDatabase(recovered);
      dbEpoch += 1;
      console.warn(`[GCC] Recovered database from backup: ${recoveredFilename}`);
      return recovered;
    }
    throw new Error(
      `Database file ${DB_PATH} could not be parsed and no valid backup was found. Preserved original at ${corruptCopy}.`,
    );
  }
}

export function getDatabase(): AppDatabase {
  if (!cachedDb) return loadDatabase();
  return cachedDb;
}

/**
 * Atomic, fsync-flushed write using temp file + rename so db.json is never half-written.
 */
export function saveDatabase(db: AppDatabase): void {
  ensureDirs();
  const payload = JSON.stringify(db, null, 2);
  writeFileDurable(DB_PATH, payload);
  cachedDb = db;
}

export function mutateDatabase<T>(fn: (db: AppDatabase) => T): T {
  const draft = structuredClone(getDatabase());
  const result = fn(draft);
  saveDatabase(draft);
  return result;
}

export function createBackup(label = 'auto', persistMeta = true): BackupInfo {
  ensureDirs();
  const db = getDatabase();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'backup';
  const filename = `gcc-${safeLabel}-${stamp}.json`;
  const fullPath = path.join(BACKUPS_DIR, filename);
  const content = JSON.stringify(db, null, 2);
  writeFileDurable(fullPath, content);
  db.meta.lastBackupAt = new Date().toISOString();
  if (persistMeta) {
    saveDatabase(db);
  }

  // GFS rolling backup retention (5 recent + 7 daily + 4 weekly + 12 monthly)
  const files = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({
      name: f,
      mtime: fs.statSync(path.join(BACKUPS_DIR, f)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime);

  const { keep } = selectGfsBackupsToKeep(files, db.settings.timezoneOffset);
  for (const candidate of files) {
    if (keep.has(candidate.name)) continue;
    try {
      fs.unlinkSync(path.join(BACKUPS_DIR, candidate.name));
    } catch {
      // ignore cleanup errors
    }
  }

  return {
    filename,
    createdAt: new Date().toISOString(),
    sizeBytes: Buffer.byteLength(content, 'utf-8'),
    retentionTier: 'recent',
  };
}

export function listBackups(): BackupInfo[] {
  ensureDirs();
  const entries = fs
    .readdirSync(BACKUPS_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((filename) => {
      const stat = fs.statSync(path.join(BACKUPS_DIR, filename));
      return {
        name: filename,
        mtime: stat.mtimeMs,
        createdAt: stat.mtime.toISOString(),
        sizeBytes: stat.size,
      };
    })
    .sort((a, b) => b.mtime - a.mtime);

  const tzOffset = cachedDb?.settings.timezoneOffset ?? '+0530';
  const { tiers } = selectGfsBackupsToKeep(entries, tzOffset);
  return entries.map((e) => ({
    filename: e.name,
    createdAt: e.createdAt,
    sizeBytes: e.sizeBytes,
    retentionTier: tiers.get(e.name),
  }));
}

export function verifyBackupFile(filename: string): BackupVerificationResult {
  ensureDirs();
  const safeName = path.basename(filename);
  const checkedAt = new Date().toISOString();
  if (!safeName || safeName === '.' || safeName === '..' || !safeName.endsWith('.json')) {
    return {
      filename: safeName,
      valid: false,
      checkedAt,
      sizeBytes: 0,
      error: `Invalid backup filename: ${safeName}`,
    };
  }
  const fullPath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    return {
      filename: safeName,
      valid: false,
      checkedAt,
      sizeBytes: 0,
      error: `Backup file not found: ${safeName}`,
    };
  }
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    return {
      filename: safeName,
      valid: false,
      checkedAt,
      sizeBytes: 0,
      error: `Backup path is not a file: ${safeName}`,
    };
  }
  const sizeBytes = stat.size;
  try {
    const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Partial<AppDatabase>;
    const normalized = normalizeLoadedDb(raw, true);
    const lecturesCount = normalized.subjects.reduce(
      (sum, s) => sum + s.chapters.reduce((cs, ch) => cs + ch.lectures.length, 0),
      0,
    );
    return {
      filename: safeName,
      valid: true,
      checkedAt,
      sizeBytes,
      subjectsCount: normalized.subjects.length,
      lecturesCount,
      revisionsCount: normalized.revisions.length,
    };
  } catch (err) {
    return {
      filename: safeName,
      valid: false,
      checkedAt,
      sizeBytes,
      error: err instanceof Error ? err.message : 'Failed to parse backup JSON.',
    };
  }
}

export function verifyLatestBackup(): BackupVerificationResult | null {
  const backups = listBackups();
  if (backups.length === 0) return null;
  return verifyBackupFile(backups[0].filename);
}

export function computeIntegrityDiagnostics(db: AppDatabase = getDatabase()): DiagnosticsReport {
  ensureDirs();
  const subjectIds = new Set(db.subjects.map((s) => s.id));
  const chapterIds = new Set(db.subjects.flatMap((s) => s.chapters.map((c) => c.id)));

  let chapters = 0;
  let lectures = 0;
  let dpps = 0;
  let pyqLogs = 0;
  let plannedTests = 0;
  for (const s of db.subjects) {
    chapters += s.chapters.length;
    for (const ch of s.chapters) lectures += ch.lectures.length;
    dpps += s.dpps.length;
    pyqLogs += s.pyqLogs.length;
    plannedTests += s.plannedTests?.length ?? 0;
  }

  let orphanedRevisions = 0;
  for (const r of db.revisions) {
    if (!subjectIds.has(r.subjectId) || (r.chapterId && !chapterIds.has(r.chapterId))) {
      orphanedRevisions += 1;
    }
  }
  let orphanedBlocks = 0;
  for (const plan of Object.values(db.timetable)) {
    for (const b of plan.blocks) {
      if (!subjectIds.has(b.subjectId)) orphanedBlocks += 1;
    }
  }
  const studySessionsList = db.studySessions ?? [];
  const orphanedStudySessions = studySessionsList.filter(
    (s) => Boolean(s.subjectId && !subjectIds.has(s.subjectId)),
  ).length;

  let dbSizeBytes = 0;
  try {
    dbSizeBytes = fs.statSync(DB_PATH).size;
  } catch {
    dbSizeBytes = 0;
  }
  const backups = listBackups();

  return {
    generatedAt: new Date().toISOString(),
    schemaVersion: db.meta.schemaVersion,
    nodeVersion: process.version,
    uptimeSeconds: Math.round(process.uptime()),
    dbSizeBytes,
    backupCount: backups.length,
    retentionPolicy: `GFS (${GFS_RECENT_KEEP} recent + ${GFS_DAILY_KEEP}d / ${GFS_WEEKLY_KEEP}w / ${GFS_MONTHLY_KEEP}m)`,
    latestBackup: verifyLatestBackup(),
    counts: {
      subjects: db.subjects.length,
      chapters,
      lectures,
      dpps,
      pyqLogs,
      revisions: db.revisions.length,
      plannedTests,
      dayPlans: Object.keys(db.timetable).length,
      studySessions: studySessionsList.length,
    },
    orphans: {
      revisions: orphanedRevisions,
      timetableBlocks: orphanedBlocks,
      studySessions: orphanedStudySessions,
    },
    syncFreshness: {
      lastBackupAt: db.meta.lastBackupAt,
    },
    logTails: {
      autostart: readLogTail(path.join(DATA_DIR, 'autostart.log')),
      server: readLogTail(path.join(DATA_DIR, 'server.log')),
      serverErr: readLogTail(path.join(DATA_DIR, 'server.err.log')),
    },
  };
}

export function restoreBackup(input: { filename?: string; data?: Partial<AppDatabase> }): AppDatabase {
  ensureDirs();

  let parsed: Partial<AppDatabase>;
  if (input.filename) {
    const safeName = path.basename(input.filename);
    if (!safeName || safeName === '.' || safeName === '..' || !safeName.endsWith('.json')) {
      throw new Error(`Invalid backup filename: ${safeName}`);
    }
    const fullPath = path.join(BACKUPS_DIR, safeName);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      throw new Error(`Backup file not found: ${safeName}`);
    }
    parsed = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as Partial<AppDatabase>;
  } else if (input.data) {
    parsed = input.data;
  } else {
    throw new Error('Provide either a backup filename or JSON database payload.');
  }

  const next = normalizeLoadedDb(parsed, true);

  // Take safety snapshot of current state only after validating the restore payload
  if (fs.existsSync(DB_PATH)) {
    createBackup('pre-restore', false);
  }

  saveDatabase(next);
  dbEpoch += 1;
  return next;
}

/**
 * Clearly-badged optional demo workspace so the user can explore every module immediately,
 * with one-click wipe back to a clean empty workspace.
 */
export function loadDemoWorkspace(): AppDatabase {
  let templateSubjects: Subject[] | undefined;
  try {
    templateSubjects = loadSubjectsTemplate().subjects;
  } catch {
    templateSubjects = undefined;
  }
  const demo = buildDemoWorkspace(createEmptyDatabase, getTodayLocal, saveDatabase, templateSubjects);
  dbEpoch += 1;
  return demo;
}

export function wipeDemoWorkspace(): AppDatabase {
  const tz = getDatabase().settings.timezoneOffset || '+0530';
  const fresh = createEmptyDatabase(tz);
  saveDatabase(fresh);
  dbEpoch += 1;
  return fresh;
}
