import type { BlockStatus, CloseDayRequest, ConfidenceLevel, TimetableGoalMode } from '@shared/types';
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
} from '@shared/services/scheduler';
import { isValidIsoDate, parseFiniteInt } from '@shared/services/validation';
import { addDays } from '@shared/services/dateUtils';
import { getDemoDatabase, getDemoTodayLocal, mutateDemoDatabase, saveDemoDatabase } from '../demoStore';
import { DemoHttpError, type DemoRouteContext, matchPath, NOT_HANDLED } from './shared';

export function handleTimetableRoute({ method, pathname, b }: DemoRouteContext): unknown {
  if (method === 'GET' && pathname === '/timetable') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(db, today, 14);
    if (changed) saveDemoDatabase(db);
    return {
      today,
      currentPaceFactor: db.meta.currentPaceFactor,
      paceHistory: db.meta.paceHistory,
      todayPlan,
      futurePlans,
      countdown: computeCountdown(db, today),
      goalSummary: computeGoalSummary(db, today),
    };
  }
  if (method === 'PATCH' && pathname === '/timetable/goal') {
    const validModes: TimetableGoalMode[] = ['hours_per_day', 'active_in_days', 'syllabus_in_days'];
    if (b.mode !== undefined && !validModes.includes(b.mode as TimetableGoalMode)) {
      throw new DemoHttpError('Invalid goal mode.', 400);
    }
    if (b.targetDate !== undefined && b.targetDate !== null && b.targetDate !== '' && !isValidIsoDate(b.targetDate)) {
      throw new DemoHttpError('targetDate must be a valid YYYY-MM-DD date.', 400);
    }
    if (b.targetDays !== undefined) {
      const n = Number(b.targetDays);
      if (!Number.isFinite(n) || n < 1 || n > 730) {
        throw new DemoHttpError('targetDays must be a number between 1 and 730.', 400);
      }
    }
    if (
      b.subjectTargetDates !== undefined &&
      (!b.subjectTargetDates || typeof b.subjectTargetDates !== 'object' || Array.isArray(b.subjectTargetDates))
    ) {
      throw new DemoHttpError('subjectTargetDates must be an object map.', 400);
    }
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const goal = getEffectiveGoal(db.settings);
      if (b.mode !== undefined) goal.mode = b.mode as TimetableGoalMode;
      if (b.targetDays !== undefined) goal.targetDate = addDays(today, Math.round(Number(b.targetDays)));
      else if (b.targetDate === null || b.targetDate === '') goal.targetDate = undefined;
      else if (b.targetDate !== undefined) goal.targetDate = b.targetDate as string;
      else if (b.mode === 'hours_per_day') goal.targetDate = undefined;
      if (b.includeDpps !== undefined) goal.includeDpps = Boolean(b.includeDpps);
      if (b.includePyqs !== undefined) goal.includePyqs = Boolean(b.includePyqs);
      if (b.includeRevisions !== undefined) goal.includeRevisions = Boolean(b.includeRevisions);
      if (b.includeTests !== undefined) goal.includeTests = Boolean(b.includeTests);
      db.settings.timetableGoal = goal;
      const valid = new Set(db.subjects.map((s) => s.id));
      if (Array.isArray(b.activeSubjectIds)) {
        db.settings.activeSubjectIds = [
          ...new Set(b.activeSubjectIds.filter((id): id is string => typeof id === 'string' && valid.has(id))),
        ];
      }
      if (b.subjectTargetDates && typeof b.subjectTargetDates === 'object') {
        const nextDates = { ...(db.settings.subjectTargetDates ?? {}) };
        for (const [sid, val] of Object.entries(b.subjectTargetDates as Record<string, unknown>)) {
          if (!valid.has(sid)) continue;
          if (val === null || val === '') delete nextDates[sid];
          else if (isValidIsoDate(val)) nextDates[sid] = val;
        }
        db.settings.subjectTargetDates = nextDates;
      }
      const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
      return { today, settings: db.settings, todayPlan, futurePlans, goalSummary: computeGoalSummary(db, today), countdown: computeCountdown(db, today) };
    });
  }
  if (method === 'POST' && pathname === '/timetable/rebuild-today') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
      return { today, todayPlan, futurePlans, goalSummary: computeGoalSummary(db, today), countdown: computeCountdown(db, today) };
    });
  }
  if (method === 'POST' && pathname === '/timetable/recalculate') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const futurePlans = recalculateFutureOnly(db, today, 13);
      const todayPlan = db.timetable[today];
      return { today, frozenToday: todayPlan?.frozen ?? false, currentPaceFactor: db.meta.currentPaceFactor, todayPlan, futurePlans };
    });
  }
  if (method === 'POST' && pathname === '/timetable/close-day') {
    const body = b as CloseDayRequest;
    if (body.date !== undefined && body.date !== '' && !isValidIsoDate(body.date)) {
      throw new DemoHttpError('date must be a valid YYYY-MM-DD date.', 400);
    }
    let sanitizedTotal: number | undefined;
    if (body.totalActualMinutes !== undefined && body.totalActualMinutes !== null) {
      const parsed = parseFiniteInt(body.totalActualMinutes, 1, undefined, false);
      if (parsed === null) {
        throw new DemoHttpError('totalActualMinutes must be a positive finite number.', 400);
      }
      sanitizedTotal = parsed;
    }
    let sanitizedOverrides: CloseDayRequest['blockOverrides'];
    if (body.blockOverrides !== undefined) {
      if (!Array.isArray(body.blockOverrides)) {
        throw new DemoHttpError('blockOverrides must be an array.', 400);
      }
      sanitizedOverrides = [];
      for (const ov of body.blockOverrides) {
        if (!ov || typeof ov !== 'object' || typeof ov.blockId !== 'string' || !ov.blockId.trim()) {
          throw new DemoHttpError('Each blockOverride requires a string blockId.', 400);
        }
        if (ov.completed !== undefined && typeof ov.completed !== 'boolean') {
          throw new DemoHttpError('blockOverrides[].completed must be a boolean.', 400);
        }
        let actualMinutes: number | undefined;
        if (ov.actualMinutes !== undefined && ov.actualMinutes !== null) {
          const parsed = parseFiniteInt(ov.actualMinutes, 1, undefined, false);
          if (parsed === null) {
            throw new DemoHttpError('blockOverrides[].actualMinutes must be a positive finite number.', 400);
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
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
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
  }

  let params = matchPath('/timetable/days/:date/reopen', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      return reopenDay(db, params!.date, 14, today);
    });
  }

  params = matchPath('/timetable/days/:date/blocks', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const res = addManualBlockToDate(db, params!.date, b as unknown as Parameters<typeof addManualBlockToDate>[2]);
      recalculateFutureOnly(db, today, 13);
      return {
        ...res,
        today,
        todayPlan: db.timetable[today],
        goalSummary: computeGoalSummary(db, today),
      };
    });
  }

  params = matchPath('/timetable/days/:date/blocks/:blockId/defer', pathname);
  if (params && method === 'POST') {
    if (!isValidIsoDate(params.date)) {
      throw new DemoHttpError('Invalid date parameter (expected YYYY-MM-DD).', 400);
    }
    if (!isValidIsoDate(b.toDate)) {
      throw new DemoHttpError('toDate must be a valid YYYY-MM-DD date.', 400);
    }
    const targetDate = b.toDate;
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const deferred = deferBlockToDate(db, params!.date, params!.blockId, targetDate);
      recalculateFutureOnly(db, today, 13);
      return { ...deferred, today };
    });
  }

  params = matchPath('/timetable/days/:date/blocks/:blockId', pathname);
  if (params && method === 'DELETE') {
    if (!isValidIsoDate(params.date)) {
      throw new DemoHttpError('Invalid date parameter (expected YYYY-MM-DD).', 400);
    }
    return mutateDemoDatabase((db) => {
      const updated = removeBlockFromDate(db, params!.date, params!.blockId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, plan: updated };
    });
  }
  if (params && method === 'PATCH') {
    if (b.confidence !== undefined && !['low', 'medium', 'high'].includes(String(b.confidence))) {
      throw new DemoHttpError("confidence must be 'low', 'medium', or 'high'.", 400);
    }
    if (b.actualMinutes !== undefined && b.actualMinutes !== null) {
      const n = Number(b.actualMinutes);
      if (!Number.isFinite(n) || n < 1) {
        throw new DemoHttpError('actualMinutes must be a positive finite number or null.', 400);
      }
    }
    return mutateDemoDatabase((db) => {
      if (!Object.hasOwn(db.timetable, params!.date)) {
        throw new DemoHttpError('Day plan not found.', 404);
      }
      const plan = db.timetable[params!.date];
      if (!plan) throw new DemoHttpError('Day plan not found.', 404);
      if (plan.closed) {
        throw new DemoHttpError('Day is closed. Undo close (reopen) before editing blocks.', 409);
      }
      const block = plan.blocks.find((x) => x.id === params!.blockId);
      if (!block) throw new DemoHttpError('Block not found.', 404);
      let timingChanged = false;
      const nextStatus =
        typeof b.status === 'string' && ['pending', 'completed', 'skipped'].includes(b.status)
          ? (b.status as BlockStatus)
          : undefined;
      if (b.locked !== undefined) block.locked = Boolean(b.locked);
      if (b.actualMinutes !== undefined) {
        block.actualMinutes = b.actualMinutes === null ? undefined : Math.max(1, Math.round(Number(b.actualMinutes)));
        timingChanged = true;
      }
      if (nextStatus) {
        const wasCompleted = block.status === 'completed';
        block.status = nextStatus;
        block.completedAt =
          nextStatus === 'completed'
            ? wasCompleted && block.completedAt
              ? block.completedAt
              : new Date().toISOString()
            : undefined;
        timingChanged = true;
      }
      if (timingChanged) {
        block.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(block, db.meta.currentPaceFactor || 1.0);
        recomputeDayTotals(plan);
      }
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const autoAddedRevision = mirrorBlockToEntity(db, block, params!.date, {
        status: nextStatus,
        updateActualMinutes: b.actualMinutes !== undefined,
        confidence: b.confidence as ConfidenceLevel | undefined,
        syncOtherPlans: syncBlocksForEntity,
      });
      return {
        block,
        plan,
        autoAddedRevision,
        goalSummary: computeGoalSummary(db, today),
        countdown: computeCountdown(db, today),
      };
    });
  }

  return NOT_HANDLED;
}
