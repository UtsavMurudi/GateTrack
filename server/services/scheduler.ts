import type {
  AppDatabase,
  AppSettings,
  BlockType,
  CloseDayRequest,
  CloseDayResult,
  CountdownInfo,
  DayPlan,
  GoalSummary,
  PrepPhase,
  ReopenDayResult,
  ScheduledBlock,
  Subject,
  SubjectGoalStatus,
  TimetableGoal,
} from '../types.js';
import { normalizeText } from './subjectMatch.js';
import { addDays, diffDays, maybeAutoAddChapterToRevision, sortRevisionsByUrgency } from './spacedRepetition.js';

export const MIN_PACE_FACTOR = 0.4;
export const MAX_PACE_FACTOR = 2.5;
export const DEFAULT_EWMA_ALPHA = 0.35;

export function clampPaceFactor(factor: number): number {
  if (!Number.isFinite(factor)) return 1.0;
  return Math.round(Math.max(MIN_PACE_FACTOR, Math.min(MAX_PACE_FACTOR, factor)) * 1000) / 1000;
}

export function computeEwma(
  prevEwma: number,
  dailyFactor: number,
  alpha: number = DEFAULT_EWMA_ALPHA,
): number {
  const safeAlpha = Math.max(0.05, Math.min(0.95, alpha));
  const clampedDaily = clampPaceFactor(dailyFactor);
  const clampedPrev = clampPaceFactor(prevEwma);
  return clampPaceFactor((1 - safeAlpha) * clampedPrev + safeAlpha * clampedDaily);
}

export function isWeekend(dateStr: string): boolean {
  const [y, m, d] = dateStr.split('-').map(Number);
  const day = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay();
  return day === 0 || day === 6;
}

export function getCapacityForDate(dateStr: string, settings: AppSettings): number {
  return isWeekend(dateStr)
    ? Math.max(30, settings.weekendCapacityMinutes)
    : Math.max(30, settings.weekdayCapacityMinutes);
}

export const DEFAULT_TIMETABLE_GOAL: TimetableGoal = {
  mode: 'hours_per_day',
  includeDpps: true,
  includePyqs: false,
  includeRevisions: true,
};

export function getEffectiveGoal(settings: AppSettings): TimetableGoal {
  const g = settings.timetableGoal;
  return {
    mode:
      g?.mode === 'active_in_days' || g?.mode === 'syllabus_in_days'
        ? g.mode
        : 'hours_per_day',
    targetDate: g?.targetDate,
    includeDpps: g?.includeDpps !== false,
    includePyqs: Boolean(g?.includePyqs),
    includeRevisions: g?.includeRevisions !== false,
  };
}

function getEffectiveSubjectTargetDate(
  subjectId: string,
  settings: AppSettings,
  goal: TimetableGoal,
): string | undefined {
  const perSubject = settings.subjectTargetDates?.[subjectId];
  if (perSubject && /^\d{4}-\d{2}-\d{2}$/.test(perSubject)) return perSubject;
  if (goal.mode === 'active_in_days' && goal.targetDate && /^\d{4}-\d{2}-\d{2}$/.test(goal.targetDate)) {
    return goal.targetDate;
  }
  return undefined;
}

interface CandidateTask {
  key: string;
  block: Omit<ScheduledBlock, 'id' | 'order' | 'status' | 'locked' | 'adjustedMinutes'>;
  adjustedMinutes: number;
  priority: number; // lower = earlier
  seq: number;
}

/**
 * Builds the ordered task stream for one subject:
 *   Chapter 1 lectures -> Chapter 1 linked DPPs -> Chapter 2 lectures -> ...
 *   -> unlinked DPPs -> PYQ sets (only when includePyqs is enabled).
 */
