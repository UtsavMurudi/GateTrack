import type {
  AppDatabase,
  ConfidenceLevel,
  OnThisDayEcho,
  OnThisDayResponse,
  RecallRouletteItem,
  StatsPosterResponse,
  StatsPosterScope,
  WrappedPeriod,
  WrappedSummary,
} from '../types.js';
import { buildActivityHeatmap } from './activity.js';
import { daysInMonth, isoDay, offsetToMinutes } from './dateUtils.js';
import { computeOverallMastery } from './mastery.js';
import { addDays, diffDays, sortRevisionsByUrgency } from './spacedRepetition.js';
import { buildChapterSeed } from './recallGenerator.js';
import { readPyqIndexManifest } from './gateResources.js';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatProseLabel(label: string): string {
  if (/^YEAR\s+(\d{4})$/i.test(label)) return label.replace(/^YEAR\s+/i, '');
  return label
    .toLowerCase()
    .replace(/\b([a-z])/g, (ch) => ch.toUpperCase())
    .replace(/\bQ([1-4])\b/i, 'Q$1');
}

const MONTH_LONG = [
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

const WEEKDAYS_MON_FIRST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const CONFIDENCE_SCORE: Record<ConfidenceLevel, number> = {
  low: 33,
  medium: 66,
  high: 100,
};

function diffDaysIso(later: string, earlier: string): number {
  return diffDays(earlier, later);
}

function parseLocalHourMinute(isoUtc: string, tzOffset: string): { hour: number; minute: number } {
  const ms = Date.parse(isoUtc);
  if (!Number.isFinite(ms)) return { hour: 12, minute: 0 };
  const shifted = new Date(ms + offsetToMinutes(tzOffset) * 60_000);
  return { hour: shifted.getUTCHours(), minute: shifted.getUTCMinutes() };
}

function mondayFirstWeekdayIndex(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  const utcDay = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1)).getUTCDay(); // 0=Sun..6=Sat
  return (utcDay + 6) % 7; // 0=Mon..6=Sun
}

function periodKeyForDate(iso: string, period: WrappedPeriod): string {
  const year = iso.slice(0, 4);
  const month = Number(iso.slice(5, 7)) || 1;
  if (period === 'year') return year;
  if (period === 'quarter') {
    const q = Math.floor((month - 1) / 3) + 1;
    return `${year}-Q${q}`;
  }
  return `${year}-${String(month).padStart(2, '0')}`;
}

