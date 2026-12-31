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

export const SETTINGS_INT_BOUNDS = [
  ['weekdayCapacityMinutes', 60, 720],
  ['weekendCapacityMinutes', 60, 840],
  ['dppDefaultMinutes', 15, 180],
  ['pyqBlockMinutes', 20, 180],
  ['revisionBlockMinutes', 15, 120],
  ['dailyEffortTargetMinutes', 30, 720],
  ['weeklyEffortTargetMinutes', 60, 5040],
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
