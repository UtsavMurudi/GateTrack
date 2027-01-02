import { Router } from 'express';
import type { PlannedTest } from '../../types.js';
import { getTodayLocal, mutateDatabase } from '../../store.js';
import {
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  syncBlocksForEntity,
} from '../../services/scheduler.js';
import { cleanTrimmedString, isValidIsoDate, parseFiniteInt } from '../../services/validation.js';
import { TEST_KINDS, id } from './shared.js';

export const curriculumPlannedTestsRouter = Router();

curriculumPlannedTestsRouter.post('/subjects/:subjectId/planned-tests', (req, res) => {
  const body = req.body as Partial<PlannedTest>;
  const cleanTitle = cleanTrimmedString(body.title);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Test title is required.' });
    return;
  }
  if (!isValidIsoDate(body.plannedDate)) {
    res.status(400).json({ error: 'plannedDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  const kind: PlannedTest['kind'] = body.kind && TEST_KINDS.includes(body.kind) ? body.kind : 'weekly';
  const created = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    if (!Array.isArray(subj.plannedTests)) subj.plannedTests = [];
    const item: PlannedTest = {
      id: id('ptest'),
      subjectId: subj.id,
      title: cleanTitle,
      kind,
      plannedDate: body.plannedDate!,
      syllabus: typeof body.syllabus === 'string' ? body.syllabus.trim() : '',
      chapterTitles: Array.isArray(body.chapterTitles)
        ? body.chapterTitles.filter((value): value is string => typeof value === 'string')
        : undefined,
      completed: Boolean(body.completed),
      completedAt: body.completed ? new Date().toISOString() : undefined,
      notes: cleanTrimmedString(body.notes),
      source: 'manual',
    };
    subj.plannedTests.push(item);
    if (!item.completed && db.settings.timetableGoal?.includeTests) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
    }
    return item;
  });
  if (!created) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.status(201).json({ test: created });
});

curriculumPlannedTestsRouter.patch('/subjects/:subjectId/planned-tests/:testId', (req, res) => {
  const body = req.body as Partial<PlannedTest>;
  if (body.plannedDate !== undefined && !isValidIsoDate(body.plannedDate)) {
    res.status(400).json({ error: 'plannedDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  const parsedEst =
    body.estimatedMinutes !== undefined
      ? parseFiniteInt(body.estimatedMinutes, 15, 360, false)
      : undefined;
  const parsedActual =
    body.actualMinutes !== undefined && body.actualMinutes !== null
      ? parseFiniteInt(body.actualMinutes, 1, undefined, false)
      : undefined;
  if (parsedEst === null || parsedActual === null) {
    res.status(400).json({
      error:
        parsedEst === null
          ? 'estimatedMinutes must be an integer between 15 and 360.'
          : 'actualMinutes must be a positive integer or null.',
    });
    return;
  }
  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const item = subj?.plannedTests?.find((test) => test.id === req.params.testId);
    if (!subj || !item) return null;
    const cleanTitle = cleanTrimmedString(body.title);
    if (cleanTitle) item.title = cleanTitle;
    if (body.kind !== undefined && TEST_KINDS.includes(body.kind)) item.kind = body.kind;
    if (body.plannedDate !== undefined) item.plannedDate = body.plannedDate;
    if (typeof body.syllabus === 'string') item.syllabus = body.syllabus.trim();
    if (Array.isArray(body.chapterTitles)) {
      item.chapterTitles = body.chapterTitles.filter(
        (value): value is string => typeof value === 'string',
      );
    }
    if (body.notes !== undefined) item.notes = body.notes;
    if (body.completed !== undefined) {
      const wasCompleted = Boolean(item.completed);
      item.completed = Boolean(body.completed);
      item.completedAt = item.completed
        ? wasCompleted
          ? (item.completedAt ?? new Date().toISOString())
          : new Date().toISOString()
        : undefined;
    }
    if (parsedEst !== undefined) {
      item.estimatedMinutes = parsedEst;
    }
    if (body.actualMinutes !== undefined) {
      item.actualMinutes = body.actualMinutes === null ? undefined : parsedActual;
    }
    if (body.completed !== undefined || body.estimatedMinutes !== undefined || body.actualMinutes !== undefined) {
      syncBlocksForEntity(
        db,
        { testId: item.id },
        {
          ...(body.completed !== undefined
            ? { status: item.completed ? 'completed' : 'pending', completedAt: item.completedAt }
            : {}),
          ...(body.estimatedMinutes !== undefined && item.estimatedMinutes !== undefined
            ? { plannedMinutes: item.estimatedMinutes }
            : {}),
          ...(body.actualMinutes !== undefined ? { actualMinutes: item.actualMinutes ?? null } : {}),
        },
      );
    }
    if (
      body.estimatedMinutes !== undefined ||
      body.completed !== undefined ||
      (Boolean(db.settings.timetableGoal?.includeTests) &&
        (body.plannedDate !== undefined || Boolean(cleanTitle)))
    ) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
    }
    return item;
  });
  if (!updated) {
    res.status(404).json({ error: 'Planned test not found.' });
    return;
  }
  res.json({ test: updated });
});

curriculumPlannedTestsRouter.delete('/subjects/:subjectId/planned-tests/:testId', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj || !Array.isArray(subj.plannedTests)) return false;
    const idx = subj.plannedTests.findIndex((test) => test.id === req.params.testId);
    if (idx === -1) return false;
    subj.plannedTests.splice(idx, 1);
    pruneBlocksFromUnclosedPlans(db, (b) => b.testId === req.params.testId);
    const today = getTodayLocal(db.settings.timezoneOffset);
    recalculateFutureOnly(db, today, 13);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Planned test not found.' });
    return;
  }
  res.json({ deleted: true });
});
