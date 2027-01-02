import type { AppDatabase, AppSettings, PyqTestPreset } from '../types.js';
import { isValidBranchCode } from './branchSyllabus.js';
import { isValidTimezoneOffset, normalizeOffset } from './dateUtils.js';
import { normalizeWeights } from './mastery.js';
import {
  clampDailyChallengeMinutes,
  createDefaultPyqSettingsValue,
  isValidDifficulty,
  isValidQuestionType,
} from './pyqShared.js';

/**
 * Small numeric validation helpers so malformed route inputs return 400
 * instead of silently serializing NaN as null into db.json.
 */
export function parseFiniteInt(
  value: unknown,
  min?: number,
  max?: number,
  clamp = true,
): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  let result = Math.round(num);
  if (!clamp) {
    if (min !== undefined && result < min) return null;
    if (max !== undefined && result > max) return null;
    return result;
  }
  if (min !== undefined) result = Math.max(min, result);
  if (max !== undefined) result = Math.min(max, result);
  return result;
}

export function parseFiniteFloat(
  value: unknown,
  min?: number,
  max?: number,
  clamp = true,
): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  let result = num;
  if (!clamp) {
    if (min !== undefined && result < min) return null;
    if (max !== undefined && result > max) return null;
    return result;
  }
  if (min !== undefined) result = Math.max(min, result);
  if (max !== undefined) result = Math.min(max, result);
  return result;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const dt = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === value;
}

export function cleanTrimmedString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

export const DEFAULT_STUDY_DAY_START_MINUTE = 360; // 6:00 AM
export const DEFAULT_STUDY_DAY_END_MINUTE = 1440; // 12:00 AM (midnight)
export const MIN_STUDY_DAY_DURATION_MINUTES = 60;

export interface ResolvedStudyDayWindow {
  startMinute: number; // 0..1439
  configuredEndMinute: number; // startMinute+1 .. startMinute+1440
  configuredDurationMinutes: number; // 1..1440
  cycleEndMinute: number; // startMinute + 1440
  wrapsMidnightConfigured: boolean; // configuredEndMinute > 1440
  isFullDayConfigured: boolean; // startMinute === 0 && configuredEndMinute === 1440
}

export function resolveStudyDayWindow(
  rawStart?: number | null,
  rawEnd?: number | null,
): ResolvedStudyDayWindow {
  const startMinute =
    typeof rawStart === 'number' && Number.isFinite(rawStart)
      ? Math.max(0, Math.min(1439, Math.round(rawStart)))
      : DEFAULT_STUDY_DAY_START_MINUTE;
  const endInput =
    typeof rawEnd === 'number' && Number.isFinite(rawEnd)
      ? Math.max(0, Math.min(1440, Math.round(rawEnd)))
      : DEFAULT_STUDY_DAY_END_MINUTE;
  const endNormalized = endInput === 1440 ? 0 : endInput;

  let configuredEndMinute: number;
  if (endNormalized === 0) {
    configuredEndMinute = 1440;
  } else if (endNormalized > startMinute) {
    configuredEndMinute = endNormalized;
  } else {
    // Overnight wrap (including equal non-zero start === end -> shifted 24h cycle)
    configuredEndMinute = 1440 + endNormalized;
  }

  return {
    startMinute,
    configuredEndMinute,
    configuredDurationMinutes: configuredEndMinute - startMinute,
    cycleEndMinute: startMinute + 1440,
    wrapsMidnightConfigured: configuredEndMinute > 1440,
    isFullDayConfigured: startMinute === 0 && configuredEndMinute === 1440,
  };
}

export const SETTINGS_INT_BOUNDS = [
  ['weekdayCapacityMinutes', 60, 720],
  ['weekendCapacityMinutes', 60, 840],
  ['dppDefaultMinutes', 15, 180],
  ['pyqBlockMinutes', 20, 180],
  ['revisionBlockMinutes', 15, 120],
  ['dailyEffortTargetMinutes', 30, 720],
  ['weeklyEffortTargetMinutes', 60, 5040],
  ['studyDayStartMinute', 0, 1439],
  ['studyDayEndMinute', 0, 1440],
] as const;

