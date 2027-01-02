import type {
  AppDatabase,
  BlockType,
  ComparisonBucket,
  DaySessionLogItem,
  PeriodComparison,
  RidgelineWeekRow,
  StudyClockGap,
  StudyClockInterval,
  StudyClockMarker,
  StudyClockRange,
  StudyClockResponse,
  StudyChronotype,
  StudyDayWindow,
  StudySubjectBreakdown,
} from '../types.js';
import { addDays } from './spacedRepetition.js';
import { daysInMonth, normalizeOffset, offsetToMinutes, toLocalDateString } from './dateUtils.js';
import { resolveStudyDayWindow, type ResolvedStudyDayWindow } from './validation.js';

const DAY_MINUTES = 1440;
const DAY_MS = DAY_MINUTES * 60_000;
const DAYTIME_START_MIN = 360; // 6:00 AM
const DAYTIME_END_MIN = 1440; // 12:00 AM (midnight)

const WEEKDAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface MinuteRange {
  start: number;
  end: number;
}

export interface LocalDaySlice {
  date: string;
  startMinute: number;
  endMinute: number;
}

function dayStringFromIndex(dayIndex: number): string {
  return new Date(dayIndex * DAY_MS).toISOString().slice(0, 10);
}

function dayIndexFromYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

function formatShortDate(ymd: string): string {
  const [, m, d] = ymd.split('-').map(Number);
  return `${MONTH_SHORT[(m || 1) - 1]} ${d}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function ymdFromParts(year: number, month1Based: number, day: number): string {
  return `${year}-${pad2(month1Based)}-${pad2(day)}`;
}

/** Merge overlapping or adjacent half-open ranges [start, end). */
export function mergeRanges(ranges: MinuteRange[]): MinuteRange[] {
  const valid = ranges
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  if (valid.length === 0) return [];
  const merged: MinuteRange[] = [{ start: valid[0].start, end: valid[0].end }];
  for (let i = 1; i < valid.length; i += 1) {
    const cur = valid[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push({ start: cur.start, end: cur.end });
    }
  }
  return merged;
}

/** Split an absolute [startMs, endMs) UTC interval across local calendar days (0..1440 min). */
export function sliceIntervalByLocalDay(
  startMs: number,
  endMs: number,
  tzOffset = '+0530',
): LocalDaySlice[] {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return [];
  const offsetMs = offsetToMinutes(tzOffset) * 60_000;
  const shiftedStart = startMs + offsetMs;
  const shiftedEnd = endMs + offsetMs;
  const firstDay = Math.floor(shiftedStart / DAY_MS);
  const lastDay = Math.floor((shiftedEnd - 1) / DAY_MS);
  const slices: LocalDaySlice[] = [];
  for (let dayIdx = firstDay; dayIdx <= lastDay; dayIdx += 1) {
    const dayStart = dayIdx * DAY_MS;
    const dayEnd = dayStart + DAY_MS;
    const segStart = Math.max(shiftedStart, dayStart);
    const segEnd = Math.min(shiftedEnd, dayEnd);
    if (segEnd <= segStart) continue;
    const startMinute = (segStart - dayStart) / 60_000;
    const endMinute = (segEnd - dayStart) / 60_000;
    slices.push({
      date: dayStringFromIndex(dayIdx),
      startMinute,
      endMinute,
    });
  }
  return slices;
}

/** Distribute a [startMin, endMin) local-day slice exactly across 24 hourly buckets (0..23). */
export function distributeIntoHourlyBuckets(
  startMin: number,
  endMin: number,
  hourly: number[],
): void {
  const clampedStart = Math.max(0, Math.min(DAY_MINUTES, startMin));
  const clampedEnd = Math.max(0, Math.min(DAY_MINUTES, endMin));
  if (clampedEnd <= clampedStart) return;
  let cursor = clampedStart;
  while (cursor < clampedEnd) {
    const hour = Math.min(23, Math.floor(cursor / 60));
    const hourEnd = (hour + 1) * 60;
    const next = Math.min(clampedEnd, hourEnd);
    hourly[hour] += next - cursor;
    cursor = next;
  }
}

export function describeChronotype(
  chronotype: StudyChronotype | null,
): string | null {
  switch (chronotype) {
    case 'Midnight Marathon':
      return 'Quiet hours, zero distractions';
    case 'Dawn Chaser':
      return 'Beat the sunrise to the desk';
    case 'Early Bird':
      return 'Most locked in before noon';
    case 'Midday Grinder':
      return 'Cruises straight through lunch';
    case 'Afternoon Sprinter':
      return 'Hits full stride after midday';
    case 'Evening Scholar':
      return 'Strongest after sunset';
    case 'Night Owl':
      return 'Peaks when everyone logs off';
    case 'Split-Shift':
      return 'Twin peaks: mornings + nights';
    case 'All-Day Engine':
      return 'Steady output across the day';
    default:
      return null;
  }
}

export function classifyChronotype(
  hourlyMinutes: number[],
): StudyChronotype | null {
  const total = hourlyMinutes.reduce((acc, v) => acc + v, 0);
  if (total <= 0) return null;
  const sumHours = (hours: number[]): number =>
    hours.reduce((acc, h) => acc + (hourlyMinutes[h] ?? 0), 0) / total;

  const midnight = sumHours([0, 1, 2, 3, 4]);
  const dawn = sumHours([4, 5, 6, 7]);
  const morning = sumHours([5, 6, 7, 8, 9, 10, 11]);
  const morningCore = sumHours([6, 7, 8, 9, 10, 11]);
  const midday = sumHours([10, 11, 12, 13, 14, 15]);
  const lunchBand = sumHours([12, 13, 14, 15, 16]);
  const afternoon = sumHours([13, 14, 15, 16, 17]);
  const evening = sumHours([17, 18, 19, 20, 21]);
  const lateEvening = sumHours([18, 19, 20, 21, 22, 23]);
  const nightOwl = sumHours([21, 22, 23, 0, 1]);

  if (midnight >= 0.35) return 'Midnight Marathon';
  if (dawn >= 0.35) return 'Dawn Chaser';
  if (nightOwl >= 0.38) return 'Night Owl';
  if (morningCore >= 0.28 && lateEvening >= 0.28 && lunchBand <= 0.22) return 'Split-Shift';
  if (morning >= 0.42) return 'Early Bird';
  if (midday >= 0.42) return 'Midday Grinder';
  if (evening >= 0.4 && evening >= afternoon) return 'Evening Scholar';
  if (afternoon >= 0.38) return 'Afternoon Sprinter';
  return 'All-Day Engine';
}

/** Round non-negative floats so the rounded buckets sum exactly to Math.round(sum(raw)). */
function roundBucketsToTotal(raw: number[]): { buckets: number[]; total: number } {
  const total = Math.round(raw.reduce((acc, v) => acc + v, 0));
  const floored = raw.map((v) => Math.floor(v));
  const remainder = total - floored.reduce((acc, v) => acc + v, 0);
  if (remainder > 0) {
    const order = raw
      .map((v, i) => ({ i, frac: v - Math.floor(v) }))
      .sort((a, b) => b.frac - a.frac || a.i - b.i);
    for (let k = 0; k < remainder && k < order.length; k += 1) {
      floored[order[k].i] += 1;
    }
  }
  return { buckets: floored, total };
}

/** Monday-start week bounds for any YYYY-MM-DD date. */
export function getWeekStartMonday(date: string): string {
  const dayIdx = dayIndexFromYmd(date);
  const utcDay = new Date(dayIdx * DAY_MS).getUTCDay(); // 0=Sun..6=Sat
  const offsetFromMon = (utcDay + 6) % 7;
  return addDays(date, -offsetFromMon);
}

function sumMinutes(ranges: MinuteRange[]): number {
  return ranges.reduce((acc, r) => acc + Math.max(0, r.end - r.start), 0);
}

function clipRanges(ranges: MinuteRange[], winStart: number, winEnd: number): MinuteRange[] {
  const out: MinuteRange[] = [];
  for (const r of ranges) {
    const s = Math.max(winStart, r.start);
    const e = Math.min(winEnd, r.end);
    if (e > s) out.push({ start: s, end: e });
  }
  return out;
}

/** Partition [winStart, winEnd) into non-studied gaps, splitting at nowMinute if provided. */
export function buildWindowGaps(
  mergedSlices: MinuteRange[],
  winStart: number,
  winEnd: number,
  nowMinute: number | null,
): StudyClockGap[] {
  const clipped = clipRanges(mergedSlices, winStart, winEnd);
  const rawGaps: Array<{ start: number; end: number }> = [];
  let cursor = winStart;
  for (const seg of clipped) {
    if (seg.start > cursor) rawGaps.push({ start: cursor, end: seg.start });
    cursor = Math.max(cursor, seg.end);
  }
  if (cursor < winEnd) rawGaps.push({ start: cursor, end: winEnd });

  const gaps: StudyClockGap[] = [];
  for (const g of rawGaps) {
    if (nowMinute !== null && nowMinute > g.start && nowMinute < g.end) {
      const elapsedStart = Math.round(g.start);
      const elapsedEnd = Math.round(nowMinute);
      if (elapsedEnd > elapsedStart) {
        gaps.push({
          startMinute: elapsedStart,
          endMinute: elapsedEnd,
          durationMinutes: elapsedEnd - elapsedStart,
          isFuture: false,
        });
      }
      const futStart = elapsedEnd;
      const futEnd = Math.round(g.end);
      if (futEnd > futStart) {
        gaps.push({
          startMinute: futStart,
          endMinute: futEnd,
          durationMinutes: futEnd - futStart,
          isFuture: true,
        });
      }
    } else {
      const startMinute = Math.round(g.start);
      const endMinute = Math.round(g.end);
      if (endMinute <= startMinute) continue;
      gaps.push({
        startMinute,
        endMinute,
        durationMinutes: endMinute - startMinute,
        isFuture: nowMinute !== null && g.start >= nowMinute,
      });
    }
  }
  return gaps;
}

function longestElapsedGap(gaps: StudyClockGap[]): StudyClockGap | null {
  let best: StudyClockGap | null = null;
  for (const g of gaps) {
    if (g.isFuture) continue;
    if (!best || g.durationMinutes > best.durationMinutes) {
      best = g;
    }
  }
  return best;
}

function computeDeltaPct(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

export function buildWeekComparison(
  dailyMinutes: Map<string, number>,
  anchorDate: string,
  today: string,
): PeriodComparison {
  const weekStart = getWeekStartMonday(anchorDate);
  const weekEnd = addDays(weekStart, 6);
  const prevWeekStart = addDays(weekStart, -7);
  const prevWeekEnd = addDays(weekStart, -1);

  const buckets: ComparisonBucket[] = [];
  let currentTotal = 0;
  let previousTotal = 0;
  let bestMinutes = 0;
  let bestLabel: string | null = null;
  let prevBestMinutes = 0;
  let daysStudied = 0;
  let elapsedBuckets = 0;

  for (let i = 0; i < 7; i += 1) {
    const d = addDays(weekStart, i);
    const prevD = addDays(prevWeekStart, i);
    const curMin = Math.round(dailyMinutes.get(d) ?? 0);
    const prevMin = Math.round(dailyMinutes.get(prevD) ?? 0);
    const isFuture = d > today;

    currentTotal += curMin;
    previousTotal += prevMin;
    if (curMin > 0) daysStudied += 1;
    if (!isFuture) elapsedBuckets += 1;
    if (curMin > bestMinutes) {
      bestMinutes = curMin;
      bestLabel = WEEKDAY_LABELS[i];
    }
    if (prevMin > prevBestMinutes) {
      prevBestMinutes = prevMin;
    }

    buckets.push({
      key: WEEKDAY_LABELS[i],
      label: WEEKDAY_LABELS[i],
      detailLabel: formatShortDate(d),
      daysInBucket: 1,
      currentMinutes: curMin,
      previousMinutes: prevMin,
      deltaMinutes: curMin - prevMin,
      date: d,
      isToday: d === today,
      isFuture,
    });
  }

  return {
    buckets,
    currentTotalMinutes: currentTotal,
    previousTotalMinutes: previousTotal,
    deltaMinutes: currentTotal - previousTotal,
    deltaPct: computeDeltaPct(currentTotal, previousTotal),
    bestLabel,
    bestMinutes,
    prevBestMinutes,
    avgMinutes: elapsedBuckets > 0 ? Math.round(currentTotal / elapsedBuckets) : 0,
    prevAvgMinutes: Math.round(previousTotal / 7),
    daysStudied,
    periodDays: 7,
    elapsedDays: elapsedBuckets,
    label: `${formatShortDate(weekStart)} – ${formatShortDate(weekEnd)}`,
    prevLabel: `${formatShortDate(prevWeekStart)} – ${formatShortDate(prevWeekEnd)}`,
  };
}

export function buildMonthComparison(
  dailyMinutes: Map<string, number>,
  anchorDate: string,
  today: string,
): PeriodComparison {
  const [y, m] = anchorDate.split('-').map(Number);
  const curYear = y;
  const curMonth = m;
  const prevYear = curMonth === 1 ? curYear - 1 : curYear;
  const prevMonth = curMonth === 1 ? 12 : curMonth - 1;
  const curDays = daysInMonth(curYear, curMonth);
  const prevDays = daysInMonth(prevYear, prevMonth);

  const ranges: Array<{ key: string; startDay: number; endDay: number; num: number }> = [
    { key: 'Week 1', startDay: 1, endDay: 7, num: 1 },
    { key: 'Week 2', startDay: 8, endDay: 14, num: 2 },
    { key: 'Week 3', startDay: 15, endDay: 21, num: 3 },
    { key: 'Week 4', startDay: 22, endDay: 28, num: 4 },
  ];
  if (curDays > 28 || prevDays > 28) {
    ranges.push({ key: 'Week 5', startDay: 29, endDay: Math.max(curDays, prevDays), num: 5 });
  }

  const buckets: ComparisonBucket[] = [];
  let currentTotal = 0;
  let previousTotal = 0;
  let bestMinutes = 0;
  let bestLabel: string | null = null;
  let prevBestMinutes = 0;
  let daysStudied = 0;
  let elapsedDays = 0;
  let elapsedBuckets = 0;

  for (const r of ranges) {
    const curEnd = Math.min(r.endDay, curDays);
    const prevEnd = Math.min(r.endDay, prevDays);
    const curCount = curEnd >= r.startDay ? curEnd - r.startDay + 1 : 0;
    let curMin = 0;
    let bucketStarted = false;
    for (let day = r.startDay; day <= curEnd; day += 1) {
      const ymd = ymdFromParts(curYear, curMonth, day);
      const mins = Math.round(dailyMinutes.get(ymd) ?? 0);
      curMin += mins;
      if (mins > 0) daysStudied += 1;
      if (ymd <= today) {
        elapsedDays += 1;
        bucketStarted = true;
      }
    }
    let prevMin = 0;
    for (let day = r.startDay; day <= prevEnd; day += 1) {
      const ymd = ymdFromParts(prevYear, prevMonth, day);
      prevMin += Math.round(dailyMinutes.get(ymd) ?? 0);
    }

    currentTotal += curMin;
    previousTotal += prevMin;
    const isFuture = curCount > 0 && !bucketStarted;
    if (curCount > 0 && bucketStarted) elapsedBuckets += 1;
    if (curMin > bestMinutes) {
      bestMinutes = curMin;
      bestLabel = r.key;
    }
    if (prevMin > prevBestMinutes) {
      prevBestMinutes = prevMin;
    }

    const label = r.key;
    const detailLabel =
      curCount === 0
        ? `Prior month days ${r.startDay}–${prevEnd}`
        : curEnd === r.startDay
          ? `Day ${r.startDay}`
          : curCount < 7
            ? `Days ${r.startDay}–${curEnd} (${curCount}d)`
            : `Days ${r.startDay}–${curEnd}`;

    buckets.push({
      key: r.key,
      label,
      detailLabel,
      daysInBucket: curCount,
      currentMinutes: curMin,
      previousMinutes: prevMin,
      deltaMinutes: curMin - prevMin,
      isFuture,
    });
  }

  return {
    buckets,
    currentTotalMinutes: currentTotal,
    previousTotalMinutes: previousTotal,
    deltaMinutes: currentTotal - previousTotal,
    deltaPct: computeDeltaPct(currentTotal, previousTotal),
    bestLabel,
    bestMinutes,
    prevBestMinutes,
    avgMinutes: elapsedBuckets > 0 ? Math.round(currentTotal / elapsedBuckets) : 0,
    prevAvgMinutes: ranges.length > 0 ? Math.round(previousTotal / ranges.length) : 0,
    daysStudied,
    periodDays: curDays,
    elapsedDays,
    label: `${MONTH_SHORT[curMonth - 1]} ${curYear}`,
    prevLabel: `${MONTH_SHORT[prevMonth - 1]} ${prevYear}`,
  };
}

interface UnifiedRawSession {
  id: string;
  source: 'stopwatch';
  blockId?: string;
  title: string;
  subjectId?: string;
  subjectCode?: string;
  kind?: BlockType;
  startTime: string;
  endTime: string;
  startMs: number;
  endMs: number;
  durationMinutes: number;
}

function isTimestampIso(raw?: string): raw is string {
  return Boolean(raw && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw.trim()));
}

function collectCompletionMarkers(
  db: AppDatabase,
  targetDate: string,
  tzOffset: string,
): StudyClockMarker[] {
  const markers: StudyClockMarker[] = [];
  const coveredIds = new Set<string>();
  const offsetMs = offsetToMinutes(tzOffset) * 60_000;

  const toMinute = (iso: string): number => {
    const ms = Date.parse(iso);
    const shifted = ms + offsetMs;
    const dayIdx = Math.floor(shifted / DAY_MS);
    return Math.round((shifted - dayIdx * DAY_MS) / 60_000);
  };

  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (!lec.completed || !isTimestampIso(lec.completedAt)) continue;
        if (toLocalDateString(lec.completedAt, tzOffset) !== targetDate) continue;
        coveredIds.add(`lec:${lec.id}`);
        markers.push({
          id: `m-lec-${lec.id}`,
          kind: 'lecture',
          title: lec.title,
          subjectCode: subj.code,
          minute: Math.min(DAY_MINUTES - 1, Math.max(0, toMinute(lec.completedAt))),
          at: lec.completedAt,
        });
      }
    }
    for (const dpp of subj.dpps ?? []) {
      if (!dpp.completed || !isTimestampIso(dpp.completedAt)) continue;
      if (toLocalDateString(dpp.completedAt, tzOffset) !== targetDate) continue;
      coveredIds.add(`dpp:${dpp.id}`);
      markers.push({
        id: `m-dpp-${dpp.id}`,
        kind: 'dpp',
        title: dpp.title,
        subjectCode: subj.code,
        minute: Math.min(DAY_MINUTES - 1, Math.max(0, toMinute(dpp.completedAt))),
        at: dpp.completedAt,
      });
    }
  }

  for (const plan of Object.values(db.timetable)) {
    for (const blk of plan.blocks ?? []) {
      if (blk.status !== 'completed' || !isTimestampIso(blk.completedAt)) continue;
      if (toLocalDateString(blk.completedAt, tzOffset) !== targetDate) continue;
      if (blk.lectureId && coveredIds.has(`lec:${blk.lectureId}`)) continue;
      if (blk.dppId && coveredIds.has(`dpp:${blk.dppId}`)) continue;
      markers.push({
        id: `m-blk-${blk.id}`,
        kind: 'block',
        title: blk.title,
        subjectCode: blk.subjectCode,
        minute: Math.min(DAY_MINUTES - 1, Math.max(0, toMinute(blk.completedAt))),
        at: blk.completedAt,
      });
    }
  }

  return markers.sort((a, b) => a.minute - b.minute);
}

interface StudyWindowCycleData {
  intervals: StudyClockInterval[];
  merged: MinuteRange[];
  markers: StudyClockMarker[];
  displayEndMinute: number;
  hasPostWindowActivity: boolean;
}

function collectStudyWindowCycleData(
  db: AppDatabase,
  anchorDate: string,
  win: ResolvedStudyDayWindow,
  tzOffset: string,
  rawSessions: UnifiedRawSession[],
  mergedByDay: Map<string, MinuteRange[]>,
  cachedAnchorMarkers?: StudyClockMarker[],
): StudyWindowCycleData {
  const nextDate = addDays(anchorDate, 1);
  const intervals: StudyClockInterval[] = [];

  for (const s of rawSessions) {
    const slices = sliceIntervalByLocalDay(s.startMs, s.endMs, tzOffset);
    for (const slice of slices) {
      let winStart: number;
      let winEnd: number;
      let suffix = '';

      if (slice.date === anchorDate) {
        const sClip = Math.max(win.startMinute, slice.startMinute);
        const eClip = Math.min(DAY_MINUTES, slice.endMinute);
        if (eClip <= sClip) continue;
        winStart = sClip;
        winEnd = eClip;
      } else if (win.startMinute > 0 && slice.date === nextDate) {
        const sClip = Math.max(0, slice.startMinute);
        const eClip = Math.min(win.startMinute, slice.endMinute);
        if (eClip <= sClip) continue;
        winStart = DAY_MINUTES + sClip;
        winEnd = DAY_MINUTES + eClip;
        suffix = ':next';
      } else {
        continue;
      }

      const startMin = Math.round(winStart);
      const endMin = Math.round(winEnd);
      const durationMin = Math.max(1, Math.round(winEnd - winStart));
      intervals.push({
        id: `${s.id}:${startMin}${suffix}`,
        source: s.source,
        title: s.title,
        subjectId: s.subjectId,
        subjectCode: s.subjectCode,
        kind: s.kind,
        startTime: s.startTime,
        endTime: s.endTime,
        startMinute: startMin,
        endMinute: endMin,
        durationMinutes: durationMin,
      });
    }
  }
  intervals.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);

  const mergedParts: MinuteRange[] = [];
  for (const seg of clipRanges(mergedByDay.get(anchorDate) ?? [], win.startMinute, DAY_MINUTES)) {
    mergedParts.push(seg);
  }
  if (win.startMinute > 0) {
    for (const seg of clipRanges(mergedByDay.get(nextDate) ?? [], 0, win.startMinute)) {
      mergedParts.push({ start: DAY_MINUTES + seg.start, end: DAY_MINUTES + seg.end });
    }
  }
  const merged = mergeRanges(mergedParts);

  const anchorMarkers = (cachedAnchorMarkers ?? collectCompletionMarkers(db, anchorDate, tzOffset))
    .filter((m) => m.minute >= win.startMinute && m.minute < DAY_MINUTES);
  const nextMarkers =
    win.startMinute > 0
      ? collectCompletionMarkers(db, nextDate, tzOffset)
          .filter((m) => m.minute >= 0 && m.minute < win.startMinute)
          .map((m) => ({
            ...m,
            id: `${m.id}:next`,
            minute: DAY_MINUTES + m.minute,
          }))
      : [];
  const markers = [...anchorMarkers, ...nextMarkers].sort((a, b) => a.minute - b.minute);

  let maxActivityEnd = win.configuredEndMinute;
  for (const seg of merged) {
    if (seg.end > maxActivityEnd) maxActivityEnd = seg.end;
  }
  for (const mk of markers) {
    if (mk.minute > maxActivityEnd) maxActivityEnd = mk.minute;
  }

  const hasPostWindowActivity = maxActivityEnd > win.configuredEndMinute + 1e-6;
  const displayEndMinute = hasPostWindowActivity
    ? Math.min(win.cycleEndMinute, Math.ceil(maxActivityEnd / 60) * 60)
    : win.configuredEndMinute;

  return {
    intervals,
    merged,
    markers,
    displayEndMinute,
    hasPostWindowActivity,
  };
}

export interface StudyClockOptions {
  resolveActiveDay?: boolean;
}

export function buildStudyClockResponse(
  db: AppDatabase,
  date: string,
  clockRange: StudyClockRange = 'week',
  nowIso: string = new Date().toISOString(),
  options?: StudyClockOptions,
): StudyClockResponse {
  const tzOffset = normalizeOffset(db.settings.timezoneOffset);
  const today = toLocalDateString(nowIso, tzOffset);
  const subjCodeById = new Map(db.subjects.map((s) => [s.id, s.code]));

  // Track built-in GateTrack stopwatch & manual study sessions.
  const rawSessions: UnifiedRawSession[] = [];
  for (const s of db.studySessions ?? []) {
    const startMs = Date.parse(s.startTime);
    const endMs = Date.parse(s.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    rawSessions.push({
      id: s.id,
      source: 'stopwatch',
      blockId: s.blockId,
      title: s.title,
      subjectId: s.subjectId,
      subjectCode: s.subjectCode ?? (s.subjectId ? subjCodeById.get(s.subjectId) : undefined),
      kind: s.kind,
      startTime: s.startTime,
      endTime: s.endTime,
      startMs,
      endMs,
      durationMinutes: Math.max(1, Math.round((endMs - startMs) / 60_000)),
    });
  }

  // Group raw slices per local calendar day.
  const slicesByDay = new Map<string, MinuteRange[]>();
  const dayIntervals: StudyClockInterval[] = [];
  const dayLog: DaySessionLogItem[] = [];

  for (const s of rawSessions) {
    const slices = sliceIntervalByLocalDay(s.startMs, s.endMs, tzOffset);
    for (const slice of slices) {
      let arr = slicesByDay.get(slice.date);
      if (!arr) {
        arr = [];
        slicesByDay.set(slice.date, arr);
      }
      arr.push({ start: slice.startMinute, end: slice.endMinute });

      if (slice.date === date) {
        const startMin = Math.round(slice.startMinute);
        const endMin = Math.round(slice.endMinute);
        const durationMin = Math.max(1, Math.round(slice.endMinute - slice.startMinute));
        dayIntervals.push({
          id: `${s.id}:${startMin}`,
          source: s.source,
          title: s.title,
          subjectId: s.subjectId,
          subjectCode: s.subjectCode,
          kind: s.kind,
          startTime: s.startTime,
          endTime: s.endTime,
          startMinute: startMin,
          endMinute: endMin,
          durationMinutes: durationMin,
        });
        dayLog.push({
          id: s.id,
          source: s.source,
          blockId: s.blockId,
          title: s.title,
          subjectId: s.subjectId,
          subjectCode: s.subjectCode,
          kind: s.kind,
          startTime: s.startTime,
          endTime: s.endTime,
          startMinute: startMin,
          endMinute: endMin,
          durationMinutes: s.durationMinutes,
          deletable: true,
          editable: true,
        });
      }
    }
  }

  dayIntervals.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);
  dayLog.sort((a, b) => a.startMinute - b.startMinute || a.endMinute - b.endMinute);

  // Deduplicate union merged slices per day.
  const mergedByDay = new Map<string, MinuteRange[]>();
  const dailyMinutes = new Map<string, number>();
  for (const [d, ranges] of slicesByDay.entries()) {
    const merged = mergeRanges(ranges);
    mergedByDay.set(d, merged);
    dailyMinutes.set(d, Math.round(sumMinutes(merged)));
  }

  // Per-subject & effort totals for selected `date` (and 7-day rolling total).
  const subjById = new Map(db.subjects.map((s) => [s.id, s]));
  const subjectTotals = new Map<string, { minutes: number; sessionIds: Set<string> }>();
  let unassignedMinutes = 0;
  let unassignedCount = 0;
  let dailyTotalMinutes = 0;
  for (const item of dayIntervals) {
    dailyTotalMinutes += item.durationMinutes;
    const rawId = item.id.slice(0, item.id.lastIndexOf(':'));
    if (!item.subjectId || !subjById.has(item.subjectId)) {
      unassignedMinutes += item.durationMinutes;
      unassignedCount += 1;
    } else {
      const cur = subjectTotals.get(item.subjectId) ?? { minutes: 0, sessionIds: new Set<string>() };
      cur.minutes += item.durationMinutes;
      cur.sessionIds.add(rawId);
      subjectTotals.set(item.subjectId, cur);
    }
  }
  const bySubject: StudySubjectBreakdown[] = [...subjectTotals.entries()]
    .map(([subjectId, t]) => {
      const subj = subjById.get(subjectId);
      return {
        subjectId,
        subjectCode: subj?.code ?? 'SUB',
        subjectName: subj?.name ?? 'Unknown Subject',
        minutes: Math.round(t.minutes),
        sessionCount: t.sessionIds.size,
      };
    })
    .sort((a, b) => b.minutes - a.minutes || a.subjectCode.localeCompare(b.subjectCode));
  const sevenDayStart = addDays(date, -6);
  let weeklyTotalMinutes = 0;
  for (const [d, mins] of dailyMinutes.entries()) {
    if (d >= sevenDayStart && d <= date) weeklyTotalMinutes += mins;
  }

  // Week & Month comparisons anchored to `date`.
  const weekComparison = buildWeekComparison(dailyMinutes, date, today);
  const monthComparison = buildMonthComparison(dailyMinutes, date, today);

  // Radial 24h Study Clock window.
  const weekStart = getWeekStartMonday(date);
  const weekEnd = addDays(weekStart, 6);
  const rangeStart =
    clockRange === 'week' ? weekStart : clockRange === '30d' ? addDays(date, -29) : null;
  const rangeEnd = clockRange === 'week' ? weekEnd : date;

  const hourlyRaw = Array.from({ length: 24 }, () => 0);
  for (const [d, merged] of mergedByDay.entries()) {
    if (rangeStart && d < rangeStart) continue;
    if (clockRange !== 'all' && d > rangeEnd) continue;
    for (const seg of merged) {
      distributeIntoHourlyBuckets(seg.start, seg.end, hourlyRaw);
    }
  }
  const { buckets: hourlyMinutes, total: clockTotalMinutes } = roundBucketsToTotal(hourlyRaw);
  let peakHour: number | null = null;
  let peakHourMinutes = 0;
  for (let h = 0; h < 24; h += 1) {
    if (hourlyMinutes[h] > peakHourMinutes) {
      peakHourMinutes = hourlyMinutes[h];
      peakHour = h;
    }
  }

  // Full 12:00 AM -> 12:00 AM (0..1440) day math for selected `date`.
  let nowMinute: number | null = null;
  if (date === today) {
    const nowMs = Date.parse(nowIso);
    const shifted = nowMs + offsetToMinutes(tzOffset) * 60_000;
    const dayIdx = Math.floor(shifted / DAY_MS);
    nowMinute = Math.min(DAY_MINUTES, Math.max(0, Math.round((shifted - dayIdx * DAY_MS) / 60_000)));
  } else if (date > today) {
    nowMinute = 0;
  }

  const dayMerged = mergedByDay.get(date) ?? [];
  const gaps = buildWindowGaps(dayMerged, 0, DAY_MINUTES, nowMinute);
  const elapsedHorizon = nowMinute ?? DAY_MINUTES;
  const dayStudiedRaw = Math.round(sumMinutes(clipRanges(dayMerged, 0, elapsedHorizon)));
  const dayStudiedMinutes = Math.min(elapsedHorizon, dayStudiedRaw);
  const dayRemainingMinutes = DAY_MINUTES - elapsedHorizon;
  const dayUnstudiedElapsedMinutes = Math.max(0, elapsedHorizon - dayStudiedMinutes);

  // Secondary waking-hours window (6:00 AM -> 12:00 AM, 360..1440).
  const daytimeGaps = buildWindowGaps(dayMerged, DAYTIME_START_MIN, DAYTIME_END_MIN, nowMinute);
  const daytimeElapsedHorizon = Math.max(DAYTIME_START_MIN, Math.min(DAYTIME_END_MIN, elapsedHorizon));
  const daytimeStudiedRaw = Math.round(
    sumMinutes(clipRanges(dayMerged, DAYTIME_START_MIN, daytimeElapsedHorizon)),
  );
  const daytimeElapsedTotal = daytimeElapsedHorizon - DAYTIME_START_MIN;
  const daytimeStudiedMinutes = Math.min(daytimeElapsedTotal, daytimeStudiedRaw);
  const daytimeUnstudiedElapsedMinutes = Math.max(0, daytimeElapsedTotal - daytimeStudiedMinutes);

  const markers = collectCompletionMarkers(db, date, tzOffset);

  // Configurable study-day timing tape window (supports overnight + rightward expansion).
  const nowMsParsed = Date.parse(nowIso);
  const shiftedNow = nowMsParsed + offsetToMinutes(tzOffset) * 60_000;
  const nowDayIdx = Math.floor(shiftedNow / DAY_MS);
  const localNowMinute = Math.min(
    DAY_MINUTES,
    Math.max(0, Math.round((shiftedNow - nowDayIdx * DAY_MS) / 60_000)),
  );
  const resolvedWin = resolveStudyDayWindow(
    db.settings.studyDayStartMinute,
    db.settings.studyDayEndMinute,
  );
  let anchorDate = date;
  let cycleData: StudyWindowCycleData | null = null;
  if (options?.resolveActiveDay && date === today && localNowMinute < resolvedWin.startMinute) {
    const yesterday = addDays(today, -1);
    const inYesterdayConfigured = DAY_MINUTES + localNowMinute <= resolvedWin.configuredEndMinute;
    if (inYesterdayConfigured) {
      anchorDate = yesterday;
      cycleData = collectStudyWindowCycleData(
        db,
        yesterday,
        resolvedWin,
        tzOffset,
        rawSessions,
        mergedByDay,
      );
    } else {
      const yesterdayCycle = collectStudyWindowCycleData(
        db,
        yesterday,
        resolvedWin,
        tzOffset,
        rawSessions,
        mergedByDay,
      );
      if (yesterdayCycle.hasPostWindowActivity) {
        anchorDate = yesterday;
        cycleData = yesterdayCycle;
      }
    }
  }
  if (!cycleData) {
    cycleData = collectStudyWindowCycleData(
      db,
      anchorDate,
      resolvedWin,
      tzOffset,
      rawSessions,
      mergedByDay,
      anchorDate === date ? markers : undefined,
    );
  }

  const { displayEndMinute } = cycleData;
  const displayDurationMinutes = displayEndMinute - resolvedWin.startMinute;
  const isBeforeStart = anchorDate === today && localNowMinute < resolvedWin.startMinute;
  let winElapsedHorizon: number;
  let winNowPin: number | null;
  let winGapSplit: number | null;

  if (anchorDate === today) {
    winElapsedHorizon = Math.max(resolvedWin.startMinute, Math.min(displayEndMinute, localNowMinute));
    winNowPin =
      localNowMinute >= resolvedWin.startMinute && localNowMinute <= displayEndMinute
        ? localNowMinute
        : null;
    winGapSplit = winElapsedHorizon;
  } else if (addDays(anchorDate, 1) === today) {
    const rawNow = DAY_MINUTES + localNowMinute;
    winElapsedHorizon = Math.max(resolvedWin.startMinute, Math.min(displayEndMinute, rawNow));
    winNowPin =
      rawNow >= resolvedWin.startMinute && rawNow <= displayEndMinute ? rawNow : null;
    winGapSplit = rawNow > displayEndMinute ? null : winElapsedHorizon;
  } else if (anchorDate < today) {
    winElapsedHorizon = displayEndMinute;
    winNowPin = null;
    winGapSplit = null;
  } else {
    winElapsedHorizon = resolvedWin.startMinute;
    winNowPin = null;
    winGapSplit = resolvedWin.startMinute;
  }

  const winGaps = buildWindowGaps(
    cycleData.merged,
    resolvedWin.startMinute,
    displayEndMinute,
    winGapSplit,
  );
  const winElapsedTotal = winElapsedHorizon - resolvedWin.startMinute;
  const winStudiedRaw = Math.round(
    sumMinutes(clipRanges(cycleData.merged, resolvedWin.startMinute, winElapsedHorizon)),
  );
  const winStudiedMinutes = Math.min(winElapsedTotal, winStudiedRaw);
  const winUnstudiedMinutes = Math.max(0, winElapsedTotal - winStudiedMinutes);
  const winRemainingMinutes = displayEndMinute - winElapsedHorizon;

  const studyWindow: StudyDayWindow = {
    startMinute: resolvedWin.startMinute,
    configuredEndMinute: resolvedWin.configuredEndMinute,
    displayEndMinute,
    configuredDurationMinutes: resolvedWin.configuredDurationMinutes,
    displayDurationMinutes,
    wrapsMidnight: displayEndMinute > DAY_MINUTES,
    isExtended: displayEndMinute > resolvedWin.configuredEndMinute,
    isFullDay: resolvedWin.startMinute === 0 && displayEndMinute === DAY_MINUTES,
    anchorDate,
    endDate: displayEndMinute > DAY_MINUTES ? addDays(anchorDate, 1) : anchorDate,
    nowMinute: winNowPin,
    isBeforeStart,
    studiedMinutes: winStudiedMinutes,
    unstudiedElapsedMinutes: winUnstudiedMinutes,
    remainingMinutes: winRemainingMinutes,
    longestGap: longestElapsedGap(winGaps),
    intervals: cycleData.intervals,
    gaps: winGaps,
    markers: cycleData.markers,
  };

  // Calendar-year ridgeline anchored strictly at Jan 1 of the selected year
  // (Week 1 Jan 1 top -> Week 52 Dec 31 bottom; resets cleanly every Jan 1).
  const parsedYear = Number(date.slice(0, 4));
  const ridgelineYear =
    Number.isInteger(parsedYear) && parsedYear >= 1970 && parsedYear <= 9999
      ? parsedYear
      : Number(today.slice(0, 4));
  const yearStart = `${ridgelineYear}-01-01`;
  const yearEnd = `${ridgelineYear}-12-31`;
  const ridgelineWeeks: RidgelineWeekRow[] = [];
  const yearHourlyRaw = Array.from({ length: 24 }, () => 0);
  let ridgelineActiveWeeks = 0;
  let ridgelineYearTotalMinutes = 0;
  for (let w = 0; w < 52; w += 1) {
    const wStart = addDays(yearStart, w * 7);
    const wEnd = w === 51 ? yearEnd : addDays(wStart, 6);
    const wHourlyRaw = Array.from({ length: 24 }, () => 0);
    for (let dStr = wStart; dStr <= wEnd; dStr = addDays(dStr, 1)) {
      if (dStr > today) continue;
      const merged = mergedByDay.get(dStr);
      if (!merged) continue;
      for (const seg of merged) {
        distributeIntoHourlyBuckets(seg.start, seg.end, wHourlyRaw);
      }
    }
    const wHourly = wHourlyRaw.map((m) => Math.round(m));
    const wTotal = Math.round(wHourlyRaw.reduce((acc, v) => acc + v, 0));
    let wPeakHour: number | null = null;
    let wPeakMins = 0;
    for (let h = 0; h < 24; h += 1) {
      yearHourlyRaw[h] += wHourlyRaw[h];
      if (wHourly[h] > wPeakMins) {
        wPeakMins = wHourly[h];
        wPeakHour = h;
      }
    }
    if (wTotal > 0) ridgelineActiveWeeks += 1;
    ridgelineYearTotalMinutes += wTotal;
    ridgelineWeeks.push({
      weekNumber: w + 1,
      weekStart: wStart,
      weekEnd: wEnd,
      label: `Week ${w + 1}`,
      rangeLabel: `${formatShortDate(wStart)} – ${formatShortDate(wEnd)}`,
      hourlyMinutes: wHourly,
      totalMinutes: wTotal,
      peakHour: wPeakHour,
    });
  }
  let ridgelinePeakHour: number | null = null;
  let yearPeakMins = 0;
  for (let h = 0; h < 24; h += 1) {
    if (yearHourlyRaw[h] > yearPeakMins) {
      yearPeakMins = yearHourlyRaw[h];
      ridgelinePeakHour = h;
    }
  }

  return {
    date,
    today,
    timezoneOffset: tzOffset,
    clockRange,
    weekComparison,
    monthComparison,
    hourlyMinutes,
    peakHour,
    peakHourMinutes,
    chronotype: classifyChronotype(hourlyMinutes),
    chronotypeNote: describeChronotype(classifyChronotype(hourlyMinutes)),
    clockTotalMinutes,
    dailyTotalMinutes: Math.round(dailyTotalMinutes),
    weeklyTotalMinutes: Math.round(weeklyTotalMinutes),
    unassignedMinutes: Math.round(unassignedMinutes),
    unassignedCount,
    bySubject,
    dayTotalMinutes: DAY_MINUTES,
    nowMinute,
    dayStudiedMinutes,
    dayUnstudiedElapsedMinutes,
    dayRemainingMinutes,
    longestUnstudiedGap: longestElapsedGap(gaps),
    daytimeWindowStartMinute: DAYTIME_START_MIN,
    daytimeWindowEndMinute: DAYTIME_END_MIN,
    daytimeStudiedMinutes,
    daytimeUnstudiedElapsedMinutes,
    daytimeLongestGap: longestElapsedGap(daytimeGaps),
    studyWindow,
    intervals: dayIntervals,
    gaps,
    markers,
    dayLog,
    ridgelineWeeks,
    ridgelinePeakHour,
    ridgelineYearTotalMinutes,
    ridgelineActiveWeeks,
  };
}
