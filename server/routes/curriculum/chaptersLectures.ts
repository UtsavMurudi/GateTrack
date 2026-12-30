import { Router } from 'express';
import type { Chapter, Lecture } from '../../types.js';
import { getTodayLocal, mutateDatabase } from '../../store.js';
import { maybeAutoAddChapterToRevision } from '../../services/spacedRepetition.js';
import {
  ensureTimetableInitialized,
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  syncBlocksForEntity,
} from '../../services/scheduler.js';
import { cleanTrimmedString, isValidIsoDate, parseFiniteInt } from '../../services/validation.js';
import { scheduleTickTickTaskSync } from '../../services/ticktickTaskSync.js';
import { id } from './shared.js';

export const curriculumChaptersLecturesRouter = Router();

curriculumChaptersLecturesRouter.post('/subjects/:subjectId/chapters', (req, res) => {
  const { title, notes } = req.body as { title?: string; notes?: string };
  const cleanTitle = cleanTrimmedString(title);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Chapter title is required.' });
    return;
  }
  const chapter = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const ch: Chapter = {
      id: id('ch'),
      subjectId: subj.id,
      title: cleanTitle,
      order: subj.chapters.length + 1,
      lectures: [],
      notes,
    };
    subj.chapters.push(ch);
    if (Array.isArray(subj.planSections) && subj.planSections.length > 0) {
      const firstSection = subj.planSections[0];
      if (!Array.isArray(firstSection.chapterIds)) firstSection.chapterIds = [];
      if (!firstSection.chapterIds.includes(ch.id)) firstSection.chapterIds.push(ch.id);
    }
    return ch;
  });
  if (!chapter) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.status(201).json({ chapter });
});

curriculumChaptersLecturesRouter.patch('/subjects/:subjectId/chapters/:chapterId', (req, res) => {
  const body = req.body as { title?: string; notes?: string; order?: number };
  const order = body.order !== undefined ? parseFiniteInt(body.order) : undefined;
  if (order === null) {
    res.status(400).json({ error: 'order must be a valid finite number.' });
    return;
  }
  const chapter = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const ch = subj?.chapters.find((c) => c.id === req.params.chapterId);
    if (!ch) return null;
    const cleanTitle = cleanTrimmedString(body.title);
    if (cleanTitle) ch.title = cleanTitle;
    if (body.notes !== undefined) ch.notes = body.notes;
    if (order !== undefined) ch.order = order;
    return ch;
  });
  if (!chapter) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }
  res.json({ chapter });
});

curriculumChaptersLecturesRouter.delete('/subjects/:subjectId/chapters/:chapterId', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return false;
    const idx = subj.chapters.findIndex((c) => c.id === req.params.chapterId);
    if (idx === -1) return false;
    subj.chapters.splice(idx, 1);
    db.revisions = db.revisions.filter((r) => r.chapterId !== req.params.chapterId);
    for (const section of subj.planSections ?? []) {
      if (Array.isArray(section.chapterIds)) {
        section.chapterIds = section.chapterIds.filter((id) => id !== req.params.chapterId);
      }
    }
    pruneBlocksFromUnclosedPlans(db, (b) => b.chapterId === req.params.chapterId);
    const today = getTodayLocal(db.settings.timezoneOffset);
    recalculateFutureOnly(db, today, 13);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Chapter not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_chapter_delete');
  res.json({ deleted: true });
});

curriculumChaptersLecturesRouter.post('/subjects/:subjectId/chapters/:chapterId/lectures', (req, res) => {
  const { title, durationMinutes, notes, plannedDate } = req.body as Partial<Lecture>;
  const cleanTitle = cleanTrimmedString(title);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Lecture title is required.' });
    return;
  }
  const parsedDuration =
    durationMinutes !== undefined ? parseFiniteInt(durationMinutes, 5, undefined, false) : 90;
  if (parsedDuration === null) {
    res.status(400).json({ error: 'durationMinutes must be an integer >= 5.' });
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
  const lecture = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const ch = subj?.chapters.find((c) => c.id === req.params.chapterId);
    if (!subj || !ch) return null;
    const lec: Lecture = {
      id: id('lec'),
      title: cleanTitle,
      order: ch.lectures.length + 1,
      durationMinutes: parsedDuration,
      completed: false,
      notes,
      source: 'manual',
      plannedDate: plannedDate ? plannedDate : undefined,
      durationOverride: durationMinutes !== undefined ? true : undefined,
    };
    ch.lectures.push(lec);
    const today = getTodayLocal(db.settings.timezoneOffset);
    ensureTimetableInitialized(db, today, 14);
    recalculateFutureOnly(db, today, 13);
    return lec;
  });
  if (!lecture) {
    res.status(404).json({ error: 'Subject or chapter not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_lecture_create');
  res.status(201).json({ lecture });
});