export function dedupeValidChapterIds(raw: unknown, validIds: Set<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const chapterId of raw) {
    if (typeof chapterId === 'string' && validIds.has(chapterId) && !seen.has(chapterId)) {
      seen.add(chapterId);
      result.push(chapterId);
    }
  }
  return result;
}

const MAX_CUSTOM_PRESETS = 50;

export function sanitizeCustomPresets(raw: unknown): PyqTestPreset[] | null {
  if (!Array.isArray(raw)) return null;
  const out: PyqTestPreset[] = [];
  for (const item of raw.slice(0, MAX_CUSTOM_PRESETS)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const p = item as Record<string, unknown>;
    const id = typeof p.id === 'string' ? p.id.trim().slice(0, 80) : '';
    const name = typeof p.name === 'string' ? p.name.trim().slice(0, 120) : '';
    const count = parseFiniteInt(p.count, 1, 100, false);
    if (!id || !name || count === null) return null;

    const cleanStrings = (arr: unknown, limit = 100): string[] | undefined => {
      if (!Array.isArray(arr)) return undefined;
      return [...new Set(arr.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()))].slice(0, limit);
    };
    const questionTypes = Array.isArray(p.questionTypes)
      ? [...new Set(p.questionTypes.filter(isValidQuestionType))]
      : undefined;
    const difficulties = Array.isArray(p.difficulties)
      ? [...new Set(p.difficulties.filter(isValidDifficulty))]
      : undefined;
    const years = Array.isArray(p.years)
      ? [...new Set(p.years.filter((y): y is number => typeof y === 'number' && Number.isInteger(y) && y >= 1980 && y <= 2100))]
      : undefined;
    const marks = Array.isArray(p.marks)
      ? ([...new Set(p.marks.filter((m): m is 1 | 2 => m === 1 || m === 2))] as Array<1 | 2>)
      : undefined;

    out.push({
      id,
      name,
      count,
      ...(cleanStrings(p.subjectIds)?.length ? { subjectIds: cleanStrings(p.subjectIds) } : {}),
      ...(cleanStrings(p.chapterIds)?.length ? { chapterIds: cleanStrings(p.chapterIds) } : {}),
      ...(questionTypes?.length ? { questionTypes } : {}),
      ...(years?.length ? { years } : {}),
      ...(marks?.length ? { marks } : {}),
      ...(difficulties?.length ? { difficulties } : {}),
      ...(cleanStrings(p.tags)?.length ? { tags: cleanStrings(p.tags) } : {}),
      ...(typeof p.fillUntaggedOnShortfall === 'boolean' ? { fillUntaggedOnShortfall: p.fillUntaggedOnShortfall } : {}),
      ...(typeof p.includeDescriptive === 'boolean' ? { includeDescriptive: p.includeDescriptive } : {}),
      ...(typeof p.onlyUnattempted === 'boolean' ? { onlyUnattempted: p.onlyUnattempted } : {}),
      ...(typeof p.onlyWrong === 'boolean' ? { onlyWrong: p.onlyWrong } : {}),
      ...(typeof p.onlyKeyed === 'boolean' ? { onlyKeyed: p.onlyKeyed } : {}),
      ...(typeof p.untimed === 'boolean' ? { untimed: p.untimed } : {}),
      ...(typeof p.ensureChapterCoverage === 'boolean' ? { ensureChapterCoverage: p.ensureChapterCoverage } : {}),
    });
  }
  return out;
}

export interface ValidatedSettingsPatch {
  numericPatch: Partial<AppSettings>;
  validatedWeights?: AppSettings['masteryWeights'];
  validatedCustomPresets?: PyqTestPreset[];
  rawBody: Partial<AppSettings> & Record<string, unknown>;
}

