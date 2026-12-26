import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type {
  Chapter,
  DppItem,
  LedAccent,
  Lecture,
  PlannedTest,
  SourceKind,
  SourceSwitchMode,
  Subject,
  SubjectPlanSection,
} from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import { deriveSubjectCode } from '../services/subjectMatch.js';
import { computeOverallMastery } from '../services/mastery.js';
import {
  getSubjectTargetMinutes,
  rebalanceSubjectDurations,
} from '../services/plannerImport.js';
import { maybeAutoAddChapterToRevision } from '../services/spacedRepetition.js';
import {
  ensureTimetableInitialized,
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  syncBlocksForEntity,
} from '../services/scheduler.js';
import { cleanTrimmedString, isValidIsoDate, parseFiniteFloat, parseFiniteInt } from '../services/validation.js';

function validateHttpUrl(value: unknown): { ok: true; url?: string } | { ok: false } {
  const cleaned = cleanOptionalText(value);
  if (!cleaned) return { ok: true, url: undefined };
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false };
    }
    return { ok: true, url: parsed.toString() };
  } catch {
    return { ok: false };
  }
}

const TEST_KINDS: PlannedTest['kind'][] = ['weekly', 'full_syllabus', 'other'];
const SOURCE_KINDS: SourceKind[] = ['batch', 'khazana'];
const SWITCH_MODES: SourceSwitchMode[] = [
  'merge_keep_progress',
  'switch_archive_old',
  'supplementary',
];

function cleanOptionalText(value: unknown): string | undefined {
  return cleanTrimmedString(value);
}

function cleanOptionalDate(value: unknown): string | undefined {
  return isValidIsoDate(value) ? value : undefined;
}

export const curriculumRouter = Router();

const ACCENTS: LedAccent[] = ['amber', 'olive', 'cobalt', 'red'];

function id(prefix: string): string {
  return `${prefix}-${randomUUID().slice(0, 8)}`;
}

curriculumRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
  const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
  res.json({ subjects, mastery });
});

