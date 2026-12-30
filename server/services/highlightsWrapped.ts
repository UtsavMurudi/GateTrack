import type { AppDatabase, WrappedPeriod, WrappedSummary } from '../types.js';
import { isoDay } from './dateUtils.js';
import { diffDays } from './spacedRepetition.js';
import {
  MONTH_SHORT,
  collectAllActivityDates,
  formatProseLabel,
  gatherUnifiedSessions,
  inRange,
  longestStreakInSet,
  parseLocalHourMinute,
  periodBounds,
  periodKeyForDate,
} from './highlightsShared.js';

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
  const fallbackMinutesByDate = new Map<string, number>();

  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (!lec.completed) continue;
        const d = isoDay(lec.completedAt, tzOffset);
        if (!inRange(d, start, end)) continue;
        totalLectures += 1;
        activeDatesInPeriod.add(d!);
        const lecMins = lec.actualMinutes ?? lec.durationMinutes ?? 0;
        if (totalMinutes === 0) {
          fallbackMinutesByDate.set(d!, (fallbackMinutesByDate.get(d!) ?? 0) + lecMins);
        }
        const a = ensureAgg(subj.id);
        if (a) {
          a.lecturesDone += 1;
          if (totalMinutes === 0) {
            a.minutes += lecMins;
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
      if ((log.count || 0) <= 0) continue;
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
    const allHistory = rev.history ?? [];
    const lastGlobalIdx = allHistory.indexOf(last);
    const nextAfterPeriod =
      lastGlobalIdx !== -1 && lastGlobalIdx < allHistory.length - 1
        ? allHistory[lastGlobalIdx + 1]
        : undefined;
    const curStab = nextAfterPeriod
      ? (nextAfterPeriod.prevFsrs?.stability ?? last.nextIntervalDays ?? prevStab)
      : (rev.fsrs?.stability ?? last.nextIntervalDays ?? prevStab);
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
  if (totalMinutes > 0) {
    for (const s of sessions) {
      minutesByDate.set(s.date, (minutesByDate.get(s.date) ?? 0) + s.durationMinutes);
    }
  } else {
    for (const [d, mins] of fallbackMinutesByDate) {
      minutesByDate.set(d, mins);
    }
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
  for (const rev of db.revisions) {
    for (const h of rev.history ?? []) {
      const d = isoDay(h.date, tzOffset);
      if (d && inRange(d, start, end)) {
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
