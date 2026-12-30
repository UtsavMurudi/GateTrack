import type {
  ActivityHeatmapDay,
  AppDatabase,
  DoneListItem,
  NextWinMilestone,
} from '../types.js';
import { sortRevisionsByUrgency } from './spacedRepetition.js';
import { addDays, diffDays, isoDay } from './dateUtils.js';

interface DayBucket {
  lecturesDone: number;
  dppsDone: number;
  pyqsSolved: number;
  revisionsDone: number;
  blocksDone: number;
  planBlocksDone: number;
  plannedBlocks: number;
  missedBlocks: number;
  dayClosed: boolean;
  ticktickMinutes: number;
  stopwatchMinutes: number;
  scheduledLectureIds: Set<string>;
  scheduledDppIds: Set<string>;
  scheduledRevisionIds: Set<string>;
  extraUnits: number;
}

function emptyBucket(): DayBucket {
  return {
    lecturesDone: 0,
    dppsDone: 0,
    pyqsSolved: 0,
    revisionsDone: 0,
    blocksDone: 0,
    planBlocksDone: 0,
    plannedBlocks: 0,
    missedBlocks: 0,
    dayClosed: false,
    ticktickMinutes: 0,
    stopwatchMinutes: 0,
    scheduledLectureIds: new Set(),
    scheduledDppIds: new Set(),
    scheduledRevisionIds: new Set(),
    extraUnits: 0,
  };
}

function collectDailyBuckets(db: AppDatabase, tzOffset: string): Map<string, DayBucket> {
  const map = new Map<string, DayBucket>();
  const get = (date: string): DayBucket => {
    let b = map.get(date);
    if (!b) {
      b = emptyBucket();
      map.set(date, b);
    }
    return b;
  };

  // Index timetable plans first so we know which items belonged to each day's baseline plan.
  for (const plan of Object.values(db.timetable)) {
    if (!plan || !Array.isArray(plan.blocks)) continue;
    const planDay = isoDay(plan.date, tzOffset);
    if (planDay && plan.closed) {
      get(planDay).dayClosed = true;
    }
    if (planDay) {
      const bucket = get(planDay);
      for (const blk of plan.blocks) {
        bucket.plannedBlocks += 1;
        if (blk.lectureId) bucket.scheduledLectureIds.add(blk.lectureId);
        if (blk.dppId) bucket.scheduledDppIds.add(blk.dppId);
        if (blk.revisionId) bucket.scheduledRevisionIds.add(blk.revisionId);
      }
    }
    for (const blk of plan.blocks) {
      if (blk.status === 'completed') {
        if (planDay) get(planDay).planBlocksDone += 1;
        const d = isoDay(blk.completedAt, tzOffset) ?? planDay;
        if (d) get(d).blocksDone += 1;
      } else if (planDay) {
        get(planDay).missedBlocks += 1;
      }
    }
  }

  for (const subj of db.subjects) {
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (lec.completed) {
          const d = isoDay(lec.completedAt, tzOffset);
          if (d) {
            const bucket = get(d);
            bucket.lecturesDone += 1;
            if (!bucket.scheduledLectureIds.has(lec.id)) {
              bucket.extraUnits += 1;
            }
          }
        }
      }
    }
    for (const dpp of subj.dpps ?? []) {
      if (dpp.completed) {
        const d = isoDay(dpp.completedAt, tzOffset);
        if (d) {
          const bucket = get(d);
          bucket.dppsDone += 1;
          if (!bucket.scheduledDppIds.has(dpp.id)) {
            bucket.extraUnits += 1;
          }
        }
      }
    }
    for (const log of subj.pyqLogs ?? []) {
      const d = isoDay(log.date, tzOffset);
      if (d && log.count > 0) get(d).pyqsSolved += log.count;
    }
  }

  for (const rev of db.revisions) {
    for (const h of rev.history ?? []) {
      const d = isoDay(h.date, tzOffset);
      if (d) {
        const bucket = get(d);
        bucket.revisionsDone += 1;
        if (!bucket.scheduledRevisionIds.has(rev.id)) {
          bucket.extraUnits += 1;
        }
      }
    }
  }

  for (const sess of db.ticktickCache.sessions) {
    if (sess.type !== 1) continue;
    const d = isoDay(sess.date, tzOffset);
    if (d && sess.durationMinutes > 0) {
      get(d).ticktickMinutes += Math.round(sess.durationMinutes);
    }
  }

  for (const sess of db.studySessions ?? []) {
    const d = isoDay(sess.date || sess.startTime, tzOffset);
    if (d && sess.durationMinutes > 0) {
      get(d).stopwatchMinutes += Math.round(sess.durationMinutes);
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
    Math.floor((b.ticktickMinutes + b.stopwatchMinutes) / 30)
  );
}

