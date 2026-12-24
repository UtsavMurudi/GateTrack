import type {
  ActivityHeatmapDay,
  AppDatabase,
  DoneListItem,
  FlexStreakSummary,
  NextWinMilestone,
} from '../types.js';
import { addDays, sortRevisionsByUrgency } from './spacedRepetition.js';

function isoDay(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  return m ? m[1] : null;
}

interface DayBucket {
  lecturesDone: number;
  dppsDone: number;
  pyqsSolved: number;
  revisionsDone: number;
  blocksDone: number;
  ticktickMinutes: number;
}

function emptyBucket(): DayBucket {
  return {
    lecturesDone: 0,
    dppsDone: 0,
    pyqsSolved: 0,
    revisionsDone: 0,
    blocksDone: 0,
    ticktickMinutes: 0,
  };
}

function collectDailyBuckets(db: AppDatabase): Map<string, DayBucket> {
  const map = new Map<string, DayBucket>();
  const get = (date: string): DayBucket => {
    let b = map.get(date);
    if (!b) {
      b = emptyBucket();
      map.set(date, b);
    }
    return b;
  };

  for (const subj of db.subjects) {
    for (const ch of subj.chapters) {
      for (const lec of ch.lectures) {
        if (lec.completed) {
          const d = isoDay(lec.completedAt);
          if (d) get(d).lecturesDone += 1;
        }
      }
    }
    for (const dpp of subj.dpps) {
      if (dpp.completed) {
        const d = isoDay(dpp.completedAt);
        if (d) get(d).dppsDone += 1;
      }
    }
    for (const log of subj.pyqLogs) {
      const d = isoDay(log.date);
      if (d && log.count > 0) get(d).pyqsSolved += log.count;
    }
  }

  for (const rev of db.revisions) {
    for (const h of rev.history) {
      const d = isoDay(h.date);
      if (d) get(d).revisionsDone += 1;
    }
  }

  for (const plan of Object.values(db.timetable)) {
    for (const blk of plan.blocks) {
      if (blk.status === 'completed') {
        const d = isoDay(blk.completedAt) ?? isoDay(plan.date);
        if (d) get(d).blocksDone += 1;
      }
    }
  }

  for (const sess of db.ticktickCache.sessions) {
    if (sess.type !== 1) continue;
    const d = isoDay(sess.date);
    if (d && sess.durationMinutes > 0) {
      get(d).ticktickMinutes += Math.round(sess.durationMinutes);
    }
  }

  return map;
}

function dayActivityScore(b: DayBucket): number {
  return (
    b.lecturesDone * 2 +
    b.dppsDone * 2 +
    b.revisionsDone * 2 +
    Math.min(4, Math.ceil(b.pyqsSolved / 5)) +
    b.blocksDone +
    Math.floor(b.ticktickMinutes / 30)
  );
}

function levelFromScore(score: number, isActive: boolean): 0 | 1 | 2 | 3 | 4 {
  if (!isActive || score <= 0) return 0;
  if (score <= 2) return 1;
  if (score <= 5) return 2;
  if (score <= 9) return 3;
  return 4;
}

export function buildActivityHeatmap(
  db: AppDatabase,
  today: string,
  days = 112,
): ActivityHeatmapDay[] {
  const safeDays = Math.max(7, Math.min(365, Math.round(days)));
  const buckets = collectDailyBuckets(db);
  const restSet = new Set(db.settings.plannedRestDays ?? []);
  const minTt = Math.max(1, db.settings.flexStreakMinTickTickMinutes ?? 15);
  const start = addDays(today, -(safeDays - 1));
  const out: ActivityHeatmapDay[] = [];

  for (let i = 0; i < safeDays; i += 1) {
    const date = addDays(start, i);
    const b = buckets.get(date) ?? emptyBucket();
    const isActive =
      b.lecturesDone > 0 ||
      b.dppsDone > 0 ||
      b.pyqsSolved > 0 ||
      b.revisionsDone > 0 ||
      b.blocksDone > 0 ||
      b.ticktickMinutes >= minTt;
    const score = dayActivityScore(b);
    out.push({
      date,
      level: levelFromScore(score, isActive),
      score,
      isActive,
      isRestDay: restSet.has(date),
      isToday: date === today,
      ...b,
    });
  }
  return out;
}

