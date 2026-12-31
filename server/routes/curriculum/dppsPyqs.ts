import { Router } from 'express';
import type { DppItem } from '../../types.js';
import { getTodayLocal, mutateDatabase } from '../../store.js';
import {
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  syncBlocksForEntity,
} from '../../services/scheduler.js';
import { cleanTrimmedString, isValidIsoDate, parseFiniteInt } from '../../services/validation.js';
import { scheduleTickTickTaskSync } from '../../services/ticktickTaskSync.js';
import { id } from './shared.js';

export const curriculumDppsPyqsRouter = Router();

curriculumDppsPyqsRouter.post('/subjects/:subjectId/dpps', (req, res) => {
  const { title, chapterTag, chapterId, questionCount, estimatedMinutes, notes, plannedDate, syllabus } =
    req.body as Partial<DppItem>;
  const cleanTitle = cleanTrimmedString(title);
  if (!cleanTitle) {
    res.status(400).json({ error: 'DPP title is required.' });
    return;
  }
  const parsedQ = questionCount !== undefined ? parseFiniteInt(questionCount, 1) : undefined;
  const parsedMin = estimatedMinutes !== undefined ? parseFiniteInt(estimatedMinutes, 10) : undefined;
  if (parsedQ === null || parsedMin === null) {
    res.status(400).json({ error: 'DPP numeric fields must be valid finite numbers.' });
    return;
  }
  if (
    plannedDate !== undefined &&
    plannedDate !== null &&
    plannedDate !== '' &&
    !isValidIsoDate(plannedDate)
  ) {
    res.status(400).json({ error: 'plannedDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  const dpp = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const item: DppItem = {
      id: id('dpp'),
      subjectId: subj.id,
      chapterId,
      chapterTag: cleanTrimmedString(chapterTag),
      title: cleanTitle,
      questionCount: parsedQ,
      estimatedMinutes: parsedMin ?? db.settings.dppDefaultMinutes,
      completed: false,
      notes,
      source: 'manual',
      plannedDate: plannedDate ? plannedDate : undefined,
      syllabus: cleanTrimmedString(syllabus),
    };
    subj.dpps.push(item);
    const today = getTodayLocal(db.settings.timezoneOffset);
    recalculateFutureOnly(db, today, 13);
    return item;
  });
  if (!dpp) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_dpp_create');
  res.status(201).json({ dpp });
});