function classifyDayTier(
  b: DayBucket,
  isActive: boolean,
): {
  level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  tier: 'empty' | 'partial' | 'baseline' | 'plus1' | 'plus2' | 'plus3' | 'plus4' | 'plus5';
  overCount: number;
} {
  if (!isActive) return { level: 0, tier: 'empty', overCount: 0 };

  // When a scheduled plan exists for this day, anchor baseline strictly to finishing the plan.
  if (b.plannedBlocks > 0) {
    if (b.missedBlocks > 0 || b.planBlocksDone < b.plannedBlocks) {
      return { level: 1, tier: 'partial', overCount: 0 };
    }
    const over = b.extraUnits;
    if (over >= 5) return { level: 7, tier: 'plus5', overCount: over };
    if (over === 4) return { level: 6, tier: 'plus4', overCount: 4 };
    if (over === 3) return { level: 5, tier: 'plus3', overCount: 3 };
    if (over === 2) return { level: 4, tier: 'plus2', overCount: 2 };
    if (over === 1) return { level: 3, tier: 'plus1', overCount: 1 };
    return { level: 2, tier: 'baseline', overCount: 0 };
  }

  // Fallback for days without a timetable plan: 1 unit = baseline, 2 = +1, ..., 6+ = +5+.
  const units = b.lecturesDone + b.dppsDone + b.revisionsDone;
  if (units >= 6) return { level: 7, tier: 'plus5', overCount: units - 1 };
  if (units === 5) return { level: 6, tier: 'plus4', overCount: 4 };
  if (units === 4) return { level: 5, tier: 'plus3', overCount: 3 };
  if (units === 3) return { level: 4, tier: 'plus2', overCount: 2 };
  if (units === 2) return { level: 3, tier: 'plus1', overCount: 1 };
  if (units === 1) return { level: 2, tier: 'baseline', overCount: 0 };
  return { level: 1, tier: 'partial', overCount: 0 };
}

function buildActivityHeatmapRange(
  db: AppDatabase,
  today: string,
  start: string,
  end: string,
  tzOffset = db.settings.timezoneOffset,
): ActivityHeatmapDay[] {
  const totalDays = diffDays(start, end) + 1;
  if (totalDays <= 0) return [];
  const buckets = collectDailyBuckets(db, tzOffset);
  const minTt = 15;
  const out: ActivityHeatmapDay[] = [];

  for (let i = 0; i < totalDays; i += 1) {
    const date = addDays(start, i);
    const b = buckets.get(date) ?? emptyBucket();
    const isFuture = date > today;
    const isActive =
      !isFuture &&
      (b.lecturesDone > 0 ||
        b.dppsDone > 0 ||
        b.pyqsSolved > 0 ||
        b.revisionsDone > 0 ||
        b.blocksDone > 0 ||
        b.ticktickMinutes >= minTt ||
        b.stopwatchMinutes >= minTt);
    const score = isFuture ? 0 : dayActivityScore(b);
    const isPastDay = date < today;
    // Mark penalty red when a past day OR a closed today still had incomplete scheduled blocks.
    const isPenalty = !isFuture && b.missedBlocks > 0 && (isPastDay || b.dayClosed);
    const { level, tier, overCount } = classifyDayTier(b, isActive);
    out.push({
      date,
      level,
      tier,
      extraUnits: overCount,
      plannedBlocks: b.plannedBlocks,
      score,
      isActive,
      isPenalty,
      missedBlocks: isFuture ? 0 : b.missedBlocks,
      isToday: date === today,
      ...(isFuture ? { isFuture: true } : {}),
      lecturesDone: isFuture ? 0 : b.lecturesDone,
      dppsDone: isFuture ? 0 : b.dppsDone,
      pyqsSolved: isFuture ? 0 : b.pyqsSolved,
      revisionsDone: isFuture ? 0 : b.revisionsDone,
      blocksDone: isFuture ? 0 : b.blocksDone,
      ticktickMinutes: isFuture ? 0 : b.ticktickMinutes,
      stopwatchMinutes: isFuture ? 0 : b.stopwatchMinutes,
    });
  }
  return out;
}

