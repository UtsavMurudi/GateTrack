import type {
  AppDatabase,
  CloseDayRequest,
  CloseDayResult,
  DayPlan,
  ReopenDayResult,
  ScheduledBlock,
  Subject,
} from '../types.js';
import { addDays, diffDays, sortRevisionsByUrgency } from './spacedRepetition.js';
import { clampDailyChallengeMinutes } from './pyqShared.js';
import {
  clampPaceFactor,
  computeBlockEffectiveAdjustedMinutes,
  computeCountdown,
  computeEwma,
  DEFAULT_EWMA_ALPHA,
  DEFAULT_TIMETABLE_GOAL,
  getCapacityForDate,
  getDefaultTestMinutes,
  getEffectiveGoal,
  getEffectiveSubjectTargetDate,
  isWeekend,
  MAX_PACE_FACTOR,
  MIN_PACE_FACTOR,
  recomputeDayTotals,
  sumPlanMinutes,
} from './schedulerPace.js';
import { mirrorBlockToEntity, runCloseDay, runReopenDay } from './schedulerCloseDay.js';
import {
  type CandidateTask,
  buildSubjectTaskStream,
  computeGoalSummary,
} from './schedulerGoals.js';
import {
  addManualBlockToDate,
  allocateUniqueBlockId,
  assignedKeysForDay,
  blockIdentityKey,
  cleanupRemovedSubjectRefs,
  deduplicatePlanBlockIds,
  deferBlockToDate,
  type ManualBlockInput,
  pruneBlocksFromUnclosedPlans,
  removeBlockFromDate,
  syncBlocksForEntity,
} from './schedulerBlocks.js';

