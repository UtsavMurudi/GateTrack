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
import { isValidIsoDate } from '@shared/services/validation';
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
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const goal = getEffectiveGoal(db.settings);
      if (b.mode) goal.mode = b.mode as TimetableGoalMode;
      if (typeof b.targetDays === 'number') goal.targetDate = addDays(today, Math.round(b.targetDays));
      else if (b.targetDate === null || b.targetDate === '') goal.targetDate = undefined;
      else if (typeof b.targetDate === 'string') goal.targetDate = b.targetDate;
      if (b.includeDpps !== undefined) goal.includeDpps = Boolean(b.includeDpps);
      if (b.includePyqs !== undefined) goal.includePyqs = Boolean(b.includePyqs);
      if (b.includeRevisions !== undefined) goal.includeRevisions = Boolean(b.includeRevisions);
      if (b.includeTests !== undefined) goal.includeTests = Boolean(b.includeTests);
      db.settings.timetableGoal = goal;
      if (Array.isArray(b.activeSubjectIds)) {
        const valid = new Set(db.subjects.map((s) => s.id));
        db.settings.activeSubjectIds = [...new Set((b.activeSubjectIds as string[]).filter((id) => valid.has(id)))];
      }
      if (b.subjectTargetDates && typeof b.subjectTargetDates === 'object') {
        const nextDates = { ...(db.settings.subjectTargetDates ?? {}) };
        for (const [sid, val] of Object.entries(b.subjectTargetDates as Record<string, string | null>)) {
          if (!val) delete nextDates[sid];
          else nextDates[sid] = val;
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
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      return closeDay(db, b as CloseDayRequest, today);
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
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const targetDate = typeof b.toDate === 'string' && isValidIsoDate(b.toDate)
        ? b.toDate
        : addDays(params!.date, 1);
      const deferred = deferBlockToDate(db, params!.date, params!.blockId, targetDate);
      recalculateFutureOnly(db, today, 13);
      return { ...deferred, today };
    });
  }

  params = matchPath('/timetable/days/:date/blocks/:blockId', pathname);
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => removeBlockFromDate(db, params!.date, params!.blockId));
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
        block.status = nextStatus;
        block.completedAt = block.status === 'completed' ? new Date().toISOString() : undefined;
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
