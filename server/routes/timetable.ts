import { Router } from 'express';
import type { BlockStatus, CloseDayRequest, ConfidenceLevel, TimetableGoalMode } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase, saveDatabase } from '../store.js';
import {
  addManualBlockToDate,
  closeDay,
  computeBlockEffectiveAdjustedMinutes,
  computeCountdown,
  computeGoalSummary,
  deferBlockToDate,
  ensureTimetableInitialized,
  getEffectiveGoal,
  mirrorBlockToEntity,
  rebuildTodayPlan,
  recalculateFutureOnly,
  recomputeDayTotals,
  removeBlockFromDate,
  reopenDay,
  syncBlocksForEntity,
} from '../services/scheduler.js';
import { isValidIsoDate, parseFiniteInt } from '../services/validation.js';
import { addDays } from '../services/spacedRepetition.js';
import { scheduleTickTickTaskSync } from '../services/ticktickTaskSync.js';

const GOAL_MODES: TimetableGoalMode[] = ['hours_per_day', 'active_in_days', 'syllabus_in_days'];

export const timetableRouter = Router();

timetableRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(db, today, 14);
  if (changed) {
    saveDatabase(db);
    scheduleTickTickTaskSync('rollover');
  }
  const countdown = computeCountdown(db, today);
  const goalSummary = computeGoalSummary(db, today);
  res.json({
    today,
    currentPaceFactor: db.meta.currentPaceFactor,
    paceHistory: db.meta.paceHistory,
    todayPlan,
    futurePlans,
    countdown,
    goalSummary,
  });
});

timetableRouter.patch('/goal', (req, res) => {
  const body = (req.body ?? {}) as {
    mode?: TimetableGoalMode;
    targetDate?: string | null;
    targetDays?: number;
    includeDpps?: boolean;
    includePyqs?: boolean;
    includeRevisions?: boolean;
    includeTests?: boolean;
    activeSubjectIds?: string[];
    subjectTargetDates?: Record<string, string | null>;
  };

  if (body.mode !== undefined && !GOAL_MODES.includes(body.mode)) {
    res.status(400).json({ error: 'Invalid goal mode.' });
    return;
  }
  if (body.targetDate !== undefined && body.targetDate !== null && body.targetDate !== '' && !isValidIsoDate(body.targetDate)) {
    res.status(400).json({ error: 'targetDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  if (body.targetDays !== undefined) {
    const n = Number(body.targetDays);
    if (!Number.isFinite(n) || n < 1 || n > 730) {
      res.status(400).json({ error: 'targetDays must be a number between 1 and 730.' });
      return;
    }
  }
  if (body.subjectTargetDates !== undefined && (!body.subjectTargetDates || typeof body.subjectTargetDates !== 'object' || Array.isArray(body.subjectTargetDates))) {
    res.status(400).json({ error: 'subjectTargetDates must be an object map.' });
    return;
  }

  const payload = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    const goal = getEffectiveGoal(db.settings);

    if (body.mode !== undefined) goal.mode = body.mode;
    if (body.targetDays !== undefined) {
      goal.targetDate = addDays(today, Math.round(Number(body.targetDays)));
    } else if (body.targetDate === null || body.targetDate === '') {
      goal.targetDate = undefined;
    } else if (body.targetDate !== undefined) {
      goal.targetDate = body.targetDate;
    } else if (body.mode === 'hours_per_day') {
      goal.targetDate = undefined;
    }
    if (body.includeDpps !== undefined) goal.includeDpps = Boolean(body.includeDpps);
    if (body.includePyqs !== undefined) goal.includePyqs = Boolean(body.includePyqs);
    if (body.includeRevisions !== undefined) goal.includeRevisions = Boolean(body.includeRevisions);
    if (body.includeTests !== undefined) goal.includeTests = Boolean(body.includeTests);
    db.settings.timetableGoal = goal;

    const validSubjectIds = new Set(db.subjects.map((s) => s.id));
    if (Array.isArray(body.activeSubjectIds)) {
      db.settings.activeSubjectIds = [
        ...new Set(body.activeSubjectIds.filter((id): id is string => typeof id === 'string' && validSubjectIds.has(id))),
      ];
    }

    if (body.subjectTargetDates) {
      const nextDates: Record<string, string> = { ...(db.settings.subjectTargetDates ?? {}) };
      for (const [subjId, val] of Object.entries(body.subjectTargetDates)) {
        if (!validSubjectIds.has(subjId)) continue;
        if (val === null || val === '') {
          delete nextDates[subjId];
        } else if (isValidIsoDate(val)) {
          nextDates[subjId] = val;
        }
      }
      db.settings.subjectTargetDates = nextDates;
    }

    // Immediate refresh of Today's uncompleted/unlocked blocks on explicit user goal/active-list change.
    const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
    const goalSummary = computeGoalSummary(db, today);
    const countdown = computeCountdown(db, today);
    return { today, settings: db.settings, todayPlan, futurePlans, goalSummary, countdown };
  });

  scheduleTickTickTaskSync('goal');
  res.json(payload);
});

