import { Router } from 'express';
import type { BlockStatus, CloseDayRequest, ConfidenceLevel, TimetableGoalMode } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase, saveDatabase } from '../store.js';
import {
  addManualBlockToDate,
  closeDay,
  computeBlockEffectiveAdjustedMinutes,
  computeCountdown,
  computeGoalSummary,
  ensureTimetableInitialized,
  getEffectiveGoal,
  rebuildTodayPlan,
  recalculateFutureOnly,
  recomputeDayTotals,
  removeBlockFromDate,
  reopenDay,
} from '../services/scheduler.js';
import { isValidIsoDate, parseFiniteInt } from '../services/validation.js';
import {
  addDays,
  applyFsrsRevisionReview,
  findMatchingRevisionIndex,
  maybeAutoAddChapterToRevision,
  revertRevisionReviewByDate,
} from '../services/spacedRepetition.js';
import { clampDesiredRetention } from '../services/fsrs.js';
import {
  computeActivePrereqWarnings,
  computeRecommendedSubjectOrder,
} from '../services/prereqs.js';

const GOAL_MODES: TimetableGoalMode[] = ['hours_per_day', 'active_in_days', 'syllabus_in_days'];

export const timetableRouter = Router();

timetableRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(db, today, 14);
  if (changed) saveDatabase(db);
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

  res.json(payload);
});

timetableRouter.get('/prerequisites', (_req, res) => {
  const db = getDatabase();
  const ordered = computeRecommendedSubjectOrder(db.subjects).map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
  }));
  const warnings = computeActivePrereqWarnings(db);
  res.json({ recommendedOrder: ordered, warnings });
});

timetableRouter.post('/rebuild-today', (_req, res) => {
  const payload = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
    const goalSummary = computeGoalSummary(db, today);
    const countdown = computeCountdown(db, today);
    return { today, todayPlan, futurePlans, goalSummary, countdown };
  });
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
  };
  if (!body.type || !['lecture', 'dpp', 'revision', 'test'].includes(body.type)) {
    res.status(400).json({ error: 'type must be lecture, dpp, revision, or test.' });
    return;
  }
  if (!body.subjectId && body.type !== 'revision') {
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
      });
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
      return added;
    });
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
    res.json({ deleted: true, plan });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove block.' });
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
  res.json(payload);
});

timetableRouter.patch('/days/:date/blocks/:blockId', (req, res) => {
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

  const result = mutateDatabase((db) => {
    const plan = db.timetable[req.params.date];
    if (!plan) return null;
    const block = plan.blocks.find((b) => b.id === req.params.blockId);
    if (!block) return null;

    let autoAddedRevision = false;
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
      block.status = status;
      block.completedAt = status === 'completed' ? new Date().toISOString() : undefined;
      timingChanged = true;
    }

    if (timingChanged) {
      block.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(
        block,
        db.meta.currentPaceFactor || 1.0,
      );
      recomputeDayTotals(plan);
    }

    // Mirror lecture/DPP completion and actualMinutes onto curriculum without shifting Frozen Today
    if (block.lectureId && (status || actualMinutes !== undefined)) {
      const subj = db.subjects.find((s) => s.id === block.subjectId);
      const ch = subj?.chapters.find((c) => c.id === block.chapterId);
      const lec = ch?.lectures.find((l) => l.id === block.lectureId);
      if (subj && ch && lec) {
        if (status && ['pending', 'completed', 'skipped'].includes(status)) {
          lec.completed = status === 'completed';
          lec.completedAt = block.completedAt;
        }
        if (actualMinutes !== undefined) {
          lec.actualMinutes = block.actualMinutes;
        } else if (status === 'completed' && block.actualMinutes !== undefined) {
          lec.actualMinutes = block.actualMinutes;
        }
        if (status === 'completed' && lec.completed) {
          autoAddedRevision = maybeAutoAddChapterToRevision(db, subj, ch, req.params.date);
        }
      }
    }

    if (block.dppId && (status || actualMinutes !== undefined)) {
      const subj = db.subjects.find((s) => s.id === block.subjectId);
      const dpp = subj?.dpps.find((d) => d.id === block.dppId);
      if (dpp) {
        if (status && ['pending', 'completed', 'skipped'].includes(status)) {
          dpp.completed = status === 'completed';
          dpp.completedAt = block.completedAt;
        }
        if (actualMinutes !== undefined) {
          dpp.actualMinutes = block.actualMinutes;
        } else if (status === 'completed' && block.actualMinutes !== undefined) {
          dpp.actualMinutes = block.actualMinutes;
        }
      }
    }

    if (block.testId && (status || actualMinutes !== undefined)) {
      const subj = db.subjects.find((s) => s.id === block.subjectId);
      const test = subj?.plannedTests?.find((t) => t.id === block.testId);
      if (test) {
        if (status && ['pending', 'completed', 'skipped'].includes(status)) {
          test.completed = status === 'completed';
          test.completedAt = block.completedAt;
        }
        if (actualMinutes !== undefined) {
          test.actualMinutes = block.actualMinutes;
        } else if (status === 'completed' && block.actualMinutes !== undefined) {
          test.actualMinutes = block.actualMinutes;
        }
      }
    }

    // Two-way sync: mirror revision block completion/uncheck onto Spaced Repetition queue
    // (falls back to subject/chapter/title when a frozen block holds a stale revisionId).
    if ((block.type === 'revision' || block.revisionId) && status && ['pending', 'completed'].includes(status)) {
      const revIdx = findMatchingRevisionIndex(db.revisions, block);
      if (revIdx !== -1) {
        const rev = db.revisions[revIdx];
        // Heal stale revisionId on the frozen block so future syncs hit exact ID directly.
        if (block.revisionId !== rev.id) {
          block.revisionId = rev.id;
        }
        if (status === 'completed') {
          const alreadyLoggedToday = (rev.history || []).some((h) => h.date === req.params.date);
          if (!alreadyLoggedToday || confidence !== undefined) {
            const baseRev =
              alreadyLoggedToday && confidence !== undefined
                ? (revertRevisionReviewByDate(rev, req.params.date) ?? rev)
                : rev;
            const dr = clampDesiredRetention(db.settings.srDesiredRetention);
            const updatedRev = applyFsrsRevisionReview(
              baseRev,
              confidence ?? 'medium',
              req.params.date,
              undefined,
              dr,
            );
            db.revisions[revIdx] = updatedRev;
            block.meta = `S${updatedRev.stageIndex + 1} · ${updatedRev.intervalDays}d`;
          }
        } else if (status === 'pending') {
          const reverted = revertRevisionReviewByDate(rev, req.params.date);
          if (reverted) {
            db.revisions[revIdx] = reverted;
            block.meta = `S${reverted.stageIndex + 1} · ${reverted.intervalDays}d`;
          }
        }
      }
    }

    // Notice: we NEVER re-pack today's frozen plan here!
    return { plan, block, autoAddedRevision };
  });

  if (!result) {
    res.status(404).json({ error: 'Scheduled block not found.' });
    return;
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
    const parsed = parseFiniteInt(body.totalActualMinutes, 1);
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
        const parsed = parseFiniteInt(ov.actualMinutes, 1);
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
        note: body.note,
      },
      today,
      14,
    );
  });
  res.json(result);
});

timetableRouter.post('/days/:date/reopen', (req, res) => {
  if (!isValidIsoDate(req.params.date)) {
    res.status(400).json({ error: 'Invalid date parameter (expected YYYY-MM-DD).' });
    return;
  }
  try {
    const result = mutateDatabase((db) => reopenDay(db, req.params.date, 14));
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to reopen day.' });
  }
});