curriculumChaptersLecturesRouter.patch('/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', (req, res) => {
  const body = req.body as Partial<Lecture>;
  const parsedDuration =
    body.durationMinutes !== undefined
      ? parseFiniteInt(body.durationMinutes, 5, undefined, false)
      : undefined;
  const parsedActual =
    body.actualMinutes !== undefined && body.actualMinutes !== null
      ? parseFiniteInt(body.actualMinutes, 1, undefined, false)
      : undefined;
  if (parsedDuration === null || parsedActual === null) {
    res.status(400).json({
      error:
        parsedDuration === null
          ? 'durationMinutes must be an integer >= 5.'
          : 'actualMinutes must be a positive integer or null.',
    });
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

  const result = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const ch = subj?.chapters.find((c) => c.id === req.params.chapterId);
    const lec = ch?.lectures.find((l) => l.id === req.params.lectureId);
    if (!subj || !ch || !lec) return null;

    const cleanTitle = cleanTrimmedString(body.title);
    if (cleanTitle) lec.title = cleanTitle;
    if (parsedDuration !== undefined) {
      const durationChanged = parsedDuration !== lec.durationMinutes;
      lec.durationMinutes = parsedDuration;
      if (body.durationOverride !== undefined) {
        lec.durationOverride = Boolean(body.durationOverride);
      } else if (durationChanged) {
        lec.durationOverride = true;
      }
    } else if (body.durationOverride !== undefined) {
      lec.durationOverride = Boolean(body.durationOverride);
    }
    if (body.plannedDate !== undefined) {
      lec.plannedDate = body.plannedDate ? body.plannedDate : undefined;
    }
    if (body.actualMinutes !== undefined) {
      lec.actualMinutes = body.actualMinutes === null ? undefined : parsedActual;
    }
    if (body.notes !== undefined) lec.notes = body.notes;
    if (body.completed !== undefined) {
      const wasCompleted = Boolean(lec.completed);
      lec.completed = Boolean(body.completed);
      lec.completedAt = lec.completed
        ? wasCompleted
          ? (lec.completedAt ?? new Date().toISOString())
          : new Date().toISOString()
        : undefined;
    }

    // Always mirror actualMinutes, completed status, and planned duration changes
    // onto matching blocks across unclosed timetable days without re-packing Today.
    if (
      body.actualMinutes !== undefined ||
      body.completed !== undefined ||
      parsedDuration !== undefined
    ) {
      syncBlocksForEntity(
        db,
        { lectureId: lec.id },
        {
          ...(body.completed !== undefined
            ? { status: lec.completed ? 'completed' : 'pending', completedAt: lec.completedAt }
            : {}),
          ...(body.actualMinutes !== undefined
            ? { actualMinutes: body.actualMinutes === null ? null : lec.actualMinutes }
            : lec.actualMinutes !== undefined && body.completed === true
              ? { actualMinutes: lec.actualMinutes }
              : {}),
          ...(parsedDuration !== undefined ? { plannedMinutes: lec.durationMinutes } : {}),
        },
      );
    }

    const today = getTodayLocal(db.settings.timezoneOffset);
    // Only auto-enroll into spaced repetition when explicitly completing a lecture.
    const autoAddedRevision =
      body.completed === true ? maybeAutoAddChapterToRevision(db, subj, ch, today) : false;
    if (body.durationMinutes !== undefined || body.completed !== undefined) {
      recalculateFutureOnly(db, today, 13);
    }
    return { lecture: lec, autoAddedRevision };
  });

  if (!result) {
    res.status(404).json({ error: 'Lecture not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_lecture');
  res.json(result);
});

curriculumChaptersLecturesRouter.delete('/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const ch = subj?.chapters.find((c) => c.id === req.params.chapterId);
    if (!ch) return false;
    const idx = ch.lectures.findIndex((l) => l.id === req.params.lectureId);
    if (idx === -1) return false;
    ch.lectures.splice(idx, 1);
    pruneBlocksFromUnclosedPlans(db, (b) => b.lectureId === req.params.lectureId);
    const today = getTodayLocal(db.settings.timezoneOffset);
    recalculateFutureOnly(db, today, 13);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Lecture not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_lecture_delete');
  res.json({ deleted: true });
});