timetableRouter.post('/rebuild-today', (_req, res) => {
  const payload = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
    const goalSummary = computeGoalSummary(db, today);
    const countdown = computeCountdown(db, today);
    return { today, todayPlan, futurePlans, goalSummary, countdown };
  });
  scheduleTickTickTaskSync('rebuild_today');
  res.json(payload);
});

timetableRouter.post('/days/:date/blocks', (req, res) => {
  if (!isValidIsoDate(req.params.date)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }
  const body = (req.body ?? {}) as {
    type?: 'lecture' | 'dpp' | 'revision' | 'test';
    subjectId?: string;
    chapterId?: string;
    lectureId?: string;
    dppId?: string;
    revisionId?: string;
    testId?: string;
    pyqTestId?: string;
    pyqDailyDate?: string;
  };
  if (!body.type || !['lecture', 'dpp', 'revision', 'test'].includes(body.type)) {
    res.status(400).json({ error: 'type must be lecture, dpp, revision, or test.' });
    return;
  }
  if (!body.subjectId && body.type !== 'revision' && !body.pyqDailyDate && !body.pyqTestId) {
    res.status(400).json({ error: 'subjectId is required.' });
    return;
  }

  try {
    const result = mutateDatabase((db) => {
      const added = addManualBlockToDate(db, req.params.date, {
        type: body.type!,
        subjectId: body.subjectId || '',
        chapterId: body.chapterId,
        lectureId: body.lectureId,
        dppId: body.dppId,
        revisionId: body.revisionId,
        testId: body.testId,
        pyqTestId: body.pyqTestId,
        pyqDailyDate: body.pyqDailyDate,
      });
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
      return added;
    });
    scheduleTickTickTaskSync('add_block');
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add block.' });
  }
});

timetableRouter.delete('/days/:date/blocks/:blockId', (req, res) => {
  if (!isValidIsoDate(req.params.date)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }
  try {
    const plan = mutateDatabase((db) => {
      const updated = removeBlockFromDate(db, req.params.date, req.params.blockId);
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
      return updated;
    });
    scheduleTickTickTaskSync('remove_block');
    res.json({ deleted: true, plan });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove block.' });
  }
});

timetableRouter.post('/days/:date/blocks/:blockId/defer', (req, res) => {
  if (!isValidIsoDate(req.params.date)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }
  const toDate = (req.body as { toDate?: unknown } | undefined)?.toDate;
  if (!isValidIsoDate(toDate)) {
    res.status(400).json({ error: 'toDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  try {
    const result = mutateDatabase((db) => {
      const deferred = deferBlockToDate(db, req.params.date, req.params.blockId, toDate);
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
      return deferred;
    });
    scheduleTickTickTaskSync('defer_block');
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to defer block.' });
  }
});

timetableRouter.post('/recalculate', (_req, res) => {
  const payload = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    const { todayPlan } = ensureTimetableInitialized(db, today, 14);
    const futurePlans = recalculateFutureOnly(db, today, 13);
    return {
      today,
      frozenToday: todayPlan.frozen,
      currentPaceFactor: db.meta.currentPaceFactor,
      todayPlan,
      futurePlans,
    };
  });
  scheduleTickTickTaskSync('recalculate');
  res.json(payload);
});