function periodBounds(period: WrappedPeriod, key: string): { start: string; end: string; label: string } {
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

function collectAllActivityDates(db: AppDatabase, tzOffset: string): Set<string> {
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

function longestStreakInSet(dates: Set<string>, startDate?: string, endDate?: string): number {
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

function inRange(date: string | null, start: string, end: string): boolean {
  return Boolean(date && date >= start && date <= end);
}

function gatherUnifiedSessions(db: AppDatabase, tzOffset: string) {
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

export function buildWrappedSummary(
  db: AppDatabase,
  today: string,
  period: WrappedPeriod = 'month',
  requestedKey?: string,
): WrappedSummary {
  const tzOffset = db.settings.timezoneOffset || '+0530';
  const allDates = collectAllActivityDates(db, tzOffset);
  const currentKey = periodKeyForDate(today, period);
  const keySet = new Set<string>([currentKey]);
  for (const d of allDates) keySet.add(periodKeyForDate(d, period));

  const availableKeys = [...keySet]
    .sort((a, b) => b.localeCompare(a))
    .slice(0, 12)
    .map((key) => ({ key, label: periodBounds(period, key).label }));

  const periodKey =
    requestedKey && keySet.has(requestedKey) ? requestedKey : currentKey;
  const { start, end, label } = periodBounds(period, periodKey);

  const sessions = gatherUnifiedSessions(db, tzOffset).filter((s) => inRange(s.date, start, end));
  let totalMinutes = 0;
  let nightSessions = 0;
  let dawnSessions = 0;

  interface SubjectAgg {
    subjectId: string;
    code: string;
    name: string;
    minutes: number;
    lecturesDone: number;
    dppsDone: number;
    pyqsSolved: number;
    lapsesRepaired: number;
  }
  const subjMap = new Map(db.subjects.map((s) => [s.id, s]));
  const aggs = new Map<string, SubjectAgg>();
  const ensureAgg = (subjectId: string): SubjectAgg | null => {
    const subj = subjMap.get(subjectId);
    if (!subj) return null;
    let a = aggs.get(subjectId);
    if (!a) {
      a = {
        subjectId: subj.id,
        code: subj.code,
        name: subj.name,
        minutes: 0,
        lecturesDone: 0,
        dppsDone: 0,
        pyqsSolved: 0,
        lapsesRepaired: 0,
      };
      aggs.set(subjectId, a);
    }
    return a;
  };

  for (const s of sessions) {
    totalMinutes += s.durationMinutes;
    const hm = parseLocalHourMinute(s.startTime, tzOffset);
    const minOfDay = hm.hour * 60 + hm.minute;
    if (minOfDay >= 22 * 60 || minOfDay < 4 * 60) nightSessions += 1;
    if (minOfDay >= 4 * 60 && minOfDay < 7 * 60 + 30) dawnSessions += 1;
    if (s.subjectId) {
      const a = ensureAgg(s.subjectId);
      if (a) a.minutes += s.durationMinutes;
    }
  }

  let totalLectures = 0;
  let totalDpps = 0;
  let totalPyqs = 0;
  const activeDatesInPeriod = new Set<string>(sessions.map((s) => s.date));

  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (!lec.completed) continue;
        const d = isoDay(lec.completedAt, tzOffset);
        if (!inRange(d, start, end)) continue;
        totalLectures += 1;
        activeDatesInPeriod.add(d!);
        const a = ensureAgg(subj.id);
        if (a) {
          a.lecturesDone += 1;
          if (totalMinutes === 0) {
            a.minutes += lec.actualMinutes ?? lec.durationMinutes ?? 0;
          }
        }
      }
    }
    for (const dpp of subj.dpps ?? []) {
      if (!dpp.completed) continue;
      const d = isoDay(dpp.completedAt, tzOffset);
      if (!inRange(d, start, end)) continue;
      totalDpps += 1;
      activeDatesInPeriod.add(d!);
      const a = ensureAgg(subj.id);
      if (a) a.dppsDone += 1;
    }
    for (const log of subj.pyqLogs ?? []) {
      const d = isoDay(log.date, tzOffset);
      if (!inRange(d, start, end)) continue;
      totalPyqs += Math.max(0, log.count || 0);
      activeDatesInPeriod.add(d!);
      const a = ensureAgg(subj.id);
      if (a) a.pyqsSolved += Math.max(0, log.count || 0);
    }
  }

  // Fallback effective minutes if user logs completions without stopwatch sessions
  const effectiveMinutes =
    totalMinutes > 0
      ? totalMinutes
      : [...aggs.values()].reduce((sum, a) => sum + a.minutes, 0);

  let totalRevisions = 0;
  let comebackChapter: WrappedSummary['comebackChapter'] = null;
  let bestGain = -1;

  for (const rev of db.revisions) {
    const entries = (rev.history ?? []).filter((h) => inRange(isoDay(h.date, tzOffset), start, end));
    if (entries.length === 0) continue;
    totalRevisions += entries.length;
    for (const e of entries) activeDatesInPeriod.add(isoDay(e.date, tzOffset)!);

    const subj = subjMap.get(rev.subjectId);
    const repaired = entries.some((e) => e.nextStage > e.prevStage && e.confidence === 'high');
    if (repaired && subj) {
      const a = ensureAgg(subj.id);
      if (a) a.lapsesRepaired += 1;
    }

    const first = entries[0];
    const last = entries[entries.length - 1];
    const prevStab = first.prevFsrs?.stability ?? first.prevIntervalDays ?? 0;
    const curStab = rev.fsrs?.stability ?? last.nextIntervalDays ?? prevStab;
    const gain = curStab - prevStab;
    if (gain > bestGain && curStab > 0) {
      bestGain = gain;
      comebackChapter = {
        subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
        subjectName: subj?.name ?? rev.subjectName,
        chapterTitle: rev.chapterTitle,
        prevStabilityDays: Math.round(prevStab * 10) / 10,
        currentStabilityDays: Math.round(curStab * 10) / 10,
        revisionsCount: entries.length,
      };
    }
  }

  const rankedSubjects = [...aggs.values()].sort((a, b) => {
    const scoreA = a.minutes + a.lecturesDone * 45 + a.dppsDone * 25 + a.pyqsSolved * 4;
    const scoreB = b.minutes + b.lecturesDone * 45 + b.dppsDone * 25 + b.pyqsSolved * 4;
    return scoreB - scoreA;
  });

  const totalScoreSum = rankedSubjects.reduce(
    (sum, a) => sum + a.minutes + a.lecturesDone * 45 + a.dppsDone * 25 + a.pyqsSolved * 4,
    0,
  );
  const topRaw = rankedSubjects[0] ?? null;
  const topSubject: WrappedSummary['topSubject'] = topRaw
    ? {
        ...topRaw,
        sharePct:
          totalScoreSum > 0
            ? Math.round(
                ((topRaw.minutes + topRaw.lecturesDone * 45 + topRaw.dppsDone * 25 + topRaw.pyqsSolved * 4) /
                  totalScoreSum) *
                  100,
              )
            : 100,
      }
    : null;

  const totalDaysInPeriod = Math.max(1, diffDays(start, end) + 1);
  const activeDaysInPeriod = activeDatesInPeriod.size;
  const activeCoveragePct = Math.round((activeDaysInPeriod / totalDaysInPeriod) * 100);
  const proseLabel = formatProseLabel(label);

  // Build timeframe-specific miniBreakdown so Month / Quarter / Year show distinct scopes
  const minutesByDate = new Map<string, number>();
  for (const s of sessions) {
    minutesByDate.set(s.date, (minutesByDate.get(s.date) ?? 0) + s.durationMinutes);
  }
  const actionsByDate = new Map<string, number>();
  for (const d of activeDatesInPeriod) actionsByDate.set(d, (actionsByDate.get(d) ?? 0) + 1);
  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (!lec.completed) continue;
        const d = isoDay(lec.completedAt, tzOffset);
        if (d && inRange(d, start, end)) actionsByDate.set(d, (actionsByDate.get(d) ?? 0) + 1);
      }
    }
    for (const dpp of subj.dpps ?? []) {
      if (!dpp.completed) continue;
      const d = isoDay(dpp.completedAt, tzOffset);
      if (d && inRange(d, start, end)) actionsByDate.set(d, (actionsByDate.get(d) ?? 0) + 1);
    }
    for (const log of subj.pyqLogs ?? []) {
      const d = isoDay(log.date, tzOffset);
      if (d && inRange(d, start, end) && (log.count || 0) > 0) {
        actionsByDate.set(d, (actionsByDate.get(d) ?? 0) + 1);
      }
    }
  }

  let miniBreakdown: WrappedSummary['miniBreakdown'] = [];
  if (period === 'month') {
    const endDay = Number(end.slice(8, 10)) || 30;
    const weekRanges = [
      { label: 'W1', lo: 1, hi: 7 },
      { label: 'W2', lo: 8, hi: 14 },
      { label: 'W3', lo: 15, hi: 21 },
      { label: 'W4', lo: 22, hi: 28 },
    ];
    if (endDay > 28) weekRanges.push({ label: 'W5', lo: 29, hi: endDay });
    miniBreakdown = weekRanges.map((wr) => {
      let activeDays = 0;
      let minutes = 0;
      for (const d of activeDatesInPeriod) {
        const dayNum = Number(d.slice(8, 10));
        if (dayNum >= wr.lo && dayNum <= wr.hi) {
          activeDays += 1;
          minutes += minutesByDate.get(d) ?? 0;
        }
      }
      return { label: wr.label, activeDays, minutes };
    });
  } else if (period === 'quarter') {
    const startM = Number(start.slice(5, 7)) || 1;
    miniBreakdown = [0, 1, 2].map((offset) => {
      const mo = startM + offset;
      const moStr = String(mo).padStart(2, '0');
      let activeDays = 0;
      let minutes = 0;
      for (const d of activeDatesInPeriod) {
        if (d.slice(5, 7) === moStr) {
          activeDays += 1;
          minutes += minutesByDate.get(d) ?? 0;
        }
      }
      return { label: MONTH_SHORT[mo - 1] ?? `M${mo}`, activeDays, minutes };
    });
  } else {
    miniBreakdown = MONTH_SHORT.map((lbl, idx) => {
      const moStr = String(idx + 1).padStart(2, '0');
      let activeDays = 0;
      let minutes = 0;
      for (const d of activeDatesInPeriod) {
        if (d.slice(5, 7) === moStr) {
          activeDays += 1;
          minutes += minutesByDate.get(d) ?? 0;
        }
      }
      return { label: lbl, activeDays, minutes };
    });
  }

  const distinctMonths = new Set([...activeDatesInPeriod].map((d) => d.slice(0, 7)));
  let sharesSameDataNote: string | undefined;
  if (period !== 'month' && distinctMonths.size === 1) {
    const onlyMonth = [...distinctMonths][0];
    const [oy, om] = onlyMonth.split('-').map(Number);
    const onlyMonthName = `${MONTH_SHORT[(om || 1) - 1]} ${oy}`;
    sharesSameDataNote = `All ${activeDaysInPeriod} active day${activeDaysInPeriod === 1 ? '' : 's'} so far fall in ${onlyMonthName} — keep logging to compare periods.`;
  }

  // Peak day study rhythm for Slide 4
  let peakDayLabel: string | null = null;
  let peakDayMinutes = 0;
  let peakDayActions = 0;
  for (const d of activeDatesInPeriod) {
    const m = minutesByDate.get(d) ?? 0;
    const a = actionsByDate.get(d) ?? 0;
    const isBetter =
      totalMinutes > 0
        ? m > peakDayMinutes || (m === peakDayMinutes && a > peakDayActions)
        : a > peakDayActions;
    if (isBetter || !peakDayLabel) {
      const [py, pm, pd] = d.split('-').map(Number);
      peakDayLabel = `${MONTH_SHORT[(pm || 1) - 1]} ${pd || 1}, ${py || 2026}`;
      peakDayMinutes = m;
      peakDayActions = a;
    }
  }

  const studyRhythm: WrappedSummary['studyRhythm'] = {
    activeDays: activeDaysInPeriod,
    totalDays: totalDaysInPeriod,
    coveragePct: activeCoveragePct,
    peakDayLabel,
    peakDayMinutes,
    peakDayActions,
  };

  const bestStreakDays = longestStreakInSet(activeDatesInPeriod, start, end);
  const hasData =
    sessions.length > 0 ||
    totalLectures > 0 ||
    totalDpps > 0 ||
    totalPyqs > 0 ||
    totalRevisions > 0;

  let persona: WrappedSummary['persona'];
  if (!hasData) {
    persona = {
      title: 'AWAITING SIGNAL',
      subtitle: 'No activity logged in this period yet.',
      statLine: 'Complete a lecture, PYQ batch, or stopwatch session to generate your card.',
    };
  } else if (sessions.length >= 3 && nightSessions / sessions.length >= 0.4) {
    const pct = Math.round((nightSessions / sessions.length) * 100);
    persona = {
      title: 'THE MIDNIGHT ARCHITECT',
      subtitle: 'Your deepest focus ignites after 10:00 PM when the noise drops to zero.',
      statLine: `${pct}% of timed sessions started after dark.`,
    };
  } else if (sessions.length >= 3 && dawnSessions / sessions.length >= 0.4) {
    const pct = Math.round((dawnSessions / sessions.length) * 100);
    persona = {
      title: 'THE DAWN CHASER',
      subtitle: 'First to the desk before the city wakes — calm, deliberate momentum.',
      statLine: `${pct}% of timed sessions started before 7:30 AM.`,
    };
  } else if (topSubject && topSubject.sharePct >= 45) {
    persona = {
      title: 'THE DEEP SPECIALIST',
      subtitle: `Locked in ruthlessly on ${topSubject.name} until it bent.`,
      statLine: `${topSubject.sharePct}% of your ${proseLabel} output centered on ${topSubject.code}.`,
    };
  } else if (bestStreakDays >= 14) {
    persona = {
      title: 'THE IRON GRINDER',
      subtitle: 'Consistency beats intensity. You showed up day after relentless day.',
      statLine: `${bestStreakDays}-day unbroken streak inside ${proseLabel}.`,
    };
  } else {
    persona = {
      title: 'THE BALANCED STRATEGIST',
      subtitle: 'Measured breadth across lectures, practice, and spaced repetition.',
      statLine: `${totalLectures} lectures · ${totalPyqs} PYQs · ${totalRevisions} revisions logged.`,
    };
  }

  const hrsText = `${Math.round((effectiveMinutes / 60) * 10) / 10}h`;
  const shareLine = `${proseLabel} · ${hrsText} · ${totalPyqs} PYQs · ${bestStreakDays}d streak`;

  return {
    period,
    periodKey,
    periodLabel: label,
    startDate: start,
    endDate: end,
    availableKeys,
    hasData,
    totalMinutes: effectiveMinutes,
    totalSessions: sessions.length,
    totalLectures,
    totalDpps,
    totalPyqs,
    totalRevisions,
    bestStreakDays,
    activeDaysInPeriod,
    totalDaysInPeriod,
    activeCoveragePct,
    sharesSameDataNote,
    miniBreakdown,
    persona,
    topSubject,
    comebackChapter,
    studyRhythm,
    shareLine,
  };
}

