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
  if (value === null || value === undefined || typeof value === 'boolean') return null;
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
  if (value === null || value === undefined || typeof value === 'boolean') return null;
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