export function validateSettingsPatch(
  rawInput: unknown,
  currentSettings: AppSettings,
): { ok: true; patch: ValidatedSettingsPatch } | { ok: false; error: string } {
  const body = (rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
    ? rawInput
    : {}) as Partial<AppSettings> & Record<string, unknown>;

  const numericPatch: Partial<AppSettings> = {};
  for (const [key, min, max] of SETTINGS_INT_BOUNDS) {
    if (body[key] !== undefined) {
      const parsed = parseFiniteInt(body[key], min, max, false);
      if (parsed === null) {
        return { ok: false, error: `${key} must be a finite integer between ${min} and ${max}.` };
      }
      (numericPatch as Record<string, number>)[key] = parsed;
    }
  }
  if (body.paceEwmaAlpha !== undefined) {
    const parsed = parseFiniteFloat(body.paceEwmaAlpha, 0.05, 0.95, false);
    if (parsed === null) {
      return { ok: false, error: 'paceEwmaAlpha must be between 0.05 and 0.95.' };
    }
    numericPatch.paceEwmaAlpha = parsed;
  }
  if (body.srDesiredRetention !== undefined) {
    const parsed = parseFiniteFloat(body.srDesiredRetention, 0.85, 0.94, false);
    if (parsed === null) {
      return { ok: false, error: 'srDesiredRetention must be between 0.85 and 0.94.' };
    }
    numericPatch.srDesiredRetention = Math.round(parsed * 100) / 100;
  }

  let validatedWeights: AppSettings['masteryWeights'] | undefined;
  if (body.masteryWeights !== undefined) {
    if (!body.masteryWeights || typeof body.masteryWeights !== 'object' || Array.isArray(body.masteryWeights)) {
      return { ok: false, error: 'masteryWeights must be an object.' };
    }
    const wLectures = parseFiniteFloat(body.masteryWeights.lectures, 0, 1000, false);
    const wDpps = parseFiniteFloat(body.masteryWeights.dpps, 0, 1000, false);
    const wPyqs = parseFiniteFloat(body.masteryWeights.pyqs, 0, 1000, false);
    if (wLectures === null || wDpps === null || wPyqs === null) {
      return { ok: false, error: 'masteryWeights values must be between 0 and 1000.' };
    }
    validatedWeights = normalizeWeights({ lectures: wLectures, dpps: wDpps, pyqs: wPyqs });
  }

  if (body.examDate !== undefined && !isValidIsoDate(body.examDate)) {
    return { ok: false, error: 'examDate must be a valid YYYY-MM-DD date.' };
  }
  if (body.timezoneOffset !== undefined && !isValidTimezoneOffset(body.timezoneOffset)) {
    return {
      ok: false,
      error: 'timezoneOffset must be a valid UTC offset between -12:00 and +14:00.',
    };
  }

  if (numericPatch.studyDayEndMinute === 0) {
    numericPatch.studyDayEndMinute = 1440;
  }
  if (
    numericPatch.studyDayStartMinute !== undefined ||
    numericPatch.studyDayEndMinute !== undefined
  ) {
    const candidateStart =
      numericPatch.studyDayStartMinute ?? currentSettings.studyDayStartMinute;
    const candidateEnd =
      numericPatch.studyDayEndMinute ?? currentSettings.studyDayEndMinute;
    const resolved = resolveStudyDayWindow(candidateStart, candidateEnd);
    if (resolved.configuredDurationMinutes < MIN_STUDY_DAY_DURATION_MINUTES) {
      return {
        ok: false,
        error: `Study day window must be at least ${MIN_STUDY_DAY_DURATION_MINUTES} minutes (or equal Start and End for a 24h cycle).`,
      };
    }
  }

  let validatedCustomPresets: PyqTestPreset[] | undefined;
  if (
    body.pyqSettings &&
    typeof body.pyqSettings === 'object' &&
    !Array.isArray(body.pyqSettings) &&
    body.pyqSettings.customPresets !== undefined
  ) {
    const cleaned = sanitizeCustomPresets(body.pyqSettings.customPresets);
    if (cleaned === null) {
      return {
        ok: false,
        error: 'pyqSettings.customPresets must be an array of valid preset objects (id, name, count 1-100).',
      };
    }
    validatedCustomPresets = cleaned;
  }

  return {
    ok: true,
    patch: {
      numericPatch,
      validatedWeights,
      validatedCustomPresets,
      rawBody: body,
    },
  };
}