export function buildStatsPoster(
  db: AppDatabase,
  today: string,
  scope: StatsPosterScope = 'year',
): StatsPosterResponse {
  const tzOffset = db.settings.timezoneOffset || '+0530';
  let start: string | undefined;
  let end: string | undefined = today;
  let periodLabel = 'ALL TIME';

  if (scope === 'month') {
    const key = periodKeyForDate(today, 'month');
    const b = periodBounds('month', key);
    start = b.start;
    end = b.end;
    periodLabel = b.label;
  } else if (scope === 'year') {
    const y = today.slice(0, 4);
    start = `${y}-01-01`;
    end = `${y}-12-31`;
    periodLabel = `YEAR ${y}`;
  } else {
    start = undefined;
    end = undefined;
  }

  const within = (d: string | null) =>
    Boolean(d && (!start || d >= start) && (!end || d <= end));

  const sessions = gatherUnifiedSessions(db, tzOffset).filter((s) => within(s.date));
  const weekdayAgg = WEEKDAYS_MON_FIRST.map((label) => ({ label, minutes: 0, actions: 0 }));
  const hoursBySubj = new Map<string, number>();
  const stopwatchSubjIds = new Set<string>();

  let totalMinutes = 0;
  for (const s of sessions) {
    totalMinutes += s.durationMinutes;
    const wi = mondayFirstWeekdayIndex(s.date);
    weekdayAgg[wi].minutes += s.durationMinutes;
    weekdayAgg[wi].actions += 1;
    if (s.subjectId) {
      stopwatchSubjIds.add(s.subjectId);
      hoursBySubj.set(s.subjectId, (hoursBySubj.get(s.subjectId) ?? 0) + s.durationMinutes / 60);
    }
  }

  let lectures = 0;
  let dpps = 0;
  let pyqs = 0;
  const activeDates = new Set<string>(sessions.map((s) => s.date));

  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (!lec.completed) continue;
        const d = isoDay(lec.completedAt, tzOffset);
        if (scope === 'all' || within(d)) {
          lectures += 1;
          if (d) {
            activeDates.add(d);
            weekdayAgg[mondayFirstWeekdayIndex(d)].actions += 1;
          }
          if (!stopwatchSubjIds.has(subj.id) && scope === 'all') {
            hoursBySubj.set(
              subj.id,
              (hoursBySubj.get(subj.id) ?? 0) + (lec.actualMinutes ?? lec.durationMinutes ?? 0) / 60,
            );
          }
        }
      }
    }
    for (const dpp of subj.dpps ?? []) {
      if (!dpp.completed) continue;
      const d = isoDay(dpp.completedAt, tzOffset);
      if (scope === 'all' || within(d)) {
        dpps += 1;
        if (d) {
          activeDates.add(d);
          weekdayAgg[mondayFirstWeekdayIndex(d)].actions += 1;
        }
      }
    }
    for (const log of subj.pyqLogs ?? []) {
      const d = isoDay(log.date, tzOffset);
      if (scope === 'all' || within(d)) {
        pyqs += Math.max(0, log.count || 0);
        if (d) {
          activeDates.add(d);
          weekdayAgg[mondayFirstWeekdayIndex(d)].actions += 1;
        }
      }
    }
    if (scope === 'all' && (subj.pyqLogs?.length ?? 0) === 0 && subj.pyqSolved > 0) {
      pyqs += subj.pyqSolved;
    }
  }

  let revisions = 0;
  const confBySubj = new Map<string, number[]>();
  let deepestRev = null as AppDatabase['revisions'][number] | null;

  for (const rev of db.revisions) {
    const arr = confBySubj.get(rev.subjectId) ?? [];
    arr.push(CONFIDENCE_SCORE[rev.confidence] ?? 50);
    confBySubj.set(rev.subjectId, arr);

    const stab = rev.fsrs?.stability ?? rev.intervalDays;
    if (!deepestRev || stab > (deepestRev.fsrs?.stability ?? deepestRev.intervalDays)) {
      deepestRev = rev;
    }

    for (const h of rev.history ?? []) {
      const d = isoDay(h.date, tzOffset);
      if (within(d)) {
        revisions += 1;
        if (d) {
          activeDates.add(d);
          weekdayAgg[mondayFirstWeekdayIndex(d)].actions += 1;
        }
      }
    }
  }

  const mocksCompleted = (db.gateGrindSnapshot?.tests ?? []).filter(
    (t) => t.status === 'completed',
  ).length;

  const heatmap = buildActivityHeatmap(db, today, 365, tzOffset);
  let longestStreak = 0;
  if (scope === 'all') {
    let cur = 0;
    for (const day of heatmap) {
      if (day.isActive) {
        cur += 1;
        if (cur > longestStreak) longestStreak = cur;
      } else {
        cur = 0;
      }
    }
    longestStreak = Math.max(longestStreak, longestStreakInSet(activeDates));
  } else {
    longestStreak = longestStreakInSet(activeDates, start, end);
  }

  const mastery = computeOverallMastery(db.subjects, db.settings.masteryWeights);
  const bySubject = mastery.subjects
    .map((m) => {
      const confList = confBySubj.get(m.subjectId) ?? [];
      const confidenceScore =
        confList.length > 0
          ? Math.round(confList.reduce((a, b) => a + b, 0) / confList.length)
          : Math.round(m.masteryPct);
      return {
        subjectId: m.subjectId,
        code: m.subjectCode,
        name: m.subjectName,
        masteryPct: Math.round(m.masteryPct),
        confidenceScore,
        pyqAccuracyPct: Math.round(m.pyqAccuracyPct ?? 0),
        hours: Math.round((hoursBySubj.get(m.subjectId) ?? 0) * 10) / 10,
      };
    })
    .sort((a, b) => b.masteryPct - a.masteryPct || b.hours - a.hours);

  const topSubj = bySubject[0];
  const bestMock = (db.gateGrindSnapshot?.tests ?? [])
    .filter((t) => t.status === 'completed' && typeof t.score === 'number')
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];

  const favorites: StatsPosterResponse['favorites'] = [
    {
      slot: 'Top Subject',
      title: topSubj ? topSubj.name : 'No subject yet',
      meta: topSubj ? `${topSubj.masteryPct}% mastery · ${topSubj.hours}h` : 'Add subjects to start',
      accent: 'yellow',
    },
    {
      slot: 'Biggest Win',
      title: pyqs > 0 ? `${pyqs} PYQs Solved` : lectures > 0 ? `${lectures} Lectures Done` : 'Ready to Begin',
      meta: mocksCompleted > 0 ? `${lectures} lectures · ${mocksCompleted} mocks` : `${lectures} lectures completed`,
      accent: 'sky',
    },
    {
      slot: 'Best Mock',
      title: bestMock ? bestMock.title : mocksCompleted > 0 ? `${mocksCompleted} Mocks Logged` : 'No mock yet',
      meta:
        bestMock && typeof bestMock.score === 'number'
          ? `${bestMock.score}${bestMock.maxScore ? ` / ${bestMock.maxScore}` : ' pts'}`
          : 'Log a test attempt to pin',
      accent: 'crimson',
    },
    {
      slot: 'Deepest Memory',
      title: deepestRev ? deepestRev.chapterTitle : 'No revisions yet',
      meta: deepestRev
        ? `${Math.round(deepestRev.fsrs?.stability ?? deepestRev.intervalDays)}d stability`
        : 'Add chapters to FSRS queue',
      accent: 'emerald',
    },
  ];

  return {
    scope,
    periodLabel,
    totals: {
      hours: Math.round((totalMinutes / 60) * 10) / 10,
      minutes: Math.round(totalMinutes),
      lectures,
      dpps,
      pyqs,
      revisions,
      mocksCompleted,
      longestStreak,
    },
    bySubject,
    byWeekday: weekdayAgg.map((w) => ({
      label: w.label,
      minutes: Math.round(w.minutes),
      actions: w.actions,
    })),
    favorites,
  };
}

