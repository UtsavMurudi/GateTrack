import type { AppDatabase, StatsPosterResponse, StatsPosterScope } from '../types.js';
import { buildActivityHeatmap } from './activity.js';
import { isoDay } from './dateUtils.js';
import { computeOverallMastery } from './mastery.js';
import {
  CONFIDENCE_SCORE,
  WEEKDAYS_MON_FIRST,
  gatherUnifiedSessions,
  longestStreakInSet,
  mondayFirstWeekdayIndex,
  periodBounds,
  periodKeyForDate,
} from './highlightsShared.js';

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
  const useLectureFallback = sessions.length === 0;

  let totalMinutes = 0;
  for (const s of sessions) {
    totalMinutes += s.durationMinutes;
    const wi = mondayFirstWeekdayIndex(s.date);
    weekdayAgg[wi].minutes += s.durationMinutes;
    weekdayAgg[wi].actions += 1;
    if (s.subjectId) {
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
          if (useLectureFallback) {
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
      if ((log.count || 0) <= 0) continue;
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
      if (scope === 'all' || within(d)) {
        revisions += 1;
        if (d) {
          activeDates.add(d);
          weekdayAgg[mondayFirstWeekdayIndex(d)].actions += 1;
        }
      }
    }
  }

  const isMockKind = (kind: string) =>
    kind === 'regular_mock' || kind === 'custom_mock' || kind === 'subject_test';
  const scopedCompletedMocks = (db.gateGrindSnapshot?.tests ?? []).filter((t) => {
    if (t.status !== 'completed' || !isMockKind(t.kind)) return false;
    if (scope === 'all') return true;
    const d = isoDay(t.dateHint, tzOffset);
    return within(d);
  });
  const mocksCompleted = scopedCompletedMocks.length;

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
  const completedWithScore = scopedCompletedMocks.filter(
    (t) => typeof t.score === 'number',
  );
  const withMaxScore = completedWithScore.filter((t) => typeof t.maxScore === 'number' && t.maxScore > 0);
  const bestMockPool = withMaxScore.length > 0 ? withMaxScore : completedWithScore;
  const bestMock = bestMockPool.sort((a, b) => {
    if (withMaxScore.length > 0) {
      const pctDiff = (b.score ?? 0) / (b.maxScore ?? 1) - (a.score ?? 0) / (a.maxScore ?? 1);
      if (pctDiff !== 0) return pctDiff;
    }
    return (b.score ?? 0) - (a.score ?? 0);
  })[0];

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
