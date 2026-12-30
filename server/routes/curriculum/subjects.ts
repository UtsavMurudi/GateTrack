import { Router } from 'express';
import type { SourceKind, SourceSwitchMode, Subject, SubjectPlanSection } from '../../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../../store.js';
import { deriveSubjectCode } from '../../services/subjectMatch.js';
import { computeOverallMastery } from '../../services/mastery.js';
import {
  getSectionChapters,
  getSubjectTargetMinutes,
  rebalanceSubjectDurations,
} from '../../services/plannerImport.js';
import {
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  syncBlocksForEntity,
} from '../../services/scheduler.js';
import { scheduleTickTickTaskSync } from '../../services/ticktickTaskSync.js';
import { cleanTrimmedString, parseFiniteFloat, parseFiniteInt } from '../../services/validation.js';
import { ACCENTS, SOURCE_KINDS, SWITCH_MODES, id, validateHttpUrl } from './shared.js';

function dedupeValidChapterIds(raw: unknown, validIds: Set<string>): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const chapterId of raw) {
    if (typeof chapterId === 'string' && validIds.has(chapterId) && !seen.has(chapterId)) {
      seen.add(chapterId);
      result.push(chapterId);
    }
  }
  return result;
}

export const curriculumSubjectsRouter = Router();

curriculumSubjectsRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
  const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
  res.json({ subjects, mastery });
});

curriculumSubjectsRouter.post('/subjects', (req, res) => {
  const { name, code, accent, pyqTarget } = req.body as Partial<Subject>;
  const cleanName = cleanTrimmedString(name);
  if (!cleanName) {
    res.status(400).json({ error: 'Subject name is required.' });
    return;
  }
  const parsedTarget = pyqTarget !== undefined ? parseFiniteInt(pyqTarget, 0) : 100;
  if (parsedTarget === null) {
    res.status(400).json({ error: 'pyqTarget must be a valid finite number.' });
    return;
  }
  const subject = mutateDatabase((db) => {
    const next: Subject = {
      id: id('subj'),
      code: (cleanTrimmedString(code) || deriveSubjectCode(cleanName)).toUpperCase(),
      name: cleanName,
      accent: accent && ACCENTS.includes(accent) ? accent : ACCENTS[db.subjects.length % ACCENTS.length],
      order: db.subjects.length + 1,
      chapters: [],
      dpps: [],
      pyqTarget: parsedTarget,
      pyqSolved: 0,
      pyqLogs: [],
      source: 'manual',
    };
    db.subjects.push(next);
    return next;
  });
  res.status(201).json({ subject });
});

curriculumSubjectsRouter.patch('/subjects/:subjectId', (req, res) => {
  const body = req.body as Partial<Subject>;
  const pyqTarget = body.pyqTarget !== undefined ? parseFiniteInt(body.pyqTarget, 0) : undefined;
  const pyqSolved = body.pyqSolved !== undefined ? parseFiniteInt(body.pyqSolved, 0) : undefined;
  const order = body.order !== undefined ? parseFiniteInt(body.order) : undefined;
  if (pyqTarget === null || pyqSolved === null || order === null) {
    res.status(400).json({ error: 'Numeric subject fields must be valid finite numbers.' });
    return;
  }
  let sanitizedMockStats: Subject['mockStats'] | undefined;
  if (body.mockStats !== undefined) {
    if (!body.mockStats || typeof body.mockStats !== 'object' || Array.isArray(body.mockStats)) {
      res.status(400).json({ error: 'mockStats must be an object.' });
      return;
    }
    const completed = parseFiniteInt(body.mockStats.completed, 0);
    const total = parseFiniteInt(body.mockStats.total, 0);
    const averageScore =
      body.mockStats.averageScore !== undefined
        ? parseFiniteFloat(body.mockStats.averageScore, 0)
        : undefined;
    if (completed === null || total === null || averageScore === null) {
      res.status(400).json({ error: 'mockStats numeric fields must be valid finite numbers.' });
      return;
    }
    sanitizedMockStats = {
      completed,
      total,
      ...(averageScore !== undefined ? { averageScore } : {}),
      ...(typeof body.mockStats.lastUpdatedAt === 'string'
        ? { lastUpdatedAt: body.mockStats.lastUpdatedAt }
        : {}),
    };
  }
  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const cleanName = cleanTrimmedString(body.name);
    const cleanCode = cleanTrimmedString(body.code);
    if (cleanName) subj.name = cleanName;
    if (cleanCode) subj.code = cleanCode.toUpperCase();
    if (body.accent && ACCENTS.includes(body.accent)) subj.accent = body.accent;
    if (pyqTarget !== undefined) subj.pyqTarget = pyqTarget;
    if (pyqSolved !== undefined) subj.pyqSolved = pyqSolved;
    if (sanitizedMockStats !== undefined) subj.mockStats = sanitizedMockStats;
    if (order !== undefined) subj.order = order;
    return subj;
  });
  if (!updated) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.json({ subject: updated });
});

