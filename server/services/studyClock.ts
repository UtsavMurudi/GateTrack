import type {
  AppDatabase,
  BlockType,
  ComparisonBucket,
  DaySessionLogItem,
  PeriodComparison,
  StudyClockGap,
  StudyClockInterval,
  StudyClockMarker,
  StudyClockRange,
  StudyClockResponse,
} from '../types.js';
import { addDays } from './spacedRepetition.js';
import { normalizeOffset, offsetToMinutes, toLocalDateString } from './ticktick.js';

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

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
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

export function classifyChronotype(
  hourlyMinutes: number[],
): 'Early Bird' | 'Daytime' | 'Night Owl' | 'Balanced' | null {
  const total = hourlyMinutes.reduce((acc, v) => acc + v, 0);
  if (total <= 0) return null;
  let morning = 0; // 05:00 - 11:59
  let daytime = 0; // 12:00 - 17:59
  let night = 0; // 18:00 - 04:59
  for (let h = 0; h < 24; h += 1) {
    const mins = hourlyMinutes[h] ?? 0;
    if (h >= 5 && h <= 11) morning += mins;
    else if (h >= 12 && h <= 17) daytime += mins;
    else night += mins;
  }
  if (morning / total >= 0.45) return 'Early Bird';
  if (daytime / total >= 0.45) return 'Daytime';
  if (night / total >= 0.45) return 'Night Owl';
  return 'Balanced';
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

  const ranges: Array<{ key: string; startDay: number; endDay: number }> = [
    { key: 'W1', startDay: 1, endDay: 7 },
    { key: 'W2', startDay: 8, endDay: 14 },
    { key: 'W3', startDay: 15, endDay: 21 },
    { key: 'W4', startDay: 22, endDay: 28 },
  ];
  if (curDays > 28 || prevDays > 28) {
    ranges.push({ key: 'W5', startDay: 29, endDay: Math.max(curDays, prevDays) });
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

    const label = curCount > 0 && curCount < 7 ? `${r.key} (${curCount}d)` : r.key;
    const detailLabel =
      curCount === 0
        ? `Prior month days ${r.startDay}–${prevEnd}`
        : curEnd === r.startDay
          ? `Day ${r.startDay}`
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
  source: 'ticktick' | 'stopwatch';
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

export function buildStudyClockResponse(
  db: AppDatabase,
  date: string,
  clockRange: StudyClockRange = 'week',
  nowIso: string = new Date().toISOString(),
): StudyClockResponse {
  const tzOffset = normalizeOffset(db.settings.timezoneOffset);
  const today = toLocalDateString(nowIso, tzOffset);
  const subjCodeById = new Map(db.subjects.map((s) => [s.id, s.code]));

  const rawSessions: UnifiedRawSession[] = [];
  for (const s of db.ticktickCache.sessions) {
    if (s.type !== 1) continue;
    const startMs = Date.parse(s.startTime);
    const endMs = Date.parse(s.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    rawSessions.push({
      id: s.id,
      source: 'ticktick',
      title: s.taskTitle ?? s.title,
      subjectId: s.subjectId,
      subjectCode: s.subjectId ? subjCodeById.get(s.subjectId) : undefined,
      startTime: s.startTime,
      endTime: s.endTime,
      startMs,
      endMs,
      durationMinutes: Math.max(1, Math.round((endMs - startMs) / 60_000)),
    });
  }

  for (const s of db.studySessions ?? []) {
    const startMs = Date.parse(s.startTime);
    const endMs = Date.parse(s.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
    rawSessions.push({
      id: s.id,
      source: 'stopwatch',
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
          title: s.title,
          subjectId: s.subjectId,
          subjectCode: s.subjectCode,
          kind: s.kind,
          startTime: s.startTime,
          endTime: s.endTime,
          startMinute: startMin,
          endMinute: endMin,
          durationMinutes: s.durationMinutes,
          deletable: s.source === 'stopwatch',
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
  const hourlyMinutes = hourlyRaw.map((m) => Math.round(m));
  const clockTotalMinutes = Math.round(hourlyRaw.reduce((acc, v) => acc + v, 0));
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
    clockTotalMinutes,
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
    intervals: dayIntervals,
    gaps,
    markers,
    dayLog,
  };
}
