export function normalizeOffset(offset: string | undefined): string {
  if (!offset) return '+0530';
  const clean = offset.replace(':', '').trim();
  if (/^[+-]\d{4}$/.test(clean)) {
    const sign = clean[0] === '-' ? -1 : 1;
    const hours = Number(clean.slice(1, 3));
    const mins = Number(clean.slice(3, 5));
    const total = sign * (hours * 60 + mins);
    if (mins < 60 && total >= -12 * 60 && total <= 14 * 60) {
      return clean;
    }
  }
  return '+0530';
}

/**
 * Parses an offset string like '+0530' into minutes east of UTC (e.g. +330 for IST).
 */
export function offsetToMinutes(tzOffset: string): number {
  const norm = normalizeOffset(tzOffset);
  const sign = norm[0] === '-' ? -1 : 1;
  const hours = Number(norm.slice(1, 3));
  const mins = Number(norm.slice(3, 5));
  return sign * (hours * 60 + mins);
}

export function toLocalDateString(isoStr: string, tzOffset = '+0530'): string {
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return isoStr.slice(0, 10);
  const shifted = new Date(ms + offsetToMinutes(tzOffset) * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/**
 * Normalizes a YYYY-MM-DD or ISO timestamp string into a local YYYY-MM-DD day string.
 */
export function isoDay(raw?: string, tzOffset = '+0530'): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) return toLocalDateString(trimmed, tzOffset);
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  return m ? m[1] : null;
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

/**
 * Computes an ISO week key (YYYY-Www) from a local YYYY-MM-DD date string.
 */
export function isoWeekKeyFromYmd(ymd: string): string {
  const [y, m, day] = ymd.split('-').map(Number);
  const d = new Date(Date.UTC(y || 1970, (m || 1) - 1, day || 1));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}