curriculumSubjectsRouter.patch('/subjects/:subjectId/source', (req, res) => {
  const body = req.body as {
    kind?: SourceKind;
    facultyName?: string | null;
    programLabel?: string | null;
    sourceUrl?: string | null;
    switchMode?: SourceSwitchMode;
  };
  if (body.kind !== undefined && !SOURCE_KINDS.includes(body.kind)) {
    res.status(400).json({ error: 'kind must be either "batch" or "khazana".' });
    return;
  }
  if (body.switchMode !== undefined && !SWITCH_MODES.includes(body.switchMode)) {
    res.status(400).json({ error: 'Invalid switchMode.' });
    return;
  }
  let validatedSourceUrl: string | undefined;
  if (body.sourceUrl !== undefined) {
    const urlCheck = validateHttpUrl(body.sourceUrl);
    if (!urlCheck.ok) {
      res.status(400).json({ error: 'sourceUrl must be a valid http:// or https:// URL.' });
      return;
    }
    validatedSourceUrl = urlCheck.url;
  }
  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const prev = subj.sourceBinding ?? {
      kind: 'batch' as const,
      switchMode: 'merge_keep_progress' as const,
    };
    const next = { ...prev };
    if (body.kind !== undefined) next.kind = body.kind;
    if (body.facultyName !== undefined) next.facultyName = cleanTrimmedString(body.facultyName);
    if (body.programLabel !== undefined) next.programLabel = cleanTrimmedString(body.programLabel);
    if (body.sourceUrl !== undefined) next.sourceUrl = validatedSourceUrl;
    if (body.switchMode !== undefined) next.switchMode = body.switchMode;
    subj.sourceBinding = next;
    return subj;
  });
  if (!updated) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.json({ subject: updated });
});

curriculumSubjectsRouter.patch('/subjects/:subjectId/plan', (req, res) => {
  const body = req.body as {
    sections?: Array<{
      id?: string;
      label?: string;
      targetHours?: number;
      sourceFile?: string | null;
      chapterIds?: string[];
    }>;
  };
  if (!Array.isArray(body.sections)) {
    res.status(400).json({ error: 'sections array is required.' });
    return;
  }
  const parsedHoursByIndex: Array<number | undefined> = [];
  for (const incoming of body.sections) {
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      res.status(400).json({ error: 'Each section must be an object.' });
      return;
    }
    if (incoming.id !== undefined && typeof incoming.id !== 'string') {
      res.status(400).json({ error: 'section id must be a string.' });
      return;
    }
    if (incoming.targetHours !== undefined) {
      const parsedHours = parseFiniteFloat(incoming.targetHours, 0, 2000, false);
      if (parsedHours === null) {
        res.status(400).json({ error: 'targetHours must be a number between 0 and 2000.' });
        return;
      }
      parsedHoursByIndex.push(parsedHours);
    } else {
      parsedHoursByIndex.push(undefined);
    }
  }
  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const sections: SubjectPlanSection[] = Array.isArray(subj.planSections)
      ? [...subj.planSections]
      : [];
    const validChapterIds = new Set(subj.chapters.map((chapter) => chapter.id));
    for (let i = 0; i < body.sections!.length; i += 1) {
      const incoming = body.sections![i];
      const cleanId = cleanTrimmedString(incoming.id);
      const parsedHours = parsedHoursByIndex[i];
      const existing = cleanId ? sections.find((section) => section.id === cleanId) : undefined;
      if (existing) {
        const cleanLabel = cleanTrimmedString(incoming.label);
        if (cleanLabel) existing.label = cleanLabel;
        if (parsedHours !== undefined) {
          existing.targetHours = Math.round(parsedHours * 100) / 100;
        }
        if (incoming.sourceFile !== undefined) existing.sourceFile = cleanTrimmedString(incoming.sourceFile);
        if (Array.isArray(incoming.chapterIds)) {
          existing.chapterIds = dedupeValidChapterIds(incoming.chapterIds, validChapterIds);
        }
      } else if (cleanId && cleanTrimmedString(incoming.label) && parsedHours !== undefined) {
        const chapterIds = dedupeValidChapterIds(incoming.chapterIds, validChapterIds);
        sections.push({
          id: cleanId,
          label: cleanTrimmedString(incoming.label)!,
          targetHours: Math.round(parsedHours * 100) / 100,
          sourceFile: cleanTrimmedString(incoming.sourceFile),
          chapterIds,
        });
      }
    }
    subj.planSections = sections;
    subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
    return subj;
  });
  if (!updated) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.json({ subject: updated });
});