timetableRouter.patch('/days/:date/blocks/:blockId', (req, res) => {
  if (!isValidIsoDate(req.params.date)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }
  const { status, locked, actualMinutes, confidence } = req.body as {
    status?: BlockStatus;
    locked?: boolean;
    actualMinutes?: number | null;
    confidence?: ConfidenceLevel;
  };

  if (confidence !== undefined && !['low', 'medium', 'high'].includes(confidence)) {
    res.status(400).json({ error: "confidence must be 'low', 'medium', or 'high'." });
    return;
  }

  if (actualMinutes !== undefined && actualMinutes !== null) {
    const n = Number(actualMinutes);
    if (!Number.isFinite(n) || n < 1) {
      res.status(400).json({ error: 'actualMinutes must be a positive finite number or null.' });
      return;
    }
  }

  const existingPlan = Object.hasOwn(getDatabase().timetable, req.params.date)
    ? getDatabase().timetable[req.params.date]
    : undefined;
  if (!existingPlan) {
    res.status(404).json({ error: 'Scheduled block not found.' });
    return;
  }
  if (existingPlan.closed) {
    res.status(409).json({ error: 'Day is closed. Undo close (reopen) before editing blocks.' });
    return;
  }

  const result = mutateDatabase((db) => {
    if (!Object.hasOwn(db.timetable, req.params.date)) return null;
    const plan = db.timetable[req.params.date];
    if (!plan) return null;
    if (plan.closed) return null;
    const block = plan.blocks.find((b) => b.id === req.params.blockId);
    if (!block) return null;

    let timingChanged = false;

    if (locked !== undefined) {
      block.locked = Boolean(locked);
    }
    if (actualMinutes !== undefined) {
      block.actualMinutes =
        actualMinutes === null ? undefined : Math.max(1, Math.round(Number(actualMinutes)));
      timingChanged = true;
    }
    if (status && ['pending', 'completed', 'skipped'].includes(status)) {
      const wasCompleted = block.status === 'completed';
      block.status = status;
      block.completedAt =
        status === 'completed'
          ? wasCompleted && block.completedAt
            ? block.completedAt
            : new Date().toISOString()
          : undefined;
      timingChanged = true;
    }

    if (timingChanged) {
      block.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(
        block,
        db.meta.currentPaceFactor || 1.0,
      );
      recomputeDayTotals(plan);
    }

    // Mirror completion, actualMinutes, and revision ratings onto linked entities without shifting Frozen Today
    const autoAddedRevision = mirrorBlockToEntity(db, block, req.params.date, {
      status,
      updateActualMinutes: actualMinutes !== undefined,
      confidence,
      syncOtherPlans: syncBlocksForEntity,
    });

    // Notice: we NEVER re-pack today's frozen plan here!
    return { plan, block, autoAddedRevision };
  });

  if (!result) {
    res.status(404).json({ error: 'Scheduled block not found.' });
    return;
  }
  if (status !== undefined || actualMinutes !== undefined) {
    scheduleTickTickTaskSync('block_patch');
  }
  res.json(result);
});

timetableRouter.post('/close-day', (req, res) => {
  const body = (req.body ?? {}) as CloseDayRequest;
  if (body.date !== undefined && body.date !== '' && !isValidIsoDate(body.date)) {
    res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
    return;
  }
  let sanitizedTotal: number | undefined;
  if (body.totalActualMinutes !== undefined && body.totalActualMinutes !== null) {
    const parsed = parseFiniteInt(body.totalActualMinutes, 1, undefined, false);
    if (parsed === null) {
      res.status(400).json({ error: 'totalActualMinutes must be a positive finite number.' });
      return;
    }
    sanitizedTotal = parsed;
  }
  let sanitizedOverrides: CloseDayRequest['blockOverrides'];
  if (body.blockOverrides !== undefined) {
    if (!Array.isArray(body.blockOverrides)) {
      res.status(400).json({ error: 'blockOverrides must be an array.' });
      return;
    }
    sanitizedOverrides = [];
    for (const ov of body.blockOverrides) {
      if (!ov || typeof ov !== 'object' || typeof ov.blockId !== 'string' || !ov.blockId.trim()) {
        res.status(400).json({ error: 'Each blockOverride requires a string blockId.' });
        return;
      }
      if (ov.completed !== undefined && typeof ov.completed !== 'boolean') {
        res.status(400).json({ error: 'blockOverrides[].completed must be a boolean.' });
        return;
      }
      let actualMinutes: number | undefined;
      if (ov.actualMinutes !== undefined && ov.actualMinutes !== null) {
        const parsed = parseFiniteInt(ov.actualMinutes, 1, undefined, false);
        if (parsed === null) {
          res.status(400).json({ error: 'blockOverrides[].actualMinutes must be a positive finite number.' });
          return;
        }
        actualMinutes = parsed;
      }
      sanitizedOverrides.push({
        blockId: ov.blockId,
        actualMinutes,
        completed: ov.completed,
      });
    }
  }
  const result = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    return closeDay(
      db,
      {
        date: body.date,
        totalActualMinutes: sanitizedTotal,
        blockOverrides: sanitizedOverrides,
        note: typeof body.note === 'string' ? body.note : undefined,
      },
      today,
      14,
    );
  });
  scheduleTickTickTaskSync('close_day');
  res.json(result);
});

timetableRouter.post('/days/:date/reopen', (req, res) => {
  if (!isValidIsoDate(req.params.date)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }
  try {
    const result = mutateDatabase((db) => {
      const today = getTodayLocal(db.settings.timezoneOffset);
      return reopenDay(db, req.params.date, 14, today);
    });
    scheduleTickTickTaskSync('reopen_day');
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reopen day.' });
  }
});