curriculumDppsPyqsRouter.patch('/subjects/:subjectId/dpps/:dppId', (req, res) => {
  const body = req.body as Partial<DppItem>;
  const parsedQ =
    body.questionCount !== undefined && body.questionCount !== null
      ? parseFiniteInt(body.questionCount, 0)
      : undefined;
  const parsedSolved = body.solvedCount !== undefined ? parseFiniteInt(body.solvedCount, 0) : undefined;
  const parsedMin =
    body.estimatedMinutes !== undefined ? parseFiniteInt(body.estimatedMinutes, 10) : undefined;
  const parsedActual =
    body.actualMinutes !== undefined && body.actualMinutes !== null
      ? parseFiniteInt(body.actualMinutes, 1)
      : undefined;
  if (parsedQ === null || parsedSolved === null || parsedMin === null || parsedActual === null) {
    res.status(400).json({ error: 'DPP numeric fields must be valid finite numbers.' });
    return;
  }
  if (
    body.plannedDate !== undefined &&
    body.plannedDate !== null &&
    body.plannedDate !== '' &&
    !isValidIsoDate(body.plannedDate)
  ) {
    res.status(400).json({ error: 'plannedDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  const dpp = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const item = subj?.dpps.find((d) => d.id === req.params.dppId);
    if (!item) return null;
    const cleanTitle = cleanTrimmedString(body.title);
    if (cleanTitle) item.title = cleanTitle;
    if (body.chapterTag !== undefined) item.chapterTag = body.chapterTag || undefined;
    if (body.questionCount !== undefined) {
      item.questionCount = body.questionCount === null ? undefined : parsedQ;
    }
    if (parsedSolved !== undefined) item.solvedCount = parsedSolved;
    if (parsedMin !== undefined) item.estimatedMinutes = parsedMin;
    if (body.actualMinutes !== undefined) {
      item.actualMinutes = body.actualMinutes === null ? undefined : parsedActual;
    }
    if (body.notes !== undefined) item.notes = body.notes;
    if (body.plannedDate !== undefined) item.plannedDate = body.plannedDate ? body.plannedDate : undefined;
    if (body.syllabus !== undefined) item.syllabus = cleanTrimmedString(body.syllabus);
    if (body.originTag !== undefined) item.originTag = cleanTrimmedString(body.originTag);
    if (body.chapterId !== undefined) item.chapterId = cleanTrimmedString(body.chapterId);
    if (body.completed !== undefined) {
      const wasCompleted = Boolean(item.completed);
      item.completed = Boolean(body.completed);
      item.completedAt = item.completed
        ? wasCompleted
          ? (item.completedAt ?? new Date().toISOString())
          : new Date().toISOString()
        : undefined;
    }
    if (
      body.actualMinutes !== undefined ||
      body.completed !== undefined ||
      parsedMin !== undefined
    ) {
      syncBlocksForEntity(
        db,
        { dppId: item.id },
        {
          ...(body.completed !== undefined
            ? { status: item.completed ? 'completed' : 'pending', completedAt: item.completedAt }
            : {}),
          ...(body.actualMinutes !== undefined
            ? { actualMinutes: body.actualMinutes === null ? null : item.actualMinutes }
            : item.actualMinutes !== undefined && body.completed === true
              ? { actualMinutes: item.actualMinutes }
              : {}),
          ...(parsedMin !== undefined ? { plannedMinutes: item.estimatedMinutes } : {}),
        },
      );
    }
    if (parsedMin !== undefined || body.completed !== undefined) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
    }
    return item;
  });
  if (!dpp) {
    res.status(404).json({ error: 'DPP not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_dpp');
  res.json({ dpp });
});

curriculumDppsPyqsRouter.delete('/subjects/:subjectId/dpps/:dppId', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return false;
    const idx = subj.dpps.findIndex((d) => d.id === req.params.dppId);
    if (idx === -1) return false;
    subj.dpps.splice(idx, 1);
    pruneBlocksFromUnclosedPlans(db, (b) => b.dppId === req.params.dppId);
    const today = getTodayLocal(db.settings.timezoneOffset);
    recalculateFutureOnly(db, today, 13);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'DPP not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_dpp_delete');
  res.json({ deleted: true });
});

curriculumDppsPyqsRouter.post('/subjects/:subjectId/pyqs', (req, res) => {
  const { count, correctCount, minutesSpent, note, date } = req.body as {
    count?: number;
    correctCount?: number;
    minutesSpent?: number;
    note?: string;
    date?: string;
  };
  const delta = parseFiniteInt(count);
  if (delta === null || delta === 0) {
    res.status(400).json({ error: 'Non-zero PYQ count is required.' });
    return;
  }
  if (date !== undefined && date !== '' && !isValidIsoDate(date)) {
    res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
    return;
  }
  const parsedCorrect =
    correctCount !== undefined ? parseFiniteInt(correctCount, 0, undefined, false) : undefined;
  const parsedMinutes =
    minutesSpent !== undefined ? parseFiniteInt(minutesSpent, 0, undefined, false) : undefined;
  if (parsedCorrect === null || parsedMinutes === null) {
    res.status(400).json({ error: 'PYQ numeric fields must be valid non-negative integers.' });
    return;
  }
  if (parsedCorrect !== undefined && delta > 0 && parsedCorrect > delta) {
    res.status(400).json({ error: 'correctCount cannot exceed count.' });
    return;
  }
  if (parsedCorrect !== undefined && delta < 0 && parsedCorrect > 0) {
    res.status(400).json({ error: 'correctCount cannot be positive when count is negative.' });
    return;
  }

  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const logDate = date || getTodayLocal(db.settings.timezoneOffset);
    const nextSolved = Math.max(0, subj.pyqSolved + delta);
    const appliedDelta = nextSolved - subj.pyqSolved;
    subj.pyqSolved = nextSolved;
    const log = {
      id: id('pyq'),
      subjectId: subj.id,
      date: logDate,
      count: appliedDelta,
      correctCount: parsedCorrect,
      minutesSpent: parsedMinutes,
      source: 'manual' as const,
      note,
    };
    subj.pyqLogs.push(log);
    return { subject: subj, log };
  });

  if (!updated) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.status(201).json(updated);
});