export function applyValidatedSettingsPatch(
  db: AppDatabase,
  patch: ValidatedSettingsPatch,
  getToday: (tzOffset?: string) => string,
): boolean {
  const { rawBody: body, numericPatch, validatedWeights, validatedCustomPresets } = patch;
  let shouldRecalcFuture = false;

  if (body.examDate !== undefined) {
    db.settings.examDate = body.examDate;
  }
  if (typeof body.timezoneOffset === 'string') {
    const prevToday = getToday(db.settings.timezoneOffset);
    const nextOffset = normalizeOffset(body.timezoneOffset);
    if (nextOffset !== db.settings.timezoneOffset) {
      db.settings.timezoneOffset = nextOffset;
      if (getToday(nextOffset) !== prevToday) {
        shouldRecalcFuture = true;
      }
    }
  }
  const recalcKeys = new Set<keyof AppSettings>([
    'weekdayCapacityMinutes',
    'weekendCapacityMinutes',
    'dppDefaultMinutes',
    'pyqBlockMinutes',
    'revisionBlockMinutes',
  ]);
  for (const [key, val] of Object.entries(numericPatch) as Array<[keyof AppSettings, number]>) {
    (db.settings as unknown as Record<string, unknown>)[key] = val;
    if (recalcKeys.has(key)) shouldRecalcFuture = true;
  }
  if (validatedWeights) {
    db.settings.masteryWeights = validatedWeights;
  }
  if (body.themeMode && ['auto', 'light', 'dark'].includes(body.themeMode)) {
    db.settings.themeMode = body.themeMode;
  }
  if (body.examBranch !== undefined && isValidBranchCode(body.examBranch)) {
    db.settings.examBranch = body.examBranch;
    if (db.settings.secondaryBranch === db.settings.examBranch) {
      delete db.settings.secondaryBranch;
    }
  }
  if (body.secondaryBranch !== undefined) {
    if (body.secondaryBranch === null || (body.secondaryBranch as unknown) === '') {
      delete db.settings.secondaryBranch;
    } else if (
      isValidBranchCode(body.secondaryBranch) &&
      body.secondaryBranch !== db.settings.examBranch
    ) {
      db.settings.secondaryBranch = body.secondaryBranch;
    }
  }
  if (body.pyqSettings && typeof body.pyqSettings === 'object' && !Array.isArray(body.pyqSettings)) {
    const prevPyq = db.settings.pyqSettings ?? createDefaultPyqSettingsValue();
    const ps = body.pyqSettings;
    db.settings.pyqSettings = {
      ...prevPyq,
      ...(typeof ps.includeSolutionsPdfs === 'boolean' ? { includeSolutionsPdfs: ps.includeSolutionsPdfs } : {}),
      ...(typeof ps.showQuarantinedGa === 'boolean' ? { showQuarantinedGa: ps.showQuarantinedGa } : {}),
      ...(typeof ps.dailyChallengeEnabled === 'boolean' ? { dailyChallengeEnabled: ps.dailyChallengeEnabled } : {}),
      ...(typeof ps.dailyChallengeAutoPin === 'boolean' ? { dailyChallengeAutoPin: ps.dailyChallengeAutoPin } : {}),
      ...(ps.dailyChallengeMinutes !== undefined
        ? { dailyChallengeMinutes: clampDailyChallengeMinutes(ps.dailyChallengeMinutes) }
        : {}),
      ...(typeof ps.dailyChallengeUntimed === 'boolean' ? { dailyChallengeUntimed: ps.dailyChallengeUntimed } : {}),
      ...(typeof ps.includePartialPapers === 'boolean' ? { includePartialPapers: ps.includePartialPapers } : {}),
      ...(validatedCustomPresets !== undefined ? { customPresets: validatedCustomPresets } : {}),
    };
  }

  return shouldRecalcFuture;
}