export function buildActivityHeatmap(
  db: AppDatabase,
  today: string,
  days = 112,
  tzOffset = db.settings.timezoneOffset,
): ActivityHeatmapDay[] {
  const safeDays = Math.max(7, Math.min(365, Math.round(days)));
  const start = addDays(today, -(safeDays - 1));
  return buildActivityHeatmapRange(db, today, start, today, tzOffset);
}

/**
 * Builds a calendar-year heatmap (Jan 1 through Dec 31, inclusive) so each new year
 * resets with January 1 anchored on the left edge (366 days in leap years such as 2028).
 */
export function buildYearActivityHeatmap(
  db: AppDatabase,
  today: string,
  tzOffset = db.settings.timezoneOffset,
  year = Number(today.slice(0, 4)),
): ActivityHeatmapDay[] {
  const safeYear =
    Number.isInteger(year) && year >= 1970 && year <= 9999 ? year : Number(today.slice(0, 4));
  return buildActivityHeatmapRange(db, today, `${safeYear}-01-01`, `${safeYear}-12-31`, tzOffset);
}

export function buildDoneList(
  db: AppDatabase,
  date: string,
  tzOffset = db.settings.timezoneOffset,
): DoneListItem[] {
  const items: DoneListItem[] = [];
  const seenLectureIds = new Set<string>();
  const seenDppIds = new Set<string>();
  const seenRevisionIds = new Set<string>();

  const plan = db.timetable[date];
  if (plan && Array.isArray(plan.blocks)) {
    for (const blk of plan.blocks) {
      if (blk.status !== 'completed') continue;
      if (blk.lectureId) seenLectureIds.add(blk.lectureId);
      if (blk.dppId) seenDppIds.add(blk.dppId);
      if (blk.revisionId) seenRevisionIds.add(blk.revisionId);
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
    for (const ch of subj.chapters ?? []) {
      for (const lec of ch.lectures ?? []) {
        if (!lec.completed || seenLectureIds.has(lec.id)) continue;
        if (isoDay(lec.completedAt, tzOffset) !== date) continue;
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
    for (const dpp of subj.dpps ?? []) {
      if (!dpp.completed || seenDppIds.has(dpp.id)) continue;
      if (isoDay(dpp.completedAt, tzOffset) !== date) continue;
      items.push({
        id: `dpp-${dpp.id}`,
        kind: 'dpp',
        title: dpp.title,
        subjectCode: subj.code,
        minutes: dpp.actualMinutes ?? dpp.estimatedMinutes,
        detail: dpp.questionCount ? `${dpp.questionCount} Qs` : undefined,
      });
    }
    for (const log of subj.pyqLogs ?? []) {
      if (isoDay(log.date, tzOffset) !== date || log.count <= 0) continue;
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

  const subjById = new Map(db.subjects.map((s) => [s.id, s]));

  for (const rev of db.revisions) {
    if (seenRevisionIds.has(rev.id)) continue;
    const subj = subjById.get(rev.subjectId);
    for (let i = 0; i < (rev.history ?? []).length; i += 1) {
      const h = rev.history[i];
      if (isoDay(h.date, tzOffset) !== date) continue;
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
    if (sess.type !== 1 || isoDay(sess.date, tzOffset) !== date || sess.durationMinutes <= 0) continue;
    const subj = sess.subjectId ? subjById.get(sess.subjectId) : undefined;
    items.push({
      id: `tt-${sess.id}`,
      kind: 'ticktick',
      title: sess.taskTitle || sess.title || 'Stopwatch session',
      subjectCode: subj?.code,
      minutes: Math.round(sess.durationMinutes),
      detail: 'TickTick stopwatch',
    });
  }

  for (const sess of db.studySessions ?? []) {
    if (isoDay(sess.date || sess.startTime, tzOffset) !== date || sess.durationMinutes <= 0) continue;
    const subj = sess.subjectId ? subjById.get(sess.subjectId) : undefined;
    items.push({
      id: `sw-${sess.id}`,
      kind: 'stopwatch',
      title: sess.title || 'Stopwatch session',
      subjectCode: sess.subjectCode ?? subj?.code,
      minutes: Math.round(sess.durationMinutes),
      detail: 'Built-in stopwatch',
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
  const dueRevs = sortRevisionsByUrgency(
    db.revisions,
    today,
    db.settings.srDesiredRetention,
  ).filter((r) => r.isDue);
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
