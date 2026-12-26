import type {
  AppDatabase,
  CloseDayRequest,
  CloseDayResult,
  DayPlan,
  ReopenDayResult,
} from '../types.js';
import { clampDesiredRetention } from './fsrs.js';
import {
  addDays,
  applyFsrsRevisionReview,
  findMatchingRevisionIndex,
  maybeAutoAddChapterToRevision,
  revertRevisionReviewByDate,
} from './spacedRepetition.js';
import {
  clampPaceFactor,
  computeBlockEffectiveAdjustedMinutes,
  computeEwma,
  DEFAULT_EWMA_ALPHA,
  recomputeDayTotals,
  replayPaceHistory,
} from './schedulerPace.js';

export interface CloseDayDeps {
  ensureTimetableInitialized: (
    db: AppDatabase,
    today: string,
    horizonDays?: number,
  ) => { todayPlan: DayPlan; futurePlans: DayPlan[]; changed: boolean };
  buildScheduleFromDate: (
    db: AppDatabase,
    fromDate: string,
    horizonDays?: number,
    options?: {
      paceFactor?: number;
      preserveExistingLocked?: boolean;
      alreadyAssignedKeys?: Set<string>;
    },
  ) => DayPlan[];
  syncBlocksForEntity: (
    db: AppDatabase,
    match: { lectureId?: string; dppId?: string; testId?: string },
    updates: {
      status?: 'pending' | 'completed' | 'skipped';
      completedAt?: string | undefined;
      actualMinutes?: number | null;
      plannedMinutes?: number;
    },
  ) => DayPlan[];
  assignedKeysForDay: (plan: DayPlan | undefined) => Set<string>;
}

/**
 * End-of-Day Close Day flow:
 * 1. Applies optional per-block actualMinutes / completion overrides on `targetDate`
 *    (lectures, DPPs, and FSRS revision blocks).
 * 2. Computes aggregate `dailyFactor = clamp(sumActual / sumPlanned, 0.4, 2.5)`.
 * 3. Updates rolling EWMA (`alpha = 0.35` default) from the chronologically prior entry.
 * 4. Marks `targetDate` closed and freezes it permanently.
 * 5. Smoothly rolls unfinished blocks forward and recalculates ONLY `date > targetDate` within capacity.
 */
export function runCloseDay(
  db: AppDatabase,
  req: CloseDayRequest,
  defaultToday: string,
  horizonDays: number,
  deps: CloseDayDeps,
): CloseDayResult {
  const targetDate = req.date || defaultToday;
  const plan =
    db.timetable[targetDate] ??
    deps.ensureTimetableInitialized(db, targetDate, horizonDays).todayPlan;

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
      // Mirror onto underlying lecture, DPP, or FSRS revision row if linked.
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
              deps.syncBlocksForEntity(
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
            deps.syncBlocksForEntity(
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
      if (block.testId) {
        for (const s of db.subjects) {
          const test = s.plannedTests?.find((t) => t.id === block.testId);
          if (test) {
            if (isBlockCompleted && hasValidActual) {
              test.actualMinutes = block.actualMinutes;
            }
            if (ov.completed !== undefined) {
              test.completed = ov.completed;
              test.completedAt = ov.completed ? block.completedAt : undefined;
            }
            deps.syncBlocksForEntity(
              db,
              { testId: test.id },
              {
                ...(ov.completed !== undefined
                  ? { status: test.completed ? 'completed' : 'pending', completedAt: test.completedAt }
                  : {}),
                ...(isBlockCompleted && hasValidActual ? { actualMinutes: block.actualMinutes } : {}),
              },
            );
          }
        }
      }
      if ((block.type === 'revision' || block.revisionId) && ov.completed !== undefined) {
        const revIdx = findMatchingRevisionIndex(db.revisions, block);
        if (revIdx !== -1) {
          const rev = db.revisions[revIdx];
          if (block.revisionId !== rev.id) {
            block.revisionId = rev.id;
          }
          if (ov.completed) {
            const alreadyLogged = (rev.history || []).some((h) => h.date === targetDate);
            if (!alreadyLogged) {
              const dr = clampDesiredRetention(db.settings.srDesiredRetention);
              const updatedRev = applyFsrsRevisionReview(rev, 'medium', targetDate, undefined, dr);
              db.revisions[revIdx] = updatedRev;
              block.meta = `S${updatedRev.stageIndex + 1} · ${updatedRev.intervalDays}d`;
            }
          } else {
            const reverted = revertRevisionReviewByDate(rev, targetDate);
            if (reverted) {
              db.revisions[revIdx] = reverted;
              block.meta = `S${reverted.stageIndex + 1} · ${reverted.intervalDays}d`;
            }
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
  let priorEwma: number;
  if (existingEntry?.prevEwma !== undefined) {
    priorEwma = existingEntry.prevEwma;
  } else {
    const priorEntry = [...sortedBefore].reverse().find((h) => h.date < targetDate);
    priorEwma = priorEntry
      ? priorEntry.ewmaAfter
      : sortedBefore.length > 0
        ? 1.0
        : (db.meta.currentPaceFactor || 1.0);
  }
  const previousEwma = clampPaceFactor(priorEwma);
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
  const completedKeys = deps.assignedKeysForDay(plan);

  const nextToday = addDays(targetDate, 1);
  const futurePlans = deps.buildScheduleFromDate(db, nextToday, horizonDays, {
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
export function runReopenDay(
  db: AppDatabase,
  targetDate: string,
  horizonDays: number,
  deps: Pick<CloseDayDeps, 'assignedKeysForDay' | 'buildScheduleFromDate'>,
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

  const todayKeys = deps.assignedKeysForDay(plan);
  const futurePlans = deps.buildScheduleFromDate(
    db,
    addDays(targetDate, 1),
    Math.max(1, horizonDays - 1),
    {
      paceFactor: restoredEwma,
      preserveExistingLocked: true,
      alreadyAssignedKeys: todayKeys,
    },
  );

  return {
    reopenedDate: targetDate,
    previousEwma,
    restoredEwma,
    recalculatedDates: futurePlans.map((p) => p.date),
    timetable: [plan, ...futurePlans],
  };
}