curriculumRouter.post('/subjects', (req, res) => {
  const { name, code, accent, pyqTarget } = req.body as Partial<Subject>;
  const cleanName = cleanOptionalText(name);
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
      code: (cleanOptionalText(code) || deriveSubjectCode(cleanName)).toUpperCase(),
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

curriculumRouter.patch('/subjects/:subjectId', (req, res) => {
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
    const cleanName = cleanOptionalText(body.name);
    const cleanCode = cleanOptionalText(body.code);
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

curriculumRouter.patch('/subjects/:subjectId/source', (req, res) => {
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
    if (body.facultyName !== undefined) next.facultyName = cleanOptionalText(body.facultyName);
    if (body.programLabel !== undefined) next.programLabel = cleanOptionalText(body.programLabel);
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

curriculumRouter.patch('/subjects/:subjectId/plan', (req, res) => {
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
  for (const incoming of body.sections) {
    if (
      incoming.targetHours !== undefined &&
      (!Number.isFinite(Number(incoming.targetHours)) ||
        Number(incoming.targetHours) < 0 ||
        Number(incoming.targetHours) > 2000)
    ) {
      res.status(400).json({ error: 'targetHours must be a number between 0 and 2000.' });
      return;
    }
  }
  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const sections: SubjectPlanSection[] = Array.isArray(subj.planSections)
      ? [...subj.planSections]
      : [];
    for (const incoming of body.sections!) {
      const existing = incoming.id ? sections.find((section) => section.id === incoming.id) : undefined;
      if (existing) {
        const cleanLabel = cleanOptionalText(incoming.label);
        if (cleanLabel) existing.label = cleanLabel;
        if (incoming.targetHours !== undefined) {
          existing.targetHours = Math.round(Number(incoming.targetHours) * 100) / 100;
        }
        if (incoming.sourceFile !== undefined) existing.sourceFile = cleanOptionalText(incoming.sourceFile);
        if (Array.isArray(incoming.chapterIds)) {
          existing.chapterIds = incoming.chapterIds.filter(
            (chapterId): chapterId is string =>
              typeof chapterId === 'string' && subj.chapters.some((chapter) => chapter.id === chapterId),
          );
        }
      } else if (incoming.id && cleanOptionalText(incoming.label) && incoming.targetHours !== undefined) {
        const chapterIds = Array.isArray(incoming.chapterIds)
          ? incoming.chapterIds.filter(
              (chapterId): chapterId is string =>
                typeof chapterId === 'string' &&
                subj.chapters.some((chapter) => chapter.id === chapterId),
            )
          : [];
        sections.push({
          id: incoming.id,
          label: cleanOptionalText(incoming.label)!,
          targetHours: Math.round(Number(incoming.targetHours) * 100) / 100,
          sourceFile: cleanOptionalText(incoming.sourceFile),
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

curriculumRouter.post('/subjects/:subjectId/rebalance', (req, res) => {
  const db = getDatabase();
  const existing = db.subjects.find((s) => s.id === req.params.subjectId);
  if (!existing) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  const sections = existing.planSections ?? [];
  const chapterById = new Map(existing.chapters.map((chapter) => [chapter.id, chapter]));
  const lectures = sections.flatMap((section) =>
    section.chapterIds.flatMap((chapterId) => chapterById.get(chapterId)?.lectures ?? []),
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
    subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
    const outcome = rebalanceSubjectDurations(subj, { markOverride: true, updateTimestamp: true });
    const today = getTodayLocal(dbMut.settings.timezoneOffset);
    recalculateFutureOnly(dbMut, today, 13);
    return { subject: subj, ...outcome };
  });
  res.json(result);
});

curriculumRouter.post('/subjects/:subjectId/planned-tests', (req, res) => {
  const body = req.body as Partial<PlannedTest>;
  const cleanTitle = cleanOptionalText(body.title);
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
      notes: cleanOptionalText(body.notes),
      source: 'manual',
    };
    subj.plannedTests.push(item);
    return item;
  });
  if (!created) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  res.status(201).json({ test: created });
});

curriculumRouter.patch('/subjects/:subjectId/planned-tests/:testId', (req, res) => {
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
    const cleanTitle = cleanOptionalText(body.title);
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
      item.completed = Boolean(body.completed);
      item.completedAt = item.completed ? new Date().toISOString() : undefined;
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
    return item;
  });
  if (!updated) {
    res.status(404).json({ error: 'Planned test not found.' });
    return;
  }
  res.json({ test: updated });
});

curriculumRouter.delete('/subjects/:subjectId/planned-tests/:testId', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj || !Array.isArray(subj.plannedTests)) return false;
    const idx = subj.plannedTests.findIndex((test) => test.id === req.params.testId);
    if (idx === -1) return false;
    subj.plannedTests.splice(idx, 1);
    pruneBlocksFromUnclosedPlans(db, (b) => b.testId === req.params.testId);
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Planned test not found.' });
    return;
  }
  res.json({ deleted: true });
});

curriculumRouter.delete('/subjects/:subjectId', (req, res) => {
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
    for (const m of db.mistakes ?? []) {
      if (m.subjectId === removedId) {
        m.subjectId = undefined;
        m.subjectCode = undefined;
      }
    }
    for (const pm of db.mockPostMortems ?? []) {
      if (pm.subjectId === removedId) {
        pm.subjectId = undefined;
        pm.subjectName = undefined;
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
  res.json({ deleted: true });
});

curriculumRouter.post('/subjects/:subjectId/chapters', (req, res) => {
  const { title, notes } = req.body as { title?: string; notes?: string };
  const cleanTitle = cleanOptionalText(title);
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

curriculumRouter.patch('/subjects/:subjectId/chapters/:chapterId', (req, res) => {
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
    const cleanTitle = cleanOptionalText(body.title);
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

curriculumRouter.delete('/subjects/:subjectId/chapters/:chapterId', (req, res) => {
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
  res.json({ deleted: true });
});

curriculumRouter.post('/subjects/:subjectId/chapters/:chapterId/lectures', (req, res) => {
  const { title, durationMinutes, notes, plannedDate } = req.body as Partial<Lecture>;
  const cleanTitle = cleanOptionalText(title);
  if (!cleanTitle) {
    res.status(400).json({ error: 'Lecture title is required.' });
    return;
  }
  const parsedDuration =
    durationMinutes !== undefined ? parseFiniteInt(durationMinutes, 5) : 90;
  if (parsedDuration === null) {
    res.status(400).json({ error: 'durationMinutes must be a valid finite number.' });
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
      plannedDate: cleanOptionalDate(plannedDate),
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
  res.status(201).json({ lecture });
});

curriculumRouter.patch('/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', (req, res) => {
  const body = req.body as Partial<Lecture>;
  const parsedDuration =
    body.durationMinutes !== undefined ? parseFiniteInt(body.durationMinutes, 5) : undefined;
  const parsedActual =
    body.actualMinutes !== undefined && body.actualMinutes !== null
      ? parseFiniteInt(body.actualMinutes, 1)
      : undefined;
  if (parsedDuration === null || parsedActual === null) {
    res.status(400).json({ error: 'Lecture duration fields must be valid finite numbers.' });
    return;
  }

  const result = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const ch = subj?.chapters.find((c) => c.id === req.params.chapterId);
    const lec = ch?.lectures.find((l) => l.id === req.params.lectureId);
    if (!subj || !ch || !lec) return null;

    const cleanTitle = cleanOptionalText(body.title);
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
      lec.plannedDate = cleanOptionalDate(body.plannedDate);
    }
    if (body.actualMinutes !== undefined) {
      lec.actualMinutes = body.actualMinutes === null ? undefined : parsedActual;
    }
    if (body.notes !== undefined) lec.notes = body.notes;
    if (body.completed !== undefined) {
      lec.completed = Boolean(body.completed);
      lec.completedAt = lec.completed ? new Date().toISOString() : undefined;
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
  res.json(result);
});

curriculumRouter.delete('/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', (req, res) => {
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
  res.json({ deleted: true });
});

curriculumRouter.post('/subjects/:subjectId/dpps', (req, res) => {
  const { title, chapterTag, chapterId, questionCount, estimatedMinutes, notes, plannedDate, syllabus } =
    req.body as Partial<DppItem>;
  const cleanTitle = cleanOptionalText(title);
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
  const dpp = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const item: DppItem = {
      id: id('dpp'),
      subjectId: subj.id,
      chapterId,
      chapterTag: cleanOptionalText(chapterTag),
      title: cleanTitle,
      questionCount: parsedQ,
      estimatedMinutes: parsedMin ?? db.settings.dppDefaultMinutes,
      completed: false,
      notes,
      source: 'manual',
      plannedDate: cleanOptionalDate(plannedDate),
      syllabus: cleanOptionalText(syllabus),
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
  res.status(201).json({ dpp });
});

curriculumRouter.patch('/subjects/:subjectId/dpps/:dppId', (req, res) => {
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
  const dpp = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    const item = subj?.dpps.find((d) => d.id === req.params.dppId);
    if (!item) return null;
    const cleanTitle = cleanOptionalText(body.title);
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
    if (body.plannedDate !== undefined) item.plannedDate = cleanOptionalDate(body.plannedDate);
    if (body.syllabus !== undefined) item.syllabus = cleanOptionalText(body.syllabus);
    if (body.originTag !== undefined) item.originTag = cleanOptionalText(body.originTag);
    if (body.chapterId !== undefined) item.chapterId = cleanOptionalText(body.chapterId);
    if (body.completed !== undefined) {
      item.completed = Boolean(body.completed);
      item.completedAt = item.completed ? new Date().toISOString() : undefined;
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
    if (parsedMin !== undefined) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
    }
    return item;
  });
  if (!dpp) {
    res.status(404).json({ error: 'DPP not found.' });
    return;
  }
  res.json({ dpp });
});

curriculumRouter.delete('/subjects/:subjectId/dpps/:dppId', (req, res) => {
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
  res.json({ deleted: true });
});

curriculumRouter.post('/subjects/:subjectId/pyqs', (req, res) => {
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
    correctCount !== undefined ? parseFiniteInt(correctCount, 0) : undefined;
  const parsedMinutes =
    minutesSpent !== undefined ? parseFiniteInt(minutesSpent, 0) : undefined;
  if (parsedCorrect === null || parsedMinutes === null) {
    res.status(400).json({ error: 'PYQ numeric fields must be valid finite numbers.' });
    return;
  }
  if (parsedCorrect !== undefined && delta > 0 && parsedCorrect > delta) {
    res.status(400).json({ error: 'correctCount cannot exceed count.' });
    return;
  }

  const updated = mutateDatabase((db) => {
    const subj = db.subjects.find((s) => s.id === req.params.subjectId);
    if (!subj) return null;
    const logDate = date || getTodayLocal(db.settings.timezoneOffset);
    subj.pyqSolved = Math.max(0, subj.pyqSolved + delta);
    const log = {
      id: id('pyq'),
      subjectId: subj.id,
      date: logDate,
      count: delta,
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
