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
