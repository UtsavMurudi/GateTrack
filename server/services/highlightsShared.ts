import type { AppDatabase, ConfidenceLevel, WrappedPeriod } from '../types.js';
import { daysInMonth, isoDay, offsetToMinutes } from './dateUtils.js';
import { diffDays } from './spacedRepetition.js';

export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatProseLabel(label: string): string {
  if (/^YEAR\s+(\d{4})$/i.test(label)) return label.replace(/^YEAR\s+/i, '');
  return label
    .toLowerCase()
    .replace(/\b([a-z])/g, (ch) => ch.toUpperCase())
    .replace(/\bQ([1-4])\b/i, 'Q$1');
}

export const MONTH_LONG = [
  'JANUARY',
  'FEBRUARY',
  'MARCH',
  'APRIL',
  'MAY',
  'JUNE',
  'JULY',
  'AUGUST',
  'SEPTEMBER',
  'OCTOBER',
  'NOVEMBER',
  'DECEMBER',
];

export const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const CONFIDENCE_SCORE: Record<ConfidenceLevel, number> = {
  low: 33,
  medium: 66,
  high: 100,
};

export function diffDaysIso(later: string, earlier: string): number {
  return diffDays(earlier, later);
}

export function parseLocalHourMinute(isoUtc: string, tzOffset: string): { hour: number; minute: number } {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return { hour: 12, minute: 0 };
  const shifted = new Date(ms + offsetToMinutes(tzOffset) * 60_000);
  return { hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes() };
}

export function mondayFirstWeekdayIndex(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const utcDay = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1)).getUTCDay(); // 0=Sun..6=Sat
  return (utcDay + 6) % 7; // 0=Mon..6=Sun
}

export function periodKeyForDate(iso: string, period: WrappedPeriod): string {
  const year = iso.slice(0, 4);
  const month = Number(iso.slice(5, 7)) || 1;
  if (period === 'year') return year;
  if (period === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    return `${year}-Q${q}`;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function periodBounds(period: WrappedPeriod, key: string): { start: string; end: string; label: string } {
  if (period === 'year') {
    const y = Number(key.slice(0, 4)) || 2026;
    return { start: `${y}-01-01`, end: `${y}-12-31`, label: `YEAR ${y}` };
  }
  if (period === 'quarter') {
    const m = /^(\d{4})-Q([1-4])$/.exec(key);
    const y = m ? Number(m[1]) : 2026;
    const q = m ? Number(m[2]) : 1;
    const startM = (q - 1) * 3 + 1;
    const endM = startM + 2;
    return {
      start: `${y}-${String(startM).padStart(2, '0')}-01`,
      end: `${y}-${String(endM).padStart(2, '0')}-${String(daysInMonth(y, endM)).padStart(2, '0')}`,
      label: `Q${q} ${y}`,
    };
  }
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  const y = m ? Number(m[1]) : 2026;
  const mo = m ? Math.min(12, Math.max(1, Number(m[2]))) : 1;
  return {
    start: `${y}-${String(mo).padStart(2, '0')}-01`,
    end: `${y}-${String(mo).padStart(2, '0')}-${String(daysInMonth(y, mo)).padStart(2, '0')}`,
    label: `${MONTH_LONG[mo - 1]} ${y}`,
  };
}

export function collectAllActivityDates(db: AppDatabase, tzOffset: string): Set<string> {
  const dates = new Set<string>();
  for (const s of db.studySessions ?? []) {
    const d = isoDay(s.date || s.startTime, tzOffset);
    if (d) dates.add(d);
  }
  for (const s of db.ticktickCache?.sessions ?? []) {
    if (s.type !== 1) continue;
    const d = isoDay(s.date || s.startTime, tzOffset);
    if (d) dates.add(d);
  }
  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (lec.completed) {
          const d = isoDay(lec.completedAt, tzOffset);
          if (d) dates.add(d);
        }
      }
    }
    for (const dpp of subj.dpps ?? []) {
      if (dpp.completed) {
        const d = isoDay(dpp.completedAt, tzOffset);
        if (d) dates.add(d);
      }
    }
    for (const log of subj.pyqLogs ?? []) {
      if ((log.count || 0) <= 0) continue;
      const d = isoDay(log.date, tzOffset);
      if (d) dates.add(d);
    }
  }
  for (const rev of db.revisions) {
    for (const h of rev.history ?? []) {
      const d = isoDay(h.date, tzOffset);
      if (d) dates.add(d);
    }
  }
  return dates;
}

export function longestStreakInSet(dates: Set<string>, startDate?: string, endDate?: string): number {
  const sorted = [...dates]
    .filter((d) => (!startDate || d >= startDate) && (!endDate || d <= endDate))
    .sort();
  let best = 0;
  let cur = 0;
  let prev: string | null = null;
  for (const d of sorted) {
    if (prev && diffDaysIso(d, prev) === 1) {
      cur += 1;
    } else {
      cur = 1;
    }
    if (cur > best) best = cur;
    prev = d;
  }
  return best;
}

export function inRange(date: string | null, start: string, end: string): boolean {
  return Boolean(date && date >= start && date <= end);
}

export function gatherUnifiedSessions(db: AppDatabase, tzOffset: string) {
  const out: Array<{
    date: string;
    startTime: string;
    durationMinutes: number;
    subjectId?: string;
    title: string;
  }> = [];

  for (const s of db.studySessions ?? []) {
    const date = isoDay(s.date || s.startTime, tzOffset);
    if (!date) continue;
    out.push({
      date,
      startTime: s.startTime,
      durationMinutes: Math.max(0, s.durationMinutes || 0),
      subjectId: s.subjectId,
      title: s.title,
    });
  }
  for (const s of db.ticktickCache?.sessions ?? []) {
    if (s.type !== 1) continue;
    const date = isoDay(s.date || s.startTime, tzOffset);
    if (!date) continue;
    out.push({
      date,
      startTime: s.startTime,
      durationMinutes: Math.max(0, s.durationMinutes || 0),
      subjectId: s.subjectId,
      title: s.title,
    });
  }
  return out;
}