export function computeFlexStreak(
  db: AppDatabase,
  today: string,
  heatmap?: ActivityHeatmapDay[],
): FlexStreakSummary {
  const target = Math.max(1, Math.min(7, Math.round(db.settings.flexStreakTargetDays ?? 5)));
  const days = heatmap ?? buildActivityHeatmap(db, today, 112);
  const last7 = days.slice(-7);
  const activeDaysIn7 = last7.filter((d) => d.isActive).length;
  const plannedRestDaysIn7 = last7.filter((d) => d.isRestDay && !d.isActive).length;
  const creditedDaysIn7 = Math.min(7, activeDaysIn7 + plannedRestDaysIn7);
  const goalMetThisWeek = creditedDaysIn7 >= target;

  // Count consecutive rolling 7-day windows ending on today meeting the target.
  let consecutiveWeeks = 0;
  for (let end = days.length; end >= 7; end -= 7) {
    const win = days.slice(end - 7, end);
    const active = win.filter((d) => d.isActive).length;
    const rest = win.filter((d) => d.isRestDay && !d.isActive).length;
    if (Math.min(7, active + rest) >= target) {
      consecutiveWeeks += 1;
    } else {
      break;
    }
  }

  const todayCell = days[days.length - 1];
  return {
    targetDaysPerWeek: target,
    activeDaysIn7,
    plannedRestDaysIn7,
    creditedDaysIn7,
    goalMetThisWeek,
    consecutiveWeeks,
    totalActiveDays: days.filter((d) => d.isActive).length,
    todayIsRestDay: Boolean(todayCell?.isRestDay),
    todayIsActive: Boolean(todayCell?.isActive),
  };
}

export function buildDoneList(db: AppDatabase, date: string): DoneListItem[] {
  const items: DoneListItem[] = [];
  const seenLectureIds = new Set<string>();
  const seenDppIds = new Set<string>();

  const plan = db.timetable[date];
  if (plan) {
    for (const blk of plan.blocks) {
      if (blk.status !== 'completed') continue;
      if (blk.lectureId) seenLectureIds.add(blk.lectureId);
      if (blk.dppId) seenDppIds.add(blk.dppId);
      items.push({
        id: `blk-${blk.id}`,
        kind: 'block',
        title: blk.title,
        subjectCode: blk.subjectCode,
        minutes: blk.actualMinutes ?? blk.plannedMinutes,
        detail: `${blk.type.toUpperCase()} block`,
      });
    }
  }

  for (const subj of db.subjects) {
    for (const ch of subj.chapters) {
      for (const lec of ch.lectures) {
        if (!lec.completed || seenLectureIds.has(lec.id)) continue;
        if (isoDay(lec.completedAt) !== date) continue;
        items.push({
          id: `lec-${lec.id}`,
          kind: 'lecture',
          title: lec.title,
          subjectCode: subj.code,
          minutes: lec.actualMinutes ?? lec.durationMinutes,
          detail: ch.title,
        });
      }
    }
    for (const dpp of subj.dpps) {
      if (!dpp.completed || seenDppIds.has(dpp.id)) continue;
      if (isoDay(dpp.completedAt) !== date) continue;
      items.push({
        id: `dpp-${dpp.id}`,
        kind: 'dpp',
        title: dpp.title,
        subjectCode: subj.code,
        minutes: dpp.actualMinutes ?? dpp.estimatedMinutes,
        detail: dpp.questionCount ? `${dpp.questionCount} Qs` : undefined,
      });
    }
    for (const log of subj.pyqLogs) {
      if (isoDay(log.date) !== date || log.count <= 0) continue;
      items.push({
        id: `pyq-${log.id}`,
        kind: 'pyq',
        title: `${log.count} PYQ${log.count === 1 ? '' : 's'} solved`,
        subjectCode: subj.code,
        minutes: log.minutesSpent,
        detail:
          log.correctCount !== undefined
            ? `${log.correctCount}/${log.count} correct`
            : log.note,
      });
    }
  }

  for (const rev of db.revisions) {
    const subj = db.subjects.find((s) => s.id === rev.subjectId);
    for (let i = 0; i < rev.history.length; i += 1) {
      const h = rev.history[i];
      if (isoDay(h.date) !== date) continue;
      items.push({
        id: `rev-${rev.id}-${i}`,
        kind: 'revision',
        title: `Revised ${rev.chapterTitle}`,
        subjectCode: subj?.code,
        detail: `${h.confidence.toUpperCase()} · next ${h.nextIntervalDays}d`,
      });
    }
  }

  for (const sess of db.ticktickCache.sessions) {
    if (sess.type !== 1 || isoDay(sess.date) !== date || sess.durationMinutes <= 0) continue;
    const subj = sess.subjectId ? db.subjects.find((s) => s.id === sess.subjectId) : undefined;
    items.push({
      id: `tt-${sess.id}`,
      kind: 'ticktick',
      title: sess.taskTitle || sess.title || 'Stopwatch session',
      subjectCode: subj?.code,
      minutes: Math.round(sess.durationMinutes),
      detail: 'TickTick stopwatch',
    });
  }

  return items;
}