export function buildOnThisDay(
  db: AppDatabase,
  today: string,
  excludeId?: string,
  cardIndex?: number,
  chapterKey?: string,
): OnThisDayResponse {
  const tzOffset = db.settings.timezoneOffset || '+0530';
  const allDates = [...collectAllActivityDates(db, tzOffset)].sort();
  const earliestActivityDate = allDates[0] ?? null;
  const daysTracked = earliestActivityDate ? Math.max(0, diffDaysIso(today, earliestActivityDate)) : 0;

  const subjMap = new Map(db.subjects.map((s) => [s.id, s]));
  const revByChapter = new Map(
    db.revisions.filter((r) => r.chapterId).map((r) => [r.chapterId!, r]),
  );

  // Build echoes for 30, 90, 180, 365 days ago (±2 day grace window)
  const offsets: Array<30 | 90 | 180 | 365> = [30, 90, 180, 365];
  const echoes: OnThisDayEcho[] = [];

  for (const offsetDays of offsets) {
    const target = addDays(today, -offsetDays);
    const windowStart = addDays(target, -2);
    const windowEnd = addDays(target, 2);

    // Priority 1: revision history entry near that date
    let foundRev: {
      date: string;
      subjectCode?: string;
      chapterTitle: string;
      prevConf: string;
      curStab: number;
    } | null = null;
    for (const rev of db.revisions) {
      const hit = (rev.history ?? []).find((h) => inRange(isoDay(h.date, tzOffset), windowStart, windowEnd));
      if (hit) {
        const subj = subjMap.get(rev.subjectId);
        foundRev = {
          date: isoDay(hit.date, tzOffset)!,
          subjectCode: subj?.code,
          chapterTitle: rev.chapterTitle,
          prevConf: hit.confidence,
          curStab: Math.round(rev.fsrs?.stability ?? rev.intervalDays),
        };
        break;
      }
    }
    if (foundRev) {
      echoes.push({
        offsetDays,
        date: foundRev.date,
        subjectCode: foundRev.subjectCode,
        headline: `Revised ${foundRev.chapterTitle}`,
        thenSummary: `Rated ${foundRev.prevConf.toUpperCase()} confidence`,
        nowSummary: `Now at ${foundRev.curStab}d stability`,
      });
      continue;
    }

    // Priority 2: PYQ log near that date
    let foundPyq: OnThisDayEcho | null = null;
    for (const subj of db.subjects) {
      const log = (subj.pyqLogs ?? []).find((l) => inRange(isoDay(l.date, tzOffset), windowStart, windowEnd));
      if (log) {
        foundPyq = {
          offsetDays,
          date: isoDay(log.date, tzOffset)!,
          subjectCode: subj.code,
          headline: `Logged ${log.count} PYQs in ${subj.name}`,
          thenSummary: `${log.correctCount !== undefined ? `${log.correctCount}/${log.count} correct` : `${log.count} attempted`}`,
          nowSummary: `${subj.pyqSolved} total PYQs solved${subj.pyqAccuracyPct ? ` · ${Math.round(subj.pyqAccuracyPct)}% acc` : ''}`,
        };
        break;
      }
    }
    if (foundPyq) {
      echoes.push(foundPyq);
      continue;
    }

    // Priority 3: completed lecture near that date
    let foundLec: OnThisDayEcho | null = null;
    for (const subj of db.subjects) {
      for (const ch of subj.chapters ?? []) {
        const lec = (ch.lectures ?? []).find(
          (l) => l.completed && inRange(isoDay(l.completedAt, tzOffset), windowStart, windowEnd),
        );
        if (lec) {
          const rev = revByChapter.get(ch.id);
          foundLec = {
            offsetDays,
            date: isoDay(lec.completedAt, tzOffset)!,
            subjectCode: subj.code,
            headline: `Finished ${lec.title}`,
            thenSummary: `${subj.code} · ${ch.title}`,
            nowSummary: rev
              ? `FSRS stability: ${Math.round(rev.fsrs?.stability ?? rev.intervalDays)}d`
              : `${ch.lectures.filter((x) => x.completed).length}/${ch.lectures.length} lectures done`,
          };
          break;
        }
      }
      if (foundLec) break;
    }
    if (foundLec) echoes.push(foundLec);
  }

  // Weighted Random Forgotten Topic Roulette
  const candidates: RecallRouletteItem[] = [];
  const enrichedRevs = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  for (const rev of enrichedRevs) {
    const subj = subjMap.get(rev.subjectId);
    candidates.push({
      kind: 'chapter',
      id: `rev:${rev.id}`,
      subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
      subjectName: subj?.name ?? rev.subjectName,
      title: rev.chapterTitle,
      prompt: `60-second recall: Explain the core ideas & trap cases in "${rev.chapterTitle}" (${rev.subjectName}).`,
      answerReveal:
        rev.notes?.trim() ||
        `${rev.actionMethod} · Last rated ${rev.confidence.toUpperCase()} (${rev.daysSinceRevision}d ago).`,
      daysSinceTouched: rev.daysSinceRevision,
      targetTab: 'revision',
      source: 'fallback',
    });
  }

  // Fallback: completed chapters with notes/lectures even if revision queue is empty
  if (candidates.length === 0) {
    for (const subj of db.subjects) {
      for (const ch of subj.chapters ?? []) {
        if (ch.lectures.some((l) => l.completed)) {
          candidates.push({
            kind: 'chapter',
            id: `ch:${ch.id}`,
            subjectCode: subj.code,
            subjectName: subj.name,
            title: ch.title,
            prompt: `Quick check: Recall the 3 key theorems or formulas from "${ch.title}".`,
            answerReveal: ch.notes?.trim() || `${ch.lectures.length} lectures in ${subj.name}.`,
            daysSinceTouched: 0,
            targetTab: 'curriculum',
            source: 'fallback',
          });
        }
      }
    }
  }

  // Sort oldest-first so forgotten items come to the top, skipping excludeId cleanly
  candidates.sort((a, b) => b.daysSinceTouched - a.daysSinceTouched || a.id.localeCompare(b.id));
  let roulette: RecallRouletteItem | null = null;
  if (candidates.length > 0) {
    const pinned = chapterKey ? candidates.find((c) => c.id === chapterKey) : undefined;
    if (pinned) {
      roulette = pinned;
    } else {
      const filtered = excludeId ? candidates.filter((c) => c.id !== excludeId) : candidates;
      const pool = filtered.length > 0 ? filtered : candidates;
      // Rotate deterministically around excludeId index so clicking Shuffle cycles through forgotten topics smoothly
      const prevIdx = excludeId ? candidates.findIndex((c) => c.id === excludeId) : -1;
      if (prevIdx >= 0 && filtered.length > 0) {
        roulette = candidates[(prevIdx + 1) % candidates.length];
      } else {
        roulette = pool[0];
      }
    }
  }

  if (roulette) {
    const deck = db.recallCards?.[roulette.id];
    if (deck && deck.cards.length > 0) {
      const safeIdx =
        typeof cardIndex === 'number' && Number.isFinite(cardIndex) && cardIndex >= 0
          ? Math.floor(cardIndex) % deck.cards.length
          : 0;
      const activeCard = deck.cards[safeIdx];
      const manifestVersion = readPyqIndexManifest().version;
      const currentSeed = buildChapterSeed(db, roulette.id, today, manifestVersion);
      const isOutdated = currentSeed ? currentSeed.seedHash !== deck.seedHash : false;
      roulette = {
        ...roulette,
        prompt: activeCard.question,
        answerReveal: activeCard.answer,
        source: 'gemini',
        activeCard,
        deckSize: deck.cards.length,
        deckIndex: safeIdx,
        isOutdated,
      };
    }
  }

  return {
    today,
    earliestActivityDate,
    daysTracked,
    echoes,
    roulette,
  };
}