curriculumSubjectsRouter.post('/subjects/:subjectId/rebalance', (req, res) => {
  const db = getDatabase();
  const existing = db.subjects.find((s) => s.id === req.params.subjectId);
  if (!existing) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  const sections = existing.planSections ?? [];
  const lectures = sections.flatMap((section) =>
    getSectionChapters(existing, section.id).flatMap((chapter) => chapter.lectures),
  );
  const incompleteLectures = lectures.filter((lecture) => !lecture.completed).length;
  const completedLectures = lectures.length - incompleteLectures;

  if (!req.body?.confirm) {
    res.status(409).json({
      error:
        'Rebalancing will overwrite planned durations for incomplete lectures. Confirm to continue.',
      requiresConfirmation: true,
      incompleteLectures,
      completedLectures,
      sections: sections.length,
    });
    return;
  }

  const result = mutateDatabase((dbMut) => {
    const subj = dbMut.subjects.find((s) => s.id === req.params.subjectId)!;
    const prevDurations = new Map<string, number>();
    for (const ch of subj.chapters) {
      for (const lec of ch.lectures) prevDurations.set(lec.id, lec.durationMinutes);
    }
    subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
    const outcome = rebalanceSubjectDurations(subj, { markOverride: true, updateTimestamp: true });
    for (const ch of subj.chapters) {
      for (const lec of ch.lectures) {
        if (prevDurations.get(lec.id) !== lec.durationMinutes) {
          syncBlocksForEntity(dbMut, { lectureId: lec.id }, { plannedMinutes: lec.durationMinutes });
        }
      }
    }
    const today = getTodayLocal(dbMut.settings.timezoneOffset);
    recalculateFutureOnly(dbMut, today, 13);
    return { subject: subj, ...outcome };
  });
  scheduleTickTickTaskSync('curriculum_rebalance');
  res.json(result);
});

curriculumSubjectsRouter.delete('/subjects/:subjectId', (req, res) => {
  const removed = mutateDatabase((db) => {
    const idx = db.subjects.findIndex((s) => s.id === req.params.subjectId);
    if (idx === -1) return false;
    db.subjects.splice(idx, 1);
    const removedId = req.params.subjectId;
    db.revisions = db.revisions.filter((r) => r.subjectId !== removedId);
    for (const sess of db.ticktickCache.sessions) {
      if (sess.subjectId === removedId) {
        sess.subjectId = undefined;
        sess.manualAssignment = false;
        sess.autoMatchedBy = undefined;
      }
    }
    for (const sess of db.studySessions ?? []) {
      if (sess.subjectId === removedId) {
        sess.subjectId = undefined;
        sess.subjectCode = undefined;
      }
    }
    if (db.gateGrindSnapshot) {
      for (const l of db.gateGrindSnapshot.lists ?? []) {
        if (l.subjectId === removedId) {
          l.subjectId = undefined;
          l.subjectName = undefined;
        }
      }
      for (const t of db.gateGrindSnapshot.tests ?? []) {
        if (t.subjectId === removedId) {
          t.subjectId = undefined;
          t.subjectName = undefined;
        }
      }
    }
    if (Array.isArray(db.settings.activeSubjectIds)) {
      db.settings.activeSubjectIds = db.settings.activeSubjectIds.filter(
        (id) => id !== removedId,
      );
    }
    if (db.settings.subjectTargetDates && removedId in db.settings.subjectTargetDates) {
      delete db.settings.subjectTargetDates[removedId];
    }
    pruneBlocksFromUnclosedPlans(db, (b) => b.subjectId === removedId);
    const today = getTodayLocal(db.settings.timezoneOffset);
    recalculateFutureOnly(db, today, 13);
    return true;
  });
  if (!removed) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  scheduleTickTickTaskSync('curriculum_subject_delete');
  res.json({ deleted: true });
});