export function computeNextNearestWins(
  db: AppDatabase,
  today: string,
  limit = 3,
): NextWinMilestone[] {
  const candidates: NextWinMilestone[] = [];
  const activeSet = new Set(db.settings.activeSubjectIds ?? []);

  for (const subj of db.subjects) {
    // Nearest incomplete chapter
    for (const ch of subj.chapters) {
      const total = ch.lectures.length;
      if (total === 0) continue;
      const done = ch.lectures.filter((l) => l.completed).length;
      const remaining = total - done;
      if (remaining > 0 && done > 0) {
        candidates.push({
          id: `ch-${ch.id}`,
          subjectId: subj.id,
          subjectCode: subj.code,
          title: `Finish "${ch.title}"`,
          remaining,
          total,
          pct: Math.round((done / total) * 100),
          unit: remaining === 1 ? 'lecture' : 'lectures',
          targetTab: 'curriculum',
        });
      }
    }

    // Subject lectures close to completion
    const totalLec = subj.chapters.reduce((s, c) => s + c.lectures.length, 0);
    const doneLec = subj.chapters.reduce(
      (s, c) => s + c.lectures.filter((l) => l.completed).length,
      0,
    );
    if (totalLec > 0 && doneLec < totalLec && (doneLec > 0 || activeSet.has(subj.id))) {
      candidates.push({
        id: `subj-lec-${subj.id}`,
        subjectId: subj.id,
        subjectCode: subj.code,
        title: `Complete ${subj.code} lectures`,
        remaining: totalLec - doneLec,
        total: totalLec,
        pct: Math.round((doneLec / totalLec) * 100),
        unit: totalLec - doneLec === 1 ? 'lecture' : 'lectures',
        targetTab: 'curriculum',
      });
    }

    // DPPs remaining for subject
    const totalDpp = subj.dpps.length;
    const doneDpp = subj.dpps.filter((d) => d.completed).length;
    if (totalDpp > 0 && doneDpp < totalDpp && (doneDpp > 0 || activeSet.has(subj.id))) {
      candidates.push({
        id: `subj-dpp-${subj.id}`,
        subjectId: subj.id,
        subjectCode: subj.code,
        title: `Clear ${subj.code} DPPs`,
        remaining: totalDpp - doneDpp,
        total: totalDpp,
        pct: Math.round((doneDpp / totalDpp) * 100),
        unit: totalDpp - doneDpp === 1 ? 'DPP' : 'DPPs',
        targetTab: 'curriculum',
      });
    }

    // PYQ next round milestone (25, 50, 100, or full target)
    if (subj.pyqTarget > 0 && subj.pyqSolved < subj.pyqTarget && subj.pyqSolved > 0) {
      const nextStep = Math.min(subj.pyqTarget, Math.ceil((subj.pyqSolved + 1) / 25) * 25);
      const rem = nextStep - subj.pyqSolved;
      if (rem > 0) {
        candidates.push({
          id: `subj-pyq-${subj.id}`,
          subjectId: subj.id,
          subjectCode: subj.code,
          title: `Hit ${nextStep} ${subj.code} PYQs`,
          remaining: rem,
          total: nextStep,
          pct: Math.round((subj.pyqSolved / nextStep) * 100),
          unit: rem === 1 ? 'PYQ' : 'PYQs',
          targetTab: 'pyq',
        });
      }
    }
  }

  // Due revision queue clearance
  const dueRevs = sortRevisionsByUrgency(db.revisions, today).filter((r) => r.isDue);
  if (dueRevs.length > 0 && db.revisions.length > 0) {
    const doneToday = db.revisions.length - dueRevs.length;
    candidates.push({
      id: 'rev-clear',
      title: 'Clear due Revision Queue',
      remaining: dueRevs.length,
      total: db.revisions.length,
      pct: Math.round((doneToday / db.revisions.length) * 100),
      unit: dueRevs.length === 1 ? 'chapter' : 'chapters',
      targetTab: 'revision',
    });
  }

  // Sort by highest completion %, then fewest remaining items.
  return candidates
    .sort((a, b) => b.pct - a.pct || a.remaining - b.remaining || a.title.localeCompare(b.title))
    .slice(0, limit);
}