export {
  addManualBlockToDate,
  clampPaceFactor,
  cleanupRemovedSubjectRefs,
  computeBlockEffectiveAdjustedMinutes,
  computeCountdown,
  computeEwma,
  computeGoalSummary,
  DEFAULT_EWMA_ALPHA,
  DEFAULT_TIMETABLE_GOAL,
  deferBlockToDate,
  getCapacityForDate,
  getDefaultTestMinutes,
  getEffectiveGoal,
  isWeekend,
  type ManualBlockInput,
  MAX_PACE_FACTOR,
  MIN_PACE_FACTOR,
  mirrorBlockToEntity,
  pruneBlocksFromUnclosedPlans,
  recomputeDayTotals,
  removeBlockFromDate,
  syncBlocksForEntity,
};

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
    const urgentRevs = sortRevisionsByUrgency(db.revisions, startDate, db.settings.srDesiredRetention);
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
  const validTestIds = new Set(
    db.subjects.flatMap((s) => (s.plannedTests ?? []).map((t) => t.id)),
  );
  const validPyqTestIds = new Set((db.pyqTests ?? []).map((t) => t.id));
  const validRevisionIds = new Set(db.revisions.map((r) => r.id));

  const isBlockStillValid = (b: ScheduledBlock): boolean => {
    if (
      !validSubjectIds.has(b.subjectId) &&
      b.type !== 'revision' &&
      !b.pyqDailyDate &&
      !b.pyqTestId
    ) {
      return false;
    }
    if (b.lectureId && !validLectureIds.has(b.lectureId)) return false;
    if (b.dppId && !validDppIds.has(b.dppId)) return false;
    if (b.testId && !validTestIds.has(b.testId)) return false;
    if (b.pyqTestId && !validPyqTestIds.has(b.pyqTestId)) return false;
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
    for (const [dateStr, existing] of Object.entries(db.timetable)) {
      if (dateStr < fromDate || !existing) continue;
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
function syncDailyChallengePin(
  db: AppDatabase,
  today: string,
): { changed: boolean; droppedToday: boolean } {
  let changed = false;
  // Auto-expire uncompleted Daily 15 blocks from earlier unclosed days.
  for (const [dateStr, plan] of Object.entries(db.timetable)) {
    if (!plan || plan.closed || dateStr >= today) continue;
    const before = plan.blocks.length;
    plan.blocks = plan.blocks.filter(
      (b) => !(b.pyqDailyDate && b.pyqDailyDate < today && b.status !== 'completed'),
    );
    if (plan.blocks.length !== before) {
      plan.blocks.forEach((b, idx) => {
        b.order = idx + 1;
      });
      recomputeDayTotals(plan);
      changed = true;
    }
  }

  const pyqSettings = db.settings.pyqSettings;
  const todayPlan = db.timetable[today];
  if (!pyqSettings?.dailyChallengeEnabled || !pyqSettings?.dailyChallengeAutoPin || !todayPlan || todayPlan.closed) {
    return { changed, droppedToday: false };
  }
  const alreadyPinned = todayPlan.blocks.some((b) => b.pyqDailyDate === today);
  if (alreadyPinned) return { changed, droppedToday: false };

  const duration = clampDailyChallengeMinutes(pyqSettings.dailyChallengeMinutes);
  const usedIds = new Set(todayPlan.blocks.map((b) => b.id));
  // Keep Daily 15 counting inside capacityMinutes by dropping trailing unlocked pending blocks if needed
  let usedMin = todayPlan.blocks.reduce((sum, b) => sum + b.adjustedMinutes, 0);
  let droppedToday = false;
  while (usedMin + duration > todayPlan.capacityMinutes) {
    const dropIdx = [...todayPlan.blocks]
      .reverse()
      .findIndex((b) => !b.locked && b.status === 'pending' && !b.pyqDailyDate);
    if (dropIdx === -1) break;
    const realIdx = todayPlan.blocks.length - 1 - dropIdx;
    const [removed] = todayPlan.blocks.splice(realIdx, 1);
    usedMin -= removed.adjustedMinutes;
    droppedToday = true;
  }
  const subj = db.subjects[0];
  todayPlan.blocks.unshift({
    id: allocateUniqueBlockId(today, 'PYQ', 1, usedIds),
    type: 'test',
    subjectId: subj?.id ?? 'pw-ae',
    subjectCode: 'D15',
    subjectName: 'Daily 15 MCQ',
    pyqDailyDate: today,
    title: 'Daily 15 MCQ Challenge',
    plannedMinutes: duration,
    adjustedMinutes: duration,
    status: 'pending',
    locked: true,
    order: 1,
    meta: '5 GA · 6 Now · 4 Done',
  });
  todayPlan.blocks.forEach((b, idx) => {
    b.order = idx + 1;
  });
  recomputeDayTotals(todayPlan);
  return { changed: true, droppedToday };
}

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
    const built = buildScheduleFromDate(db, today, horizonDays, {
      paceFactor: db.meta.currentPaceFactor,
      preserveExistingLocked: true,
    });
    const todayPlan = built[0];
    let futurePlans = built.slice(1);
    todayPlan.frozen = true;
    db.timetable[today] = todayPlan;
    db.meta.lastDateOpened = today;
    const pinResult = syncDailyChallengePin(db, today);
    if (pinResult.droppedToday && horizonDays > 1) {
      futurePlans = recalculateFutureOnly(db, today, horizonDays - 1);
    }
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
  const pinResult = syncDailyChallengePin(db, today);
  if (pinResult.changed) {
    changed = true;
  }

  // Check if future plans exist; generate missing future days ONLY (date > today)
  const tomorrow = addDays(today, 1);
  const hasFuture = Array.from({ length: horizonDays - 1 }, (_, i) => addDays(tomorrow, i)).every(
    (d) => Boolean(db.timetable[d]),
  );

  let futurePlans: DayPlan[];
  if (!hasFuture || pinResult.droppedToday) {
    const todayKeys = assignedKeysForDay(existingToday);
    futurePlans =
      horizonDays > 1
        ? buildScheduleFromDate(db, tomorrow, horizonDays - 1, {
            paceFactor: db.meta.currentPaceFactor,
            preserveExistingLocked: true,
            alreadyAssignedKeys: todayKeys,
          })
        : [];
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

export function closeDay(
  db: AppDatabase,
  req: CloseDayRequest,
  defaultToday: string,
  horizonDays = 14,
): CloseDayResult {
  return runCloseDay(db, req, defaultToday, horizonDays, {
    ensureTimetableInitialized,
    buildScheduleFromDate,
    syncBlocksForEntity,
    assignedKeysForDay,
  });
}

export function reopenDay(
  db: AppDatabase,
  targetDate: string,
  horizonDays = 14,
  defaultToday?: string,
): ReopenDayResult {
  return runReopenDay(
    db,
    targetDate,
    horizonDays,
    {
      assignedKeysForDay,
      buildScheduleFromDate,
    },
    defaultToday,
  );
}