function buildSubjectTaskStream(
  subject: Subject,
  goal: TimetableGoal,
  settings: AppSettings,
  paceFactor: number,
  excludeKeys: Set<string>,
  seqStart: number,
): { items: CandidateTask[]; nextSeq: number; remainingLectures: number; remainingDpps: number; remainingPyqs: number; remainingMinutes: number; remainingAdjustedMinutes: number } {
  const items: CandidateTask[] = [];
  let seq = seqStart;
  let remainingLectures = 0;
  let remainingDpps = 0;
  let remainingMinutes = 0;
  let remainingAdjustedMinutes = 0;

  const sortedChapters = [...subject.chapters].sort((a, b) => a.order - b.order);
  const usedDppIds = new Set<string>();

  const findChapterDpps = (chId: string, chTitle: string) => {
    if (!goal.includeDpps) return [];
    const normTitle = normalizeText(chTitle);
    return subject.dpps.filter((d) => {
      if (d.completed || usedDppIds.has(d.id)) return false;
      if (d.chapterId && d.chapterId === chId) return true;
      if (!d.chapterId && d.chapterTag && normalizeText(d.chapterTag) === normTitle) return true;
      return false;
    });
  };

  for (const ch of sortedChapters) {
    const sortedLectures = [...ch.lectures].sort((a, b) => a.order - b.order);
    for (const lec of sortedLectures) {
      if (lec.completed) continue;
      remainingLectures += 1;
      const planned = Math.max(5, lec.durationMinutes || 90);
      const adjusted = Math.max(5, Math.round(planned * paceFactor));
      remainingMinutes += planned;
      remainingAdjustedMinutes += adjusted;
      const key = `lecture:${lec.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'lecture',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          chapterId: ch.id,
          lectureId: lec.id,
          title: lec.title,
          plannedMinutes: planned,
          meta: ch.title,
        },
        adjustedMinutes: adjusted,
        priority: 2,
        seq: seq++,
      });
    }

    // Slot each chapter's DPP(s) right after the last lecture of that chapter.
    const chDpps = findChapterDpps(ch.id, ch.title);
    for (const dpp of chDpps) {
      usedDppIds.add(dpp.id);
      remainingDpps += 1;
      const planned = Math.max(15, dpp.estimatedMinutes || settings.dppDefaultMinutes || 45);
      remainingMinutes += planned;
      remainingAdjustedMinutes += planned;
      const key = `dpp:${dpp.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'dpp',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          chapterId: dpp.chapterId ?? ch.id,
          dppId: dpp.id,
          title: dpp.title,
          plannedMinutes: planned,
          meta: dpp.chapterTag || (dpp.questionCount ? `${dpp.questionCount} Qs` : 'DPP'),
        },
        adjustedMinutes: planned,
        priority: 2,
        seq: seq++,
      });
    }
  }

  // Unlinked DPPs follow after all chapters.
  if (goal.includeDpps) {
    for (const dpp of subject.dpps) {
      if (dpp.completed || usedDppIds.has(dpp.id)) continue;
      remainingDpps += 1;
      const planned = Math.max(15, dpp.estimatedMinutes || settings.dppDefaultMinutes || 45);
      remainingMinutes += planned;
      remainingAdjustedMinutes += planned;
      const key = `dpp:${dpp.id}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'dpp',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          chapterId: dpp.chapterId,
          dppId: dpp.id,
          title: dpp.title,
          plannedMinutes: planned,
          meta: dpp.chapterTag || (dpp.questionCount ? `${dpp.questionCount} Qs` : 'DPP'),
        },
        adjustedMinutes: planned,
        priority: 3,
        seq: seq++,
      });
    }
  }

  // PYQ sets follow after chapters & DPPs only when includePyqs is enabled.
  const pyqRemaining = Math.max(0, (subject.pyqTarget || 0) - (subject.pyqSolved || 0));
  const remainingPyqs = goal.includePyqs ? pyqRemaining : 0;
  if (goal.includePyqs && pyqRemaining > 0) {
    const pyqBlockMin = Math.max(20, settings.pyqBlockMinutes || 60);
    const totalPyqBlocks = Math.ceil(pyqRemaining / 15);
    const totalPyqMinutes = totalPyqBlocks * pyqBlockMin;
    remainingMinutes += totalPyqMinutes;
    remainingAdjustedMinutes += totalPyqMinutes;
    const pyqBlocksToQueue = Math.min(20, totalPyqBlocks);
    for (let i = 0; i < pyqBlocksToQueue; i += 1) {
      const title = `${subject.code} PYQ Set ${i + 1}`;
      const key = `pyq:${subject.id}:${title}`;
      if (excludeKeys.has(key)) continue;
      items.push({
        key,
        block: {
          type: 'pyq',
          subjectId: subject.id,
          subjectCode: subject.code,
          subjectName: subject.name,
          title,
          plannedMinutes: pyqBlockMin,
          meta: `${Math.min(15, pyqRemaining - i * 15)} Qs`,
        },
        adjustedMinutes: pyqBlockMin,
        priority: 4,
        seq: seq++,
      });
    }
  }

  return {
    items,
    nextSeq: seq,
    remainingLectures,
    remainingDpps,
    remainingPyqs,
    remainingMinutes,
    remainingAdjustedMinutes,
  };
}

export function computeGoalSummary(db: AppDatabase, today: string): GoalSummary {
  const goal = getEffectiveGoal(db.settings);
  const paceFactor = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const activeIds = db.settings.activeSubjectIds ?? [];
  const activeSet = new Set(activeIds);
  const subjectById = new Map(db.subjects.map((s) => [s.id, s]));
  const avgDailyCap = Math.max(
    30,
    Math.round((db.settings.weekdayCapacityMinutes * 5 + db.settings.weekendCapacityMinutes * 2) / 7),
  );
  const todayCap = getCapacityForDate(today, db.settings);

  let syllabusRemainingMinutes = 0;
  let syllabusRemainingAdjustedMinutes = 0;
  const emptyExcl = new Set<string>();

  for (const subj of db.subjects) {
    const stats = buildSubjectTaskStream(subj, goal, db.settings, paceFactor, emptyExcl, 0);
    syllabusRemainingMinutes += stats.remainingMinutes;
    syllabusRemainingAdjustedMinutes += stats.remainingAdjustedMinutes;
  }

  const subjectStatuses: SubjectGoalStatus[] = [];
  const completedSubjectIds: string[] = [];
  let activeRemainingMinutes = 0;
  let activeRemainingAdjustedMinutes = 0;
  let datedRequiredSum = 0;
  let hasAnySubjectDeadline = false;

  for (const id of activeIds) {
    if (!activeSet.has(id)) continue;
    const subj = subjectById.get(id);
    if (!subj) continue;
    const stats = buildSubjectTaskStream(subj, goal, db.settings, paceFactor, emptyExcl, 0);
    const isComplete = stats.remainingMinutes === 0;
    if (isComplete) completedSubjectIds.push(subj.id);

    const targetDate = getEffectiveSubjectTargetDate(subj.id, db.settings, goal);
    const daysUntilTarget = targetDate ? Math.max(1, diffDays(today, targetDate)) : undefined;
    const requiredPerDay =
      !isComplete && daysUntilTarget !== undefined
        ? Math.ceil(stats.remainingAdjustedMinutes / daysUntilTarget)
        : undefined;

    if (requiredPerDay !== undefined) {
      datedRequiredSum += requiredPerDay;
      hasAnySubjectDeadline = true;
    }

    const projectedFinishDate = isComplete
      ? today
      : addDays(today, Math.ceil(stats.remainingAdjustedMinutes / avgDailyCap));

    activeRemainingMinutes += stats.remainingMinutes;
    activeRemainingAdjustedMinutes += stats.remainingAdjustedMinutes;

    subjectStatuses.push({
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      remainingLectures: stats.remainingLectures,
      remainingDpps: stats.remainingDpps,
      remainingPyqs: stats.remainingPyqs,
      remainingMinutes: stats.remainingMinutes,
      remainingAdjustedMinutes: stats.remainingAdjustedMinutes,
      targetDate,
      daysUntilTarget,
      requiredMinutesPerDay: requiredPerDay,
      projectedFinishDate,
      isComplete,
    });
  }

  const effectiveTargetDate =
    goal.mode === 'syllabus_in_days'
      ? goal.targetDate || db.settings.examDate
      : goal.targetDate;
  const daysUntilTarget = effectiveTargetDate
    ? Math.max(1, diffDays(today, effectiveTargetDate))
    : undefined;

  let requiredMinutesPerDay = todayCap;
  let daysBehind = 0;

  if (goal.mode === 'syllabus_in_days' && daysUntilTarget !== undefined) {
    requiredMinutesPerDay =
      syllabusRemainingAdjustedMinutes > 0
        ? Math.ceil(syllabusRemainingAdjustedMinutes / daysUntilTarget)
        : 0;
    const neededDaysAtCap =
      syllabusRemainingAdjustedMinutes > 0
        ? Math.ceil(syllabusRemainingAdjustedMinutes / avgDailyCap)
        : 0;
    daysBehind = Math.max(0, neededDaysAtCap - daysUntilTarget);
  } else if (hasAnySubjectDeadline) {
    requiredMinutesPerDay = datedRequiredSum;
    const neededDaysAtCap =
      activeRemainingAdjustedMinutes > 0
        ? Math.ceil(activeRemainingAdjustedMinutes / avgDailyCap)
        : 0;
    if (daysUntilTarget !== undefined) {
      daysBehind = Math.max(0, neededDaysAtCap - daysUntilTarget);
    } else if (requiredMinutesPerDay > todayCap) {
      let maxSubjectBehind = 0;
      for (const st of subjectStatuses) {
        if (st.isComplete || st.daysUntilTarget === undefined) continue;
        const subjNeeded = Math.ceil(st.remainingAdjustedMinutes / avgDailyCap);
        maxSubjectBehind = Math.max(maxSubjectBehind, subjNeeded - st.daysUntilTarget);
      }
      const latestDatedDays = Math.max(
        ...subjectStatuses
          .filter((s) => !s.isComplete && s.daysUntilTarget !== undefined)
          .map((s) => s.daysUntilTarget!),
        1,
      );
      daysBehind = Math.max(0, maxSubjectBehind, neededDaysAtCap - latestDatedDays);
    }
  } else if (goal.mode === 'active_in_days' && daysUntilTarget !== undefined) {
    requiredMinutesPerDay =
      activeRemainingAdjustedMinutes > 0
        ? Math.ceil(activeRemainingAdjustedMinutes / daysUntilTarget)
        : 0;
    const neededDaysAtCap =
      activeRemainingAdjustedMinutes > 0
        ? Math.ceil(activeRemainingAdjustedMinutes / avgDailyCap)
        : 0;
    daysBehind = Math.max(0, neededDaysAtCap - daysUntilTarget);
  }

  const activeProjectedFinishDate =
    activeIds.length === 0
      ? undefined
      : activeRemainingAdjustedMinutes === 0
        ? today
        : addDays(today, Math.ceil(activeRemainingAdjustedMinutes / avgDailyCap));
  const syllabusProjectedFinishDate =
    syllabusRemainingAdjustedMinutes === 0
      ? today
      : addDays(today, Math.ceil(syllabusRemainingAdjustedMinutes / avgDailyCap));

  let status: GoalSummary['status'] = 'on_track';
  if (activeIds.length === 0 && goal.mode !== 'syllabus_in_days') {
    status = 'no_active_subjects';
  } else if (
    (goal.mode === 'syllabus_in_days' && syllabusRemainingAdjustedMinutes === 0) ||
    (goal.mode !== 'syllabus_in_days' && activeRemainingAdjustedMinutes === 0)
  ) {
    status = 'all_done';
  } else if (requiredMinutesPerDay > todayCap) {
    status = 'behind';
  } else if (requiredMinutesPerDay > todayCap * 0.85) {
    status = 'tight';
  }

  return {
    mode: goal.mode,
    targetDate: effectiveTargetDate,
    daysUntilTarget,
    dailyCapacityMinutes: todayCap,
    requiredMinutesPerDay,
    daysBehind,
    activeSubjectCount: subjectStatuses.filter((s) => !s.isComplete).length,
    activeRemainingMinutes,
    activeRemainingAdjustedMinutes,
    syllabusRemainingMinutes,
    syllabusRemainingAdjustedMinutes,
    activeProjectedFinishDate,
    syllabusProjectedFinishDate,
    status,
    subjectStatuses,
    completedSubjectIds,
  };
}

function buildPendingQueue(
  db: AppDatabase,
  startDate: string,
  paceFactor: number,
  excludeKeys: Set<string>,
): CandidateTask[] {
  const goal = getEffectiveGoal(db.settings);
  const subjectById = new Map(db.subjects.map((s) => [s.id, s]));
  const queue: CandidateTask[] = [];
  let seq = 0;

  // 1. Due Spaced Repetition revisions (highest priority when enabled)
  if (goal.includeRevisions) {
    const urgentRevs = sortRevisionsByUrgency(db.revisions, startDate);
    for (const rev of urgentRevs) {
      if (!rev.isDue) continue;
      const key = `revision:${rev.id}`;
      if (excludeKeys.has(key)) continue;
      const subj = subjectById.get(rev.subjectId);
      const planned = db.settings.revisionBlockMinutes || 40;
      queue.push({
        key,
        block: {
          type: 'revision',
          subjectId: rev.subjectId,
          subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
          subjectName: rev.subjectName,
          chapterId: rev.chapterId,
          revisionId: rev.id,
          title: `Revise: ${rev.chapterTitle}`,
          plannedMinutes: planned,
          meta: rev.stageLabel,
        },
        adjustedMinutes: planned,
        priority: 1,
        seq: seq++,
      });
    }
  }

  // 2. Active subjects ONLY — no hidden 2-3 cap; completed active subjects stop automatically.
  const activeIds = db.settings.activeSubjectIds ?? [];
  const streams: Array<{
    subject: Subject;
    items: CandidateTask[];
    urgency: number;
    hasDeadline: boolean;
    currentWeight: number;
    weight: number;
  }> = [];

  for (const id of activeIds) {
    const subj = subjectById.get(id);
    if (!subj) continue;
    const built = buildSubjectTaskStream(subj, goal, db.settings, paceFactor, excludeKeys, seq);
    seq = built.nextSeq;
    if (built.items.length === 0) continue;

    const targetDate = getEffectiveSubjectTargetDate(subj.id, db.settings, goal);
    const hasDeadline = Boolean(targetDate);
    const daysLeft = targetDate ? Math.max(1, diffDays(startDate, targetDate)) : undefined;
    const urgency =
      daysLeft !== undefined ? built.remainingAdjustedMinutes / daysLeft : 0;

    streams.push({
      subject: subj,
      items: built.items,
      urgency,
      hasDeadline,
      currentWeight: 0,
      weight: 1,
    });
  }

  if (streams.length === 0) return queue;

  // Assign smooth weighted round-robin weights based on urgency (remaining / daysLeft).
  const datedUrgencies = streams.filter((s) => s.hasDeadline && s.urgency > 0).map((s) => s.urgency);
  if (datedUrgencies.length > 0) {
    const minDated = Math.min(...datedUrgencies);
    for (const st of streams) {
      st.weight = st.hasDeadline && st.urgency > 0
        ? Math.max(1, st.urgency)
        : Math.max(1, minDated * 0.4);
    }
  }

  // Smooth weighted round-robin interleaving across all active subjects.
  while (true) {
    const nonEmpty = streams.filter((s) => s.items.length > 0);
    if (nonEmpty.length === 0) break;
    const totalWeight = nonEmpty.reduce((sum, s) => sum + s.weight, 0);
    let best = nonEmpty[0];
    for (const st of nonEmpty) {
      st.currentWeight += st.weight;
      if (st.currentWeight > best.currentWeight) best = st;
    }
    best.currentWeight -= totalWeight;
    const nextItem = best.items.shift();
    if (nextItem) queue.push(nextItem);
  }

  return queue;
}

function blockIdentityKey(block: ScheduledBlock): string {
  if (block.lectureId) return `lecture:${block.lectureId}`;
  if (block.dppId) return `dpp:${block.dppId}`;
  if (block.revisionId) return `revision:${block.revisionId}`;
  return `pyq:${block.subjectId}:${block.title}`;
}

/**
 * Returns block identity keys that are already accounted for on `plan`.
 * Once a day is closed, only completed blocks stay excluded so pending items roll forward.
 */
function assignedKeysForDay(plan: DayPlan | undefined): Set<string> {
  if (!plan) return new Set();
  const assigned = plan.closed
    ? plan.blocks.filter((b) => b.status === 'completed')
    : plan.blocks;
  return new Set(assigned.map(blockIdentityKey));
}

function allocateUniqueBlockId(
  dateStr: string,
  subjectCode: string,
  preferredSeq: number,
  usedIds: Set<string>,
): string {
  const code = subjectCode.toLowerCase();
  let seq = preferredSeq;
  let candidate = `blk-${dateStr}-${seq}-${code}`;
  while (usedIds.has(candidate)) {
    seq += 1;
    candidate = `blk-${dateStr}-${seq}-${code}`;
  }
  usedIds.add(candidate);
  return candidate;
}

/**
 * Repairs duplicate block IDs on a plan in place while preserving the first
 * occurrence (completed/locked blocks keep their IDs) and leaving unrelated IDs intact.
 */
function deduplicatePlanBlockIds(plan: DayPlan): boolean {
  const reservedIds = new Set(plan.blocks.map((b) => b.id));
  const seenIds = new Set<string>();
  let changed = false;
  for (let i = 0; i < plan.blocks.length; i += 1) {
    const block = plan.blocks[i];
    if (!seenIds.has(block.id)) {
      seenIds.add(block.id);
      continue;
    }
    block.id = allocateUniqueBlockId(plan.date, block.subjectCode, i + 1, reservedIds);
    seenIds.add(block.id);
    changed = true;
  }
  return changed;
}

function sumPlanMinutes(blocks: ScheduledBlock[]): { planned: number; adjusted: number } {
  let planned = 0;
  let adjusted = 0;
  for (const b of blocks) {
    planned += b.plannedMinutes;
    adjusted += b.adjustedMinutes;
  }
  return { planned, adjusted };
}

export function recomputeDayTotals(plan: DayPlan): void {
  const totals = sumPlanMinutes(plan.blocks);
  plan.plannedMinutes = totals.planned;
  plan.adjustedMinutes = totals.adjusted;
}

export function computeBlockEffectiveAdjustedMinutes(
  block: Pick<ScheduledBlock, 'type' | 'plannedMinutes' | 'status' | 'actualMinutes'>,
  paceFactor: number,
): number {
  if (block.status === 'completed' && block.actualMinutes !== undefined) {
    return Math.max(1, Math.round(block.actualMinutes));
  }
  if (block.type === 'lecture') {
    return Math.max(5, Math.round(block.plannedMinutes * clampPaceFactor(paceFactor)));
  }
  return Math.max(1, Math.round(block.plannedMinutes));
}

/**
 * Mirrors status/timing changes from Curriculum or Timetable onto every matching
 * block in unclosed day plans (keeping permanently closed past days frozen).
 */
export function syncBlocksForEntity(
  db: AppDatabase,
  match: { lectureId?: string; dppId?: string },
  updates: {
    status?: ScheduledBlock['status'];
    completedAt?: string | undefined;
    actualMinutes?: number | null;
    plannedMinutes?: number;
  },
): DayPlan[] {
  if (!match.lectureId && !match.dppId) return [];
  const paceFactor = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const touched: DayPlan[] = [];

  for (const plan of Object.values(db.timetable)) {
    if (plan.closed) continue;
    let planChanged = false;
    for (const blk of plan.blocks) {
      const isMatch =
        (match.lectureId && blk.lectureId === match.lectureId) ||
        (match.dppId && blk.dppId === match.dppId);
      if (!isMatch) continue;

      if (updates.plannedMinutes !== undefined) {
        blk.plannedMinutes = Math.max(1, Math.round(updates.plannedMinutes));
      }
      if (updates.status !== undefined) {
        blk.status = updates.status;
        blk.completedAt = updates.completedAt;
      }
      if (updates.actualMinutes !== undefined) {
        blk.actualMinutes =
          updates.actualMinutes === null
            ? undefined
            : Math.max(1, Math.round(updates.actualMinutes));
      }
      blk.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(blk, paceFactor);
      planChanged = true;
    }
    if (planChanged) {
      recomputeDayTotals(plan);
      touched.push(plan);
    }
  }
  return touched;
}

/**
 * Removes matching blocks from every unclosed timetable plan (including Today)
 * and recomputes totals so deleted curriculum items never remain as ghost blocks.
 */
export function pruneBlocksFromUnclosedPlans(
  db: AppDatabase,
  predicate: (block: ScheduledBlock) => boolean,
): void {
  for (const plan of Object.values(db.timetable)) {
    if (plan.closed) continue;
    const before = plan.blocks.length;
    plan.blocks = plan.blocks.filter((b) => !predicate(b));
    if (plan.blocks.length !== before) {
      plan.blocks.forEach((b, i) => {
        b.order = i + 1;
      });
      recomputeDayTotals(plan);
    }
  }
}

/**
 * Generates future day plans starting at `fromDate` for `horizonDays`.
 * Strictly enforces:
 *  - Whole blocks ONLY (never splits a lecture across two days).
 *  - Locked blocks stay pinned to their date.
 *  - Never mutates any date earlier than `fromDate` (Frozen Today invariant).
 */
export function buildScheduleFromDate(
  db: AppDatabase,
  fromDate: string,
  horizonDays = 14,
  options?: {
    paceFactor?: number;
    preserveExistingLocked?: boolean;
    alreadyAssignedKeys?: Set<string>;
  },
): DayPlan[] {
  const paceFactor = clampPaceFactor(options?.paceFactor ?? db.meta.currentPaceFactor ?? 1.0);
  const excludeKeys = new Set<string>(options?.alreadyAssignedKeys ?? []);

  // Collect locked/completed blocks from future dates, pruning any ghost blocks whose source was deleted.
  const validSubjectIds = new Set(db.subjects.map((s) => s.id));
  const validLectureIds = new Set(
    db.subjects.flatMap((s) => s.chapters.flatMap((c) => c.lectures.map((l) => l.id))),
  );
  const validDppIds = new Set(db.subjects.flatMap((s) => s.dpps.map((d) => d.id)));
  const validRevisionIds = new Set(db.revisions.map((r) => r.id));

  const isBlockStillValid = (b: ScheduledBlock): boolean => {
    if (!validSubjectIds.has(b.subjectId) && b.type !== 'revision') return false;
    if (b.lectureId && !validLectureIds.has(b.lectureId)) return false;
    if (b.dppId && !validDppIds.has(b.dppId)) return false;
    if (b.revisionId && !validRevisionIds.has(b.revisionId)) return false;
    return true;
  };

  const lockedByDate = new Map<string, ScheduledBlock[]>();
  const latestLockedLectureDateByChapter = new Map<string, string>();
  const latestLockedLectureDateBySubject = new Map<string, string>();
  const latestLockedStudyDateBySubject = new Map<string, string>();
  const recordMaxDate = (map: Map<string, string>, key: string, date: string) => {
    const prev = map.get(key);
    if (!prev || date > prev) map.set(key, date);
  };

  if (options?.preserveExistingLocked !== false) {
    for (let i = 0; i < horizonDays; i += 1) {
      const dateStr = addDays(fromDate, i);
      const existing = db.timetable[dateStr];
      if (!existing) continue;
      if (existing.closed) {
        for (const b of existing.blocks) {
          if (b.status === 'completed') excludeKeys.add(blockIdentityKey(b));
        }
        continue;
      }
      const lockedBlocks = existing.blocks.filter(
        (b) => (b.locked || b.status === 'completed') && isBlockStillValid(b),
      );
      if (lockedBlocks.length > 0) {
        lockedByDate.set(dateStr, lockedBlocks);
        for (const b of lockedBlocks) {
          excludeKeys.add(blockIdentityKey(b));
          if (b.type === 'lecture') {
            if (b.chapterId) recordMaxDate(latestLockedLectureDateByChapter, b.chapterId, dateStr);
            recordMaxDate(latestLockedLectureDateBySubject, b.subjectId, dateStr);
            recordMaxDate(latestLockedStudyDateBySubject, b.subjectId, dateStr);
          } else if (b.type === 'dpp') {
            recordMaxDate(latestLockedStudyDateBySubject, b.subjectId, dateStr);
          }
        }
      }
    }
  }

  const isBlockedByFutureLocked = (cand: CandidateTask, dateStr: string): boolean => {
    if (cand.block.type === 'dpp') {
      if (cand.block.chapterId) {
        const latest = latestLockedLectureDateByChapter.get(cand.block.chapterId);
        if (latest && latest > dateStr) return true;
      } else {
        const latest = latestLockedLectureDateBySubject.get(cand.block.subjectId);
        if (latest && latest > dateStr) return true;
      }
    } else if (cand.block.type === 'pyq') {
      const latest = latestLockedStudyDateBySubject.get(cand.block.subjectId);
      if (latest && latest > dateStr) return true;
    }
    return false;
  };

  const remaining = buildPendingQueue(db, fromDate, paceFactor, excludeKeys);
  const results: DayPlan[] = [];

  for (let i = 0; i < horizonDays; i += 1) {
    const dateStr = addDays(fromDate, i);
    const existingClosed = db.timetable[dateStr];
    if (existingClosed?.closed) {
      results.push(existingClosed);
      continue;
    }
    const capacityMinutes = getCapacityForDate(dateStr, db.settings);
    const dayBlocks: ScheduledBlock[] = (lockedByDate.get(dateStr) ?? []).map((b, idx) => ({
      ...b,
      order: idx + 1,
    }));
    const usedBlockIds = new Set<string>(dayBlocks.map((b) => b.id));

    let usedMinutes = dayBlocks.reduce((sum, b) => sum + b.adjustedMinutes, 0);

    // Pack WHOLE blocks without exceeding capacityMinutes (no hidden 2-3 subject cap on active list).
    // Preserve strict intra-subject order so a shorter lecture, DPP, or PYQ never jumps ahead of
    // unfinished earlier lectures in the same subject (e.g. a chapter's DPP waits until all lectures
    // of that chapter are scheduled). Revisions are independent of lecture/DPP streams.
    // If the day is completely empty and even the first eligible item is > capacity, allow one
    // whole block so the queue never deadlocks.
    let progress = true;
    while (progress && remaining.length > 0) {
      progress = false;
      const remainingCap = capacityMinutes - usedMinutes;
      const blockedSubjectIds = new Set<string>();

      let chosenIdx = -1;
      for (let idx = 0; idx < remaining.length; idx += 1) {
        const cand = remaining[idx];
        const isSubjectOrdered = cand.block.type !== 'revision';
        if (isSubjectOrdered && blockedSubjectIds.has(cand.block.subjectId)) {
          continue;
        }
        if (isSubjectOrdered && isBlockedByFutureLocked(cand, dateStr)) {
          blockedSubjectIds.add(cand.block.subjectId);
          continue;
        }
        if (cand.adjustedMinutes <= remainingCap) {
          chosenIdx = idx;
          break;
        }
        if (isSubjectOrdered) {
          blockedSubjectIds.add(cand.block.subjectId);
        }
      }

      if (chosenIdx === -1 && dayBlocks.length === 0 && remaining.length > 0) {
        const fallbackBlockedSubjects = new Set<string>();
        for (let idx = 0; idx < remaining.length; idx += 1) {
          const cand = remaining[idx];
          if (cand.block.type === 'revision') {
            chosenIdx = idx;
            break;
          }
          if (fallbackBlockedSubjects.has(cand.block.subjectId)) {
            continue;
          }
          if (isBlockedByFutureLocked(cand, dateStr)) {
            fallbackBlockedSubjects.add(cand.block.subjectId);
            continue;
          }
          chosenIdx = idx;
          break;
        }
      }

      if (chosenIdx !== -1) {
        const [picked] = remaining.splice(chosenIdx, 1);
        dayBlocks.push({
          ...picked.block,
          id: allocateUniqueBlockId(
            dateStr,
            picked.block.subjectCode,
            dayBlocks.length + 1,
            usedBlockIds,
          ),
          adjustedMinutes: picked.adjustedMinutes,
          status: 'pending',
          locked: false,
          order: dayBlocks.length + 1,
        });
        usedMinutes += picked.adjustedMinutes;
        progress = true;
      }
    }

    const totals = sumPlanMinutes(dayBlocks);
    const plan: DayPlan = {
      date: dateStr,
      frozen: false,
      closed: false,
      capacityMinutes,
      plannedMinutes: totals.planned,
      adjustedMinutes: totals.adjusted,
      blocks: dayBlocks,
    };
    deduplicatePlanBlockIds(plan);

    db.timetable[dateStr] = plan;
    results.push(plan);
  }

  return results;
}

/**
 * Ensures `today` exists as a frozen DayPlan and future days (date > today) are populated.
 * Never mutates an existing frozen `today` plan mid-day.
 */
export function ensureTimetableInitialized(
  db: AppDatabase,
  today: string,
  horizonDays = 14,
): { todayPlan: DayPlan; futurePlans: DayPlan[]; changed: boolean } {
  const existingToday = db.timetable[today];

  // Build today when missing OR when it was initialized empty (unclosed) before active subjects existed.
  const shouldBuildEmptyToday =
    existingToday &&
    !existingToday.closed &&
    existingToday.blocks.length === 0 &&
    buildPendingQueue(db, today, clampPaceFactor(db.meta.currentPaceFactor || 1.0), new Set()).length > 0;

  if (!existingToday || shouldBuildEmptyToday) {
    const [todayPlan, ...futurePlans] = buildScheduleFromDate(db, today, horizonDays, {
      paceFactor: db.meta.currentPaceFactor,
      preserveExistingLocked: true,
    });
    todayPlan.frozen = true;
    db.timetable[today] = todayPlan;
    db.meta.lastDateOpened = today;
    return { todayPlan, futurePlans, changed: true };
  }

  let changed = false;

  // Enforce Frozen Today invariant and heal any legacy duplicate block IDs.
  if (deduplicatePlanBlockIds(existingToday)) {
    changed = true;
  }
  if (!existingToday.closed && !existingToday.frozen) {
    existingToday.frozen = true;
    changed = true;
  }

  // Check if future plans exist; generate missing future days ONLY (date > today)
  const tomorrow = addDays(today, 1);
  const hasFuture = Array.from({ length: horizonDays - 1 }, (_, i) => addDays(tomorrow, i)).every(
    (d) => Boolean(db.timetable[d]),
  );

  let futurePlans: DayPlan[];
  if (!hasFuture) {
    const todayKeys = assignedKeysForDay(existingToday);
    futurePlans = buildScheduleFromDate(db, tomorrow, horizonDays - 1, {
      paceFactor: db.meta.currentPaceFactor,
      preserveExistingLocked: true,
      alreadyAssignedKeys: todayKeys,
    });
    changed = true;
  } else {
    futurePlans = Array.from({ length: horizonDays - 1 }, (_, i) => db.timetable[addDays(tomorrow, i)]);
    for (const fp of futurePlans) {
      if (deduplicatePlanBlockIds(fp)) changed = true;
    }
  }

  if (db.meta.lastDateOpened !== today) {
    db.meta.lastDateOpened = today;
    changed = true;
  }
  return { todayPlan: existingToday, futurePlans, changed };
}

/**
 * Rebuilds Today's uncompleted, unlocked blocks using the current active subjects & goal,
 * preserving every completed and locked block intact, then recalculates future days.
 */
export function rebuildTodayPlan(
  db: AppDatabase,
  today: string,
  horizonDays = 14,
): { todayPlan: DayPlan; futurePlans: DayPlan[] } {
  const existingToday = db.timetable[today];
  if (existingToday?.closed) {
    const futurePlans = recalculateFutureOnly(db, today, Math.max(1, horizonDays - 1));
    return { todayPlan: existingToday, futurePlans };
  }
  const [todayPlan, ...futurePlans] = buildScheduleFromDate(db, today, horizonDays, {
    paceFactor: db.meta.currentPaceFactor,
    preserveExistingLocked: true,
  });
  todayPlan.frozen = true;
  db.timetable[today] = todayPlan;
  db.meta.lastDateOpened = today;
  return { todayPlan, futurePlans };
}

export interface ManualBlockInput {
  type: Extract<BlockType, 'lecture' | 'dpp' | 'revision'>;
  subjectId: string;
  chapterId?: string;
  lectureId?: string;
  dppId?: string;
  revisionId?: string;
}

export function addManualBlockToDate(
  db: AppDatabase,
  date: string,
  input: ManualBlockInput,
): { plan: DayPlan; block: ScheduledBlock } {
  const paceFactor = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const existingPlan = db.timetable[date];
  const plan: DayPlan = existingPlan ?? {
    date,
    frozen: false,
    closed: false,
    capacityMinutes: getCapacityForDate(date, db.settings),
    plannedMinutes: 0,
    adjustedMinutes: 0,
    blocks: [],
  };

  let newBlock: Omit<ScheduledBlock, 'id' | 'order' | 'status' | 'locked'>;
  if (input.type === 'lecture') {
    const subj = db.subjects.find((s) => s.id === input.subjectId);
    const ch = subj?.chapters.find((c) => c.id === input.chapterId);
    const lec = ch?.lectures.find((l) => l.id === input.lectureId);
    if (!subj || !ch || !lec) throw new Error('Lecture not found.');
    if (plan.blocks.some((b) => b.lectureId === lec.id)) {
      throw new Error('That lecture is already on this day.');
    }
    const planned = Math.max(5, lec.durationMinutes || 90);
    newBlock = {
      type: 'lecture',
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      chapterId: ch.id,
      lectureId: lec.id,
      title: lec.title,
      plannedMinutes: planned,
      adjustedMinutes: Math.max(5, Math.round(planned * paceFactor)),
      meta: ch.title,
    };
  } else if (input.type === 'dpp') {
    const subj = db.subjects.find((s) => s.id === input.subjectId);
    const dpp = subj?.dpps.find((d) => d.id === input.dppId);
    if (!subj || !dpp) throw new Error('DPP not found.');
    if (plan.blocks.some((b) => b.dppId === dpp.id)) {
      throw new Error('That DPP is already on this day.');
    }
    const planned = Math.max(15, dpp.estimatedMinutes || db.settings.dppDefaultMinutes || 45);
    newBlock = {
      type: 'dpp',
      subjectId: subj.id,
      subjectCode: subj.code,
      subjectName: subj.name,
      chapterId: dpp.chapterId,
      dppId: dpp.id,
      title: dpp.title,
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: dpp.chapterTag || (dpp.questionCount ? `${dpp.questionCount} Qs` : 'DPP'),
    };
  } else {
    const rev = db.revisions.find((r) => r.id === input.revisionId);
    if (!rev) throw new Error('Revision item not found.');
    if (plan.blocks.some((b) => b.revisionId === rev.id)) {
      throw new Error('That revision is already on this day.');
    }
    const subj = db.subjects.find((s) => s.id === rev.subjectId);
    const planned = db.settings.revisionBlockMinutes || 40;
    newBlock = {
      type: 'revision',
      subjectId: rev.subjectId,
      subjectCode: subj?.code ?? rev.subjectName.slice(0, 4).toUpperCase(),
      subjectName: rev.subjectName,
      chapterId: rev.chapterId,
      revisionId: rev.id,
      title: `Revise: ${rev.chapterTitle}`,
      plannedMinutes: planned,
      adjustedMinutes: planned,
      meta: `S${rev.stageIndex + 1} · ${rev.intervalDays}d`,
    };
  }

  const block: ScheduledBlock = {
    ...newBlock,
    id: `blk-${date}-m-${Date.now().toString(36)}-${plan.blocks.length + 1}`,
    status: 'pending',
    locked: true,
    order: plan.blocks.length + 1,
  };
  plan.blocks.push(block);
  const totals = sumPlanMinutes(plan.blocks);
  plan.plannedMinutes = totals.planned;
  plan.adjustedMinutes = totals.adjusted;
  db.timetable[date] = plan;
  return { plan, block };
}

export function removeBlockFromDate(
  db: AppDatabase,
  date: string,
  blockId: string,
): DayPlan {
  const plan = db.timetable[date];
  if (!plan) throw new Error('Day plan not found.');
  if (plan.closed) throw new Error('Cannot remove blocks from a closed day.');
  const idx = plan.blocks.findIndex((b) => b.id === blockId);
  if (idx === -1) throw new Error('Scheduled block not found.');
  if (plan.blocks[idx].status === 'completed') {
    throw new Error('Uncheck a completed block before removing it.');
  }
  plan.blocks.splice(idx, 1);
  plan.blocks.forEach((b, i) => {
    b.order = i + 1;
  });
  const totals = sumPlanMinutes(plan.blocks);
  plan.plannedMinutes = totals.planned;
  plan.adjustedMinutes = totals.adjusted;
  return plan;
}

/**
 * Recalculates ONLY dates strictly greater than `today`. Leaves `today` untouched.
 */
export function recalculateFutureOnly(
  db: AppDatabase,
  today: string,
  horizonDays = 13,
): DayPlan[] {
  // After Close Day, only completed blocks stay excluded so pending items remain rolled forward.
  const todayKeys = assignedKeysForDay(db.timetable[today]);
  return buildScheduleFromDate(db, addDays(today, 1), horizonDays, {
    paceFactor: db.meta.currentPaceFactor,
    preserveExistingLocked: true,
    alreadyAssignedKeys: todayKeys,
  });
}

function replayPaceHistory(
  entries: AppDatabase['meta']['paceHistory'],
  startIdx: number,
  initialEwma: number,
  alpha: number,
): { paceHistory: AppDatabase['meta']['paceHistory']; finalEwma: number } {
  let running = clampPaceFactor(initialEwma);
  const before = entries.slice(0, startIdx);
  const after = entries.slice(startIdx).map((entry) => {
    const prev = running;
    running = computeEwma(prev, entry.dailyFactor, alpha);
    return { ...entry, prevEwma: prev, ewmaAfter: running };
  });
  return { paceHistory: [...before, ...after], finalEwma: running };
}

/**
 * End-of-Day Close Day flow:
 * 1. Applies optional per-lecture actualMinutes / completion overrides on `targetDate`.
 * 2. Computes aggregate `dailyFactor = clamp(sumActual / sumPlanned, 0.4, 2.5)`.
 * 3. Updates rolling EWMA (`alpha = 0.35` default).
 * 4. Marks `targetDate` closed and freezes it permanently.
 * 5. Smoothly rolls unfinished blocks forward and recalculates ONLY `date > targetDate` within capacity.
 */
export function closeDay(
  db: AppDatabase,
  req: CloseDayRequest,
  defaultToday: string,
  horizonDays = 14,
): CloseDayResult {
  const targetDate = req.date || defaultToday;
  const plan = db.timetable[targetDate] ?? ensureTimetableInitialized(db, targetDate, horizonDays).todayPlan;

  const overrideMap = new Map(
    (req.blockOverrides ?? []).map((o) => [o.blockId, o]),
  );

  let completedBlocks = 0;
  let rolledOverBlocks = 0;
  let sumPlannedCompleted = 0;
  let sumActualCompleted = 0;

  for (const block of plan.blocks) {
    const ov = overrideMap.get(block.id);
    if (ov) {
      if (ov.completed !== undefined) {
        block.status = ov.completed ? 'completed' : 'pending';
        if (ov.completed && !block.completedAt) {
          block.completedAt = new Date().toISOString();
        } else if (!ov.completed) {
          block.completedAt = undefined;
        }
      }
      const isBlockCompleted = block.status === 'completed';
      const hasValidActual =
        ov.actualMinutes !== undefined && Number.isFinite(ov.actualMinutes) && ov.actualMinutes > 0;
      if (isBlockCompleted && hasValidActual) {
        block.actualMinutes = Math.max(1, Math.round(ov.actualMinutes!));
      }
      // Mirror onto underlying lecture or DPP (and any duplicate unclosed blocks) if linked
      if (block.lectureId) {
        for (const s of db.subjects) {
          for (const ch of s.chapters) {
            const lec = ch.lectures.find((l) => l.id === block.lectureId);
            if (lec) {
              if (isBlockCompleted && hasValidActual) {
                lec.actualMinutes = block.actualMinutes;
              }
              if (ov.completed !== undefined) {
                lec.completed = ov.completed;
                lec.completedAt = ov.completed ? block.completedAt : undefined;
                if (ov.completed) {
                  maybeAutoAddChapterToRevision(db, s, ch, targetDate);
                }
              }
              syncBlocksForEntity(
                db,
                { lectureId: lec.id },
                {
                  ...(ov.completed !== undefined
                    ? { status: lec.completed ? 'completed' : 'pending', completedAt: lec.completedAt }
                    : {}),
                  ...(isBlockCompleted && hasValidActual ? { actualMinutes: block.actualMinutes } : {}),
                },
              );
            }
          }
        }
      }
      if (block.dppId) {
        for (const s of db.subjects) {
          const dpp = s.dpps.find((d) => d.id === block.dppId);
          if (dpp) {
            if (isBlockCompleted && hasValidActual) {
              dpp.actualMinutes = block.actualMinutes;
            }
            if (ov.completed !== undefined) {
              dpp.completed = ov.completed;
              dpp.completedAt = ov.completed ? block.completedAt : undefined;
            }
            syncBlocksForEntity(
              db,
              { dppId: dpp.id },
              {
                ...(ov.completed !== undefined
                  ? { status: dpp.completed ? 'completed' : 'pending', completedAt: dpp.completedAt }
                  : {}),
                ...(isBlockCompleted && hasValidActual ? { actualMinutes: block.actualMinutes } : {}),
              },
            );
          }
        }
      }
      block.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(
        block,
        db.meta.currentPaceFactor || 1.0,
      );
    }

    if (block.status === 'completed') {
      completedBlocks += 1;
      sumPlannedCompleted += block.plannedMinutes;
      sumActualCompleted += block.actualMinutes ?? block.adjustedMinutes ?? block.plannedMinutes;
    } else if (block.status === 'pending') {
      rolledOverBlocks += 1;
    }
  }

  // Total actual override takes precedence for aggregate daily pace calculation
  const plannedForPace =
    sumPlannedCompleted > 0
      ? sumPlannedCompleted
      : Math.max(1, plan.plannedMinutes);
  const actualForPace =
    req.totalActualMinutes !== undefined && req.totalActualMinutes > 0
      ? Math.round(req.totalActualMinutes)
      : sumActualCompleted > 0
        ? sumActualCompleted
        : plannedForPace;

  const dailyPaceFactor = clampPaceFactor(actualForPace / plannedForPace);
  const alpha = db.settings.paceEwmaAlpha ?? DEFAULT_EWMA_ALPHA;
  const sortedBefore = [...db.meta.paceHistory].sort((a, b) => a.date.localeCompare(b.date));
  const existingIdx = sortedBefore.findIndex((h) => h.date === targetDate);
  const existingEntry = existingIdx !== -1 ? sortedBefore[existingIdx] : undefined;
  const previousEwma = existingEntry?.prevEwma !== undefined
    ? clampPaceFactor(existingEntry.prevEwma)
    : clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const newEwma = computeEwma(previousEwma, dailyPaceFactor, alpha);

  plan.closed = true;
  plan.frozen = true;
  recomputeDayTotals(plan);
  plan.dailyPaceFactor = dailyPaceFactor;
  plan.ewmaAfter = newEwma;
  plan.closedAt = new Date().toISOString();
  if (req.note) plan.note = req.note;

  const updatedHistory = [
    ...sortedBefore.filter((h) => h.date !== targetDate),
    {
      date: targetDate,
      plannedMinutes: plannedForPace,
      actualMinutes: actualForPace,
      dailyFactor: dailyPaceFactor,
      prevEwma: previousEwma,
      ewmaAfter: newEwma,
      completedBlocks,
      rolledOverBlocks,
    },
  ].sort((a, b) => a.date.localeCompare(b.date));
  const targetIdx = updatedHistory.findIndex((h) => h.date === targetDate);
  const replayed = replayPaceHistory(updatedHistory, targetIdx + 1, newEwma, alpha);
  db.meta.paceHistory = replayed.paceHistory;
  db.meta.currentPaceFactor = replayed.finalEwma;

  // Only completed blocks are excluded from future scheduling; unfinished pending blocks roll smoothly forward.
  const completedKeys = assignedKeysForDay(plan);

  const nextToday = addDays(targetDate, 1);
  const futurePlans = buildScheduleFromDate(db, nextToday, horizonDays, {
    paceFactor: db.meta.currentPaceFactor,
    preserveExistingLocked: true,
    alreadyAssignedKeys: completedKeys,
  });

  return {
    closedDate: targetDate,
    nextToday,
    plannedMinutes: plannedForPace,
    actualMinutes: actualForPace,
    dailyPaceFactor,
    previousEwma,
    newEwma,
    completedBlocks,
    rolledOverBlocks,
    recalculatedDates: futurePlans.map((p) => p.date),
    timetable: [plan, ...futurePlans],
  };
}

/**
 * Reopens a previously closed day so the user is never locked out:
 * 1. Marks the day open (`closed = false`) while keeping it `frozen = true` so today's blocks stay intact.
 * 2. Removes its `paceHistory` entry, replays any subsequent entries, and restores `currentPaceFactor`.
 * 3. Re-packs strictly future days (`date > targetDate`) so pending blocks on `targetDate` aren't duplicated.
 */
export function reopenDay(
  db: AppDatabase,
  targetDate: string,
  horizonDays = 14,
): ReopenDayResult {
  const plan = db.timetable[targetDate];
  if (!plan || !plan.closed) {
    throw new Error('Day is not closed.');
  }

  const previousEwma = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const sorted = [...db.meta.paceHistory].sort((a, b) => a.date.localeCompare(b.date));
  const idx = sorted.findIndex((h) => h.date === targetDate);
  const alpha = db.settings.paceEwmaAlpha ?? DEFAULT_EWMA_ALPHA;

  let restoredEwma = 1.0;
  let nextHistory = sorted;

  if (idx !== -1) {
    const removed = sorted[idx];
    const prior = idx > 0 ? sorted[idx - 1] : undefined;
    const initialEwma =
      removed.prevEwma !== undefined
        ? clampPaceFactor(removed.prevEwma)
        : prior
          ? clampPaceFactor(prior.ewmaAfter)
          : 1.0;
    const withoutTarget = [...sorted.slice(0, idx), ...sorted.slice(idx + 1)];
    const replayed = replayPaceHistory(withoutTarget, idx, initialEwma, alpha);
    nextHistory = replayed.paceHistory;
    restoredEwma = replayed.finalEwma;
  } else if (sorted.length > 0) {
    restoredEwma = clampPaceFactor(sorted[sorted.length - 1].ewmaAfter);
  }

  db.meta.paceHistory = nextHistory;
  db.meta.currentPaceFactor = restoredEwma;

  plan.closed = false;
  plan.frozen = true;
  plan.closedAt = undefined;
  plan.dailyPaceFactor = undefined;
  plan.ewmaAfter = undefined;
  recomputeDayTotals(plan);

  const todayKeys = assignedKeysForDay(plan);
  const futurePlans = buildScheduleFromDate(db, addDays(targetDate, 1), Math.max(1, horizonDays - 1), {
    paceFactor: restoredEwma,
    preserveExistingLocked: true,
    alreadyAssignedKeys: todayKeys,
  });

  return {
    reopenedDate: targetDate,
    previousEwma,
    restoredEwma,
    recalculatedDates: futurePlans.map((p) => p.date),
    timetable: [plan, ...futurePlans],
  };
}

export function computeCountdown(db: AppDatabase, today: string): CountdownInfo {
  const examDate = db.settings.examDate || '2028-02-05';
  const daysRemaining = Math.max(0, diffDays(today, examDate));
  // Anchor progress bar to persisted prepStartDate (or earliest pace record / today).
  const earliestPaceDate = db.meta.paceHistory.length > 0 ? db.meta.paceHistory[0].date : undefined;
  const startAnchor = db.meta.prepStartDate || earliestPaceDate || today;
  const baselineWindow = Math.max(daysRemaining, diffDays(startAnchor, examDate), 1);
  const elapsed = Math.max(0, baselineWindow - daysRemaining);
  const progressPct = Math.round(Math.min(100, Math.max(0, (elapsed / baselineWindow) * 100)) * 10) / 10;

  let phase: PrepPhase = 'Foundation';
  if (daysRemaining <= 45) phase = 'Exam Sprint';
  else if (daysRemaining <= 120) phase = 'Mock & Revision';
  else if (daysRemaining <= 240) phase = 'Deep PYQ Grind';

  let remainingLectureMinutes = 0;
  for (const s of db.subjects) {
    for (const ch of s.chapters) {
      for (const lec of ch.lectures) {
        if (!lec.completed) remainingLectureMinutes += lec.durationMinutes || 0;
      }
    }
  }

  const pace = clampPaceFactor(db.meta.currentPaceFactor || 1.0);
  const remainingAdjustedMinutes = Math.round(remainingLectureMinutes * pace);
  const avgDailyCap =
    (db.settings.weekdayCapacityMinutes * 5 + db.settings.weekendCapacityMinutes * 2) / 7;
  let projectedFinishDate: string | undefined;
  let bufferDays: number | undefined;
  if (remainingAdjustedMinutes > 0 && avgDailyCap > 0) {
    const daysNeeded = Math.ceil(remainingAdjustedMinutes / avgDailyCap);
    projectedFinishDate = addDays(today, daysNeeded);
    bufferDays = diffDays(projectedFinishDate, examDate);
  } else if (db.subjects.length > 0) {
    projectedFinishDate = today;
    bufferDays = daysRemaining;
  }

  return {
    today,
    examDate,
    daysRemaining,
    totalWindowDays: baselineWindow,
    progressPct,
    phase,
    projectedFinishDate,
    bufferDays,
    remainingLectureMinutes,
    remainingAdjustedMinutes,
  };
}
