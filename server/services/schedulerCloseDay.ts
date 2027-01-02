import type {
  AppDatabase,
  BlockStatus,
  CloseDayRequest,
  CloseDayResult,
  ConfidenceLevel,
  DayPlan,
  ReopenDayResult,
  ScheduledBlock,
} from '../types.js';
import { clampDesiredRetention } from './fsrs.js';
import {
  addDays,
  findMatchingRevisionIndex,
  maybeAutoAddChapterToRevision,
  revertRevisionReviewByDate,
  upsertRevisionReviewByDate,
} from './spacedRepetition.js';
import {
  clampPaceFactor,
  computeBlockEffectiveAdjustedMinutes,
  computeEwma,
  DEFAULT_EWMA_ALPHA,
  getCapacityForDate,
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

export interface MirrorBlockOptions {
  status?: BlockStatus;
  updateActualMinutes?: boolean;
  confidence?: ConfidenceLevel;
  syncOtherPlans?: (
    db: AppDatabase,
    match: { lectureId?: string; dppId?: string; testId?: string },
    updates: {
      status?: BlockStatus;
      completedAt?: string | undefined;
      actualMinutes?: number | null;
      plannedMinutes?: number;
    },
  ) => DayPlan[];
}

/**
 * Mirrors block completion and actualMinutes onto the linked lecture, DPP, planned test,
 * or spaced-repetition row. Shared by single-block PATCH and Close Day overrides.
 */
export function mirrorBlockToEntity(
  db: AppDatabase,
  block: ScheduledBlock,
  date: string,
  opts: MirrorBlockOptions,
): boolean {
  let autoAddedRevision = false;
  const status = opts.status;
  const hasStatusUpdate = status !== undefined && ['pending', 'completed', 'skipped'].includes(status);
  const shouldWriteActual = Boolean(opts.updateActualMinutes);

  const findSubject = () => db.subjects.find((s) => s.id === block.subjectId);

  if (block.lectureId && (hasStatusUpdate || shouldWriteActual)) {
    let foundSubj = findSubject();
    let foundCh = foundSubj?.chapters.find((c) => c.id === block.chapterId);
    let foundLec = foundCh?.lectures.find((l) => l.id === block.lectureId);
    if (!foundLec) {
      for (const s of db.subjects) {
        for (const ch of s.chapters) {
          const lec = ch.lectures.find((l) => l.id === block.lectureId);
          if (lec) {
            foundSubj = s;
            foundCh = ch;
            foundLec = lec;
            break;
          }
        }
        if (foundLec) break;
      }
    }
    if (foundSubj && foundCh && foundLec) {
      if (hasStatusUpdate) {
        foundLec.completed = status === 'completed';
        foundLec.completedAt = foundLec.completed ? block.completedAt : undefined;
        if (foundLec.completed) {
          autoAddedRevision = maybeAutoAddChapterToRevision(db, foundSubj, foundCh, date);
        }
      }
      if (shouldWriteActual) {
        foundLec.actualMinutes = block.actualMinutes;
      } else if (status === 'completed' && block.actualMinutes !== undefined) {
        foundLec.actualMinutes = block.actualMinutes;
      }
      opts.syncOtherPlans?.(
        db,
        { lectureId: foundLec.id },
        {
          ...(hasStatusUpdate
            ? { status: foundLec.completed ? 'completed' : 'pending', completedAt: foundLec.completedAt }
            : {}),
          ...(shouldWriteActual ? { actualMinutes: block.actualMinutes ?? null } : {}),
        },
      );
    }
  }

  if (block.dppId && (hasStatusUpdate || shouldWriteActual)) {
    let foundDpp = findSubject()?.dpps.find((d) => d.id === block.dppId);
    if (!foundDpp) {
      for (const s of db.subjects) {
        const hit = s.dpps.find((d) => d.id === block.dppId);
        if (hit) {
          foundDpp = hit;
          break;
        }
      }
    }
    if (foundDpp) {
      if (hasStatusUpdate) {
        foundDpp.completed = status === 'completed';
        foundDpp.completedAt = foundDpp.completed ? block.completedAt : undefined;
      }
      if (shouldWriteActual) {
        foundDpp.actualMinutes = block.actualMinutes;
      } else if (status === 'completed' && block.actualMinutes !== undefined) {
        foundDpp.actualMinutes = block.actualMinutes;
      }
      opts.syncOtherPlans?.(
        db,
        { dppId: foundDpp.id },
        {
          ...(hasStatusUpdate
            ? { status: foundDpp.completed ? 'completed' : 'pending', completedAt: foundDpp.completedAt }
            : {}),
          ...(shouldWriteActual ? { actualMinutes: block.actualMinutes ?? null } : {}),
        },
      );
    }
  }

  if (block.testId && (hasStatusUpdate || shouldWriteActual)) {
    let foundTest = findSubject()?.plannedTests?.find((t) => t.id === block.testId);
    if (!foundTest) {
      for (const s of db.subjects) {
        const hit = s.plannedTests?.find((t) => t.id === block.testId);
        if (hit) {
          foundTest = hit;
          break;
        }
      }
    }
    if (foundTest) {
      if (hasStatusUpdate) {
        foundTest.completed = status === 'completed';
        foundTest.completedAt = foundTest.completed ? block.completedAt : undefined;
      }
      if (shouldWriteActual) {
        foundTest.actualMinutes = block.actualMinutes;
      } else if (status === 'completed' && block.actualMinutes !== undefined) {
        foundTest.actualMinutes = block.actualMinutes;
      }
      opts.syncOtherPlans?.(
        db,
        { testId: foundTest.id },
        {
          ...(hasStatusUpdate
            ? { status: foundTest.completed ? 'completed' : 'pending', completedAt: foundTest.completedAt }
            : {}),
          ...(shouldWriteActual ? { actualMinutes: block.actualMinutes ?? null } : {}),
        },
      );
    }
  }

  const effectiveRevStatus =
    status && ['pending', 'completed', 'skipped'].includes(status)
      ? status
      : opts.confidence !== undefined && block.status === 'completed'
        ? 'completed'
        : undefined;
  if ((block.type === 'revision' || block.revisionId) && effectiveRevStatus) {
    const revIdx = findMatchingRevisionIndex(db.revisions, block);
    if (revIdx !== -1) {
      const rev = db.revisions[revIdx];
      if (block.revisionId !== rev.id) {
        block.revisionId = rev.id;
      }
      if (effectiveRevStatus === 'completed') {
        const alreadyLogged = (rev.history || []).some((h) => h.date === date);
        if (!alreadyLogged || opts.confidence !== undefined) {
          const dr = clampDesiredRetention(db.settings.srDesiredRetention);
          const effectiveConfidence = opts.confidence ?? 'medium';
          const updatedRev = upsertRevisionReviewByDate(
            rev,
            effectiveConfidence,
            date,
            undefined,
            dr,
          );
          db.revisions[revIdx] = updatedRev;
          block.meta = `S${updatedRev.stageIndex + 1} · ${updatedRev.intervalDays}d`;
          block.confidence = effectiveConfidence;
        }
      } else {
        const reverted = revertRevisionReviewByDate(rev, date);
        if (reverted) {
          db.revisions[revIdx] = reverted;
          block.meta = `S${reverted.stageIndex + 1} · ${reverted.intervalDays}d`;
        }
        delete block.confidence;
      }
    }
  }

  return autoAddedRevision;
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
    (targetDate === defaultToday
      ? deps.ensureTimetableInitialized(db, targetDate, horizonDays).todayPlan
      : (db.timetable[targetDate] = {
          date: targetDate,
          frozen: true,
          closed: false,
          capacityMinutes: getCapacityForDate(targetDate, db.settings),
          plannedMinutes: 0,
          adjustedMinutes: 0,
          blocks: [],
        }));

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
      // Mirror onto underlying lecture, DPP, planned test, or FSRS revision row if linked.
      mirrorBlockToEntity(db, block, targetDate, {
        status: ov.completed !== undefined ? (ov.completed ? 'completed' : 'pending') : undefined,
        updateActualMinutes: isBlockCompleted && hasValidActual,
        syncOtherPlans: deps.syncBlocksForEntity,
      });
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
  const rawNextToday = addDays(targetDate, 1);
  const rebuildStart =
    targetDate < defaultToday ? addDays(defaultToday, 1) : rawNextToday;
  const alreadyAssignedKeys = new Set<string>(completedKeys);
  if (targetDate < defaultToday) {
    for (const k of deps.assignedKeysForDay(db.timetable[defaultToday])) {
      alreadyAssignedKeys.add(k);
    }
  }

  const nextToday = rebuildStart;
  const futurePlans = deps.buildScheduleFromDate(db, nextToday, horizonDays, {
    paceFactor: db.meta.currentPaceFactor,
    preserveExistingLocked: true,
    alreadyAssignedKeys,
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
  defaultToday?: string,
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
  const rawNext = addDays(targetDate, 1);
  const rebuildStart =
    defaultToday && targetDate < defaultToday ? addDays(defaultToday, 1) : rawNext;
  const alreadyAssignedKeys = new Set<string>(todayKeys);
  if (defaultToday && targetDate < defaultToday) {
    for (const k of deps.assignedKeysForDay(db.timetable[defaultToday])) {
      alreadyAssignedKeys.add(k);
    }
  }
  const futurePlans = deps.buildScheduleFromDate(
    db,
    rebuildStart,
    Math.max(1, horizonDays - 1),
    {
      paceFactor: restoredEwma,
      preserveExistingLocked: true,
      alreadyAssignedKeys,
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
