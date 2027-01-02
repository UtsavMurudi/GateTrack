import type { DppItem, LedAccent, SourceKind, SourceSwitchMode, SubjectPlanSection } from '@shared/types';
import {
  cleanupRemovedSubjectRefs,
  ensureTimetableInitialized,
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  syncBlocksForEntity,
} from '@shared/services/scheduler';
import { getSubjectTargetMinutes, rebalanceSubjectDurations } from '@shared/services/plannerImport';
import { sanitizeHttpUrl } from '@shared/services/pyqShared';
import {
  cleanTrimmedString,
  dedupeValidChapterIds,
  isValidIsoDate,
  parseFiniteFloat,
  parseFiniteInt,
} from '@shared/services/validation';
import { maybeAutoAddChapterToRevision } from '@shared/services/spacedRepetition';
import { deriveSubjectCode } from '@shared/services/subjectMatch';
import { randomUUID } from '../cryptoShim';
import { getDemoDatabase, getDemoTodayLocal, mutateDemoDatabase } from '../demoStore';
import {
  buildCurriculumSummary,
  DemoHttpError,
  type DemoRouteContext,
  matchPath,
  NOT_HANDLED,
} from './shared';

const ACCENTS: LedAccent[] = ['amber', 'olive', 'cobalt', 'red'];

export function handleCurriculumRoute({ method, pathname, b }: DemoRouteContext): unknown {
  if (method === 'GET' && pathname === '/curriculum') {
    return buildCurriculumSummary();
  }
  if (method === 'POST' && pathname === '/curriculum/subjects') {
    const cleanName = cleanTrimmedString(b.name);
    if (!cleanName) throw new DemoHttpError('Subject name is required.', 400);
    const parsedTarget = b.pyqTarget !== undefined ? parseFiniteInt(b.pyqTarget, 0) : 100;
    if (parsedTarget === null) {
      throw new DemoHttpError('pyqTarget must be a valid finite number.', 400);
    }
    return mutateDemoDatabase((db) => {
      const cleanCode = cleanTrimmedString(b.code);
      const subject = {
        id: `subj-${randomUUID().slice(0, 8)}`,
        code: (cleanCode || deriveSubjectCode(cleanName)).toUpperCase(),
        name: cleanName,
        accent:
          typeof b.accent === 'string' && ACCENTS.includes(b.accent as LedAccent)
            ? (b.accent as LedAccent)
            : ACCENTS[db.subjects.length % ACCENTS.length],
        order: db.subjects.length + 1,
        chapters: [],
        dpps: [],
        pyqTarget: parsedTarget,
        pyqSolved: 0,
        pyqLogs: [],
        source: 'manual' as const,
      };
      db.subjects.push(subject);
      return { subject, ...buildCurriculumSummary() };
    });
  }

  let params = matchPath('/curriculum/subjects/:subjectId', pathname);
  if (params && method === 'PATCH') {
    const pyqTarget = b.pyqTarget !== undefined ? parseFiniteInt(b.pyqTarget, 0) : undefined;
    const pyqSolved = b.pyqSolved !== undefined ? parseFiniteInt(b.pyqSolved, 0) : undefined;
    const pyqAccuracyPct =
      b.pyqAccuracyPct !== undefined ? parseFiniteFloat(b.pyqAccuracyPct, 0, 100) : undefined;
    const order = b.order !== undefined ? parseFiniteInt(b.order) : undefined;
    if (pyqTarget === null || pyqSolved === null || pyqAccuracyPct === null || order === null) {
      throw new DemoHttpError('Numeric subject fields must be valid finite numbers.', 400);
    }
    let sanitizedMockStats:
      | { completed: number; total: number; averageScore?: number; lastUpdatedAt?: string }
      | undefined;
    if (b.mockStats !== undefined) {
      if (!b.mockStats || typeof b.mockStats !== 'object' || Array.isArray(b.mockStats)) {
        throw new DemoHttpError('mockStats must be an object.', 400);
      }
      const ms = b.mockStats as Record<string, unknown>;
      const completed = parseFiniteInt(ms.completed, 0);
      const total = parseFiniteInt(ms.total, 0);
      const averageScore =
        ms.averageScore !== undefined ? parseFiniteFloat(ms.averageScore, 0) : undefined;
      if (completed === null || total === null || averageScore === null) {
        throw new DemoHttpError('mockStats numeric fields must be valid finite numbers.', 400);
      }
      sanitizedMockStats = {
        completed,
        total,
        ...(averageScore !== undefined ? { averageScore } : {}),
        ...(typeof ms.lastUpdatedAt === 'string' ? { lastUpdatedAt: ms.lastUpdatedAt } : {}),
      };
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const cleanName = cleanTrimmedString(b.name);
      const cleanCode = cleanTrimmedString(b.code);
      if (cleanName) subj.name = cleanName;
      if (cleanCode) subj.code = cleanCode.toUpperCase();
      if (typeof b.accent === 'string' && ACCENTS.includes(b.accent as LedAccent)) {
        subj.accent = b.accent as LedAccent;
      }
      if (pyqTarget !== undefined) subj.pyqTarget = pyqTarget;
      if (pyqSolved !== undefined) subj.pyqSolved = pyqSolved;
      if (sanitizedMockStats !== undefined) subj.mockStats = sanitizedMockStats;
      if (order !== undefined) subj.order = order;
      return { subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const removedId = params.subjectId;
    return mutateDemoDatabase((db) => {
      const idx = db.subjects.findIndex((s) => s.id === removedId);
      if (idx === -1) throw new DemoHttpError('Subject not found.', 404);
      db.subjects.splice(idx, 1);
      cleanupRemovedSubjectRefs(db, [removedId]);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/source', pathname);
  if (params && method === 'PATCH') {
    const subjectId = params.subjectId;
    if (b.kind !== undefined && b.kind !== 'batch' && b.kind !== 'khazana') {
      throw new DemoHttpError('kind must be either "batch" or "khazana".', 400);
    }
    if (
      b.switchMode !== undefined &&
      !['merge_keep_progress', 'switch_archive_old', 'supplementary'].includes(String(b.switchMode))
    ) {
      throw new DemoHttpError('Invalid switchMode.', 400);
    }
    let validatedSourceUrl: string | undefined;
    if (b.sourceUrl !== undefined) {
      const cleaned = cleanTrimmedString(b.sourceUrl);
      if (cleaned) {
        const safe = sanitizeHttpUrl(cleaned);
        if (!safe) {
          throw new DemoHttpError('sourceUrl must be a valid http:// or https:// URL.', 400);
        }
        validatedSourceUrl = safe;
      }
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const prev = subj.sourceBinding ?? {
        kind: 'batch' as SourceKind,
        switchMode: 'merge_keep_progress' as SourceSwitchMode,
      };
      const next = { ...prev };
      if (b.kind !== undefined) next.kind = b.kind as SourceKind;
      if (b.facultyName !== undefined) next.facultyName = cleanTrimmedString(b.facultyName);
      if (b.programLabel !== undefined) next.programLabel = cleanTrimmedString(b.programLabel);
      if (b.sourceUrl !== undefined) next.sourceUrl = validatedSourceUrl;
      if (b.switchMode !== undefined) next.switchMode = b.switchMode as SourceSwitchMode;
      subj.sourceBinding = next;
      return { subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/plan', pathname);
  if (params && method === 'PATCH') {
    const subjectId = params.subjectId;
    if (!Array.isArray(b.sections)) {
      throw new DemoHttpError('sections array is required.', 400);
    }
    const incomingSections = b.sections as Array<{
      id?: string;
      label?: string;
      targetHours?: number;
      sourceFile?: string | null;
      chapterIds?: string[];
    }>;
    const parsedHoursByIndex: Array<number | undefined> = [];
    for (const incoming of incomingSections) {
      if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
        throw new DemoHttpError('Each section must be an object.', 400);
      }
      if (incoming.id !== undefined && typeof incoming.id !== 'string') {
        throw new DemoHttpError('section id must be a string.', 400);
      }
      if (incoming.targetHours !== undefined) {
        const parsed = parseFiniteFloat(incoming.targetHours, 0, 2000, false);
        if (parsed === null) {
          throw new DemoHttpError('targetHours must be a number between 0 and 2000.', 400);
        }
        parsedHoursByIndex.push(parsed);
      } else {
        parsedHoursByIndex.push(undefined);
      }
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const sections: SubjectPlanSection[] = Array.isArray(subj.planSections) ? [...subj.planSections] : [];
      const validChapterIds = new Set(subj.chapters.map((c) => c.id));
      for (let i = 0; i < incomingSections.length; i += 1) {
        const incoming = incomingSections[i];
        const cleanId = cleanTrimmedString(incoming.id);
        const parsedHours = parsedHoursByIndex[i];
        const existing = cleanId ? sections.find((s) => s.id === cleanId) : undefined;
        if (existing) {
          const cleanLabel = cleanTrimmedString(incoming.label);
          if (cleanLabel) existing.label = cleanLabel;
          if (parsedHours !== undefined) existing.targetHours = Math.round(parsedHours * 100) / 100;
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
      return { subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/rebalance', pathname);
  if (params && method === 'POST') {
    const subjectId = params.subjectId;
    const dbRead = getDemoDatabase();
    const existing = dbRead.subjects.find((s) => s.id === subjectId);
    if (!existing) throw new DemoHttpError('Subject not found.', 404);
    if (!b.confirm) {
      throw new DemoHttpError('Rebalancing will overwrite planned durations for incomplete lectures. Confirm to continue.', 409);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId)!;
      const prevDurations = new Map<string, number>();
      for (const ch of subj.chapters) {
        for (const lec of ch.lectures) prevDurations.set(lec.id, lec.durationMinutes);
      }
      subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
      const outcome = rebalanceSubjectDurations(subj, { markOverride: true, updateTimestamp: true });
      for (const ch of subj.chapters) {
        for (const lec of ch.lectures) {
          if (prevDurations.get(lec.id) !== lec.durationMinutes) {
            syncBlocksForEntity(db, { lectureId: lec.id }, { plannedMinutes: lec.durationMinutes });
          }
        }
      }
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { subject: subj, ...outcome };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/chapters', pathname);
  if (params && method === 'POST') {
    const subjectId = params.subjectId;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const chapter = {
        id: `ch-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New Chapter').trim(),
        order: subj.chapters.length + 1,
        lectures: [],
      };
      subj.chapters.push(chapter);
      if (Array.isArray(subj.planSections) && subj.planSections.length > 0) {
        const firstSection = subj.planSections[0];
        if (!Array.isArray(firstSection.chapterIds)) firstSection.chapterIds = [];
        if (!firstSection.chapterIds.includes(chapter.id)) firstSection.chapterIds.push(chapter.id);
      }
      return { chapter, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId', pathname);
  if (params && method === 'PATCH') {
    const { subjectId, chapterId } = params;
    const order = b.order !== undefined ? parseFiniteInt(b.order) : undefined;
    if (order === null) throw new DemoHttpError('order must be a valid finite number.', 400);
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      const ch = subj?.chapters.find((c) => c.id === chapterId);
      if (!ch) throw new DemoHttpError('Chapter not found.', 404);
      const cleanTitle = cleanTrimmedString(b.title);
      if (cleanTitle) ch.title = cleanTitle;
      if (b.notes !== undefined) ch.notes = String(b.notes);
      if (order !== undefined) ch.order = order;
      return { chapter: ch, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, chapterId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const before = subj.chapters.length;
      subj.chapters = subj.chapters.filter((c) => c.id !== chapterId);
      if (subj.chapters.length === before) throw new DemoHttpError('Chapter not found.', 404);
      db.revisions = db.revisions.filter((r) => r.chapterId !== chapterId);
      for (const section of subj.planSections ?? []) {
        if (Array.isArray(section.chapterIds)) {
          section.chapterIds = section.chapterIds.filter((cid) => cid !== chapterId);
        }
      }
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.chapterId === chapterId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId/lectures', pathname);
  if (params && method === 'POST') {
    const cleanTitle = cleanTrimmedString(b.title);
    if (!cleanTitle) {
      throw new DemoHttpError('Lecture title is required.', 400);
    }
    const parsedDuration =
      b.durationMinutes !== undefined ? parseFiniteInt(b.durationMinutes, 5) : 90;
    if (parsedDuration === null) {
      throw new DemoHttpError('durationMinutes must be a valid finite number.', 400);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      const lecture = {
        id: `lec-${randomUUID().slice(0, 8)}`,
        title: cleanTitle,
        order: ch.lectures.length + 1,
        durationMinutes: parsedDuration,
        completed: false,
        notes: typeof b.notes === 'string' ? b.notes : undefined,
        source: 'manual' as const,
        plannedDate: isValidIsoDate(b.plannedDate) ? b.plannedDate : undefined,
        durationOverride: b.durationMinutes !== undefined ? true : undefined,
      };
      ch.lectures.push(lecture);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      ensureTimetableInitialized(db, today, 14);
      recalculateFutureOnly(db, today, 13);
      return { lecture, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', pathname);
  if (params && method === 'PATCH') {
    const parsedDuration =
      b.durationMinutes !== undefined ? parseFiniteInt(b.durationMinutes, 5) : undefined;
    const parsedActual =
      b.actualMinutes !== undefined && b.actualMinutes !== null
        ? parseFiniteInt(b.actualMinutes, 1)
        : undefined;
    if (parsedDuration === null || parsedActual === null) {
      throw new DemoHttpError('Lecture duration fields must be valid finite numbers.', 400);
    }
    if (
      b.plannedDate !== undefined &&
      b.plannedDate !== null &&
      b.plannedDate !== '' &&
      !isValidIsoDate(b.plannedDate)
    ) {
      throw new DemoHttpError('plannedDate must be a valid YYYY-MM-DD date.', 400);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      const lec = ch?.lectures.find((l) => l.id === params!.lectureId);
      if (!subj || !ch || !lec) throw new DemoHttpError('Lecture not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const cleanTitle = cleanTrimmedString(b.title);
      if (cleanTitle) lec.title = cleanTitle;
      if (parsedDuration !== undefined) {
        const durationChanged = parsedDuration !== lec.durationMinutes;
        lec.durationMinutes = parsedDuration;
        if (b.durationOverride !== undefined) lec.durationOverride = Boolean(b.durationOverride);
        else if (durationChanged) lec.durationOverride = true;
      } else if (b.durationOverride !== undefined) {
        lec.durationOverride = Boolean(b.durationOverride);
      }
      if (b.plannedDate !== undefined) {
        lec.plannedDate = b.plannedDate ? (b.plannedDate as string) : undefined;
      }
      if (b.actualMinutes !== undefined) {
        lec.actualMinutes = b.actualMinutes === null ? undefined : parsedActual;
      }
      if (b.notes !== undefined) lec.notes = String(b.notes);
      if (typeof b.completed === 'boolean') {
        const wasCompleted = Boolean(lec.completed);
        lec.completed = b.completed;
        lec.completedAt = b.completed
          ? (typeof b.completedAt === 'string' ? b.completedAt : wasCompleted ? (lec.completedAt ?? today) : today)
          : undefined;
      }
      if (
        b.actualMinutes !== undefined ||
        typeof b.completed === 'boolean' ||
        parsedDuration !== undefined
      ) {
        syncBlocksForEntity(
          db,
          { lectureId: lec.id },
          {
            ...(typeof b.completed === 'boolean'
              ? { status: lec.completed ? 'completed' : 'pending', completedAt: lec.completedAt }
              : {}),
            ...(b.actualMinutes !== undefined
              ? { actualMinutes: b.actualMinutes === null ? null : lec.actualMinutes }
              : lec.actualMinutes !== undefined && b.completed === true
                ? { actualMinutes: lec.actualMinutes }
                : {}),
            ...(parsedDuration !== undefined ? { plannedMinutes: lec.durationMinutes } : {}),
          },
        );
      }
      const autoAddedRevision =
        b.completed === true ? maybeAutoAddChapterToRevision(db, subj, ch, today) : false;
      if (parsedDuration !== undefined || typeof b.completed === 'boolean') {
        recalculateFutureOnly(db, today, 13);
      }
      return { lecture: lec, autoAddedRevision, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, chapterId, lectureId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      const ch = subj?.chapters.find((c) => c.id === chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      const idx = ch.lectures.findIndex((l) => l.id === lectureId);
      if (idx === -1) throw new DemoHttpError('Lecture not found.', 404);
      ch.lectures.splice(idx, 1);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.lectureId === lectureId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/dpps', pathname);
  if (params && method === 'POST') {
    const cleanTitle = cleanTrimmedString(b.title);
    if (!cleanTitle) {
      throw new DemoHttpError('DPP title is required.', 400);
    }
    const parsedQ = b.questionCount !== undefined ? parseFiniteInt(b.questionCount, 1) : undefined;
    const parsedMin = b.estimatedMinutes !== undefined ? parseFiniteInt(b.estimatedMinutes, 10) : undefined;
    if (parsedQ === null || parsedMin === null) {
      throw new DemoHttpError('DPP numeric fields must be valid finite numbers.', 400);
    }
    if (
      b.plannedDate !== undefined &&
      b.plannedDate !== null &&
      b.plannedDate !== '' &&
      !isValidIsoDate(b.plannedDate)
    ) {
      throw new DemoHttpError('plannedDate must be a valid YYYY-MM-DD date.', 400);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const dpp: DppItem = {
        id: `dpp-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        chapterId: typeof b.chapterId === 'string' ? b.chapterId : undefined,
        chapterTag: cleanTrimmedString(b.chapterTag),
        title: cleanTitle,
        questionCount: parsedQ,
        estimatedMinutes: parsedMin ?? db.settings.dppDefaultMinutes,
        completed: false,
        notes: typeof b.notes === 'string' ? b.notes : undefined,
        source: 'manual' as const,
        plannedDate: b.plannedDate ? (b.plannedDate as string) : undefined,
        syllabus: cleanTrimmedString(b.syllabus),
      };
      subj.dpps.push(dpp);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { dpp, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/dpps/:dppId', pathname);
  if (params && method === 'PATCH') {
    const parsedQ =
      b.questionCount !== undefined && b.questionCount !== null
        ? parseFiniteInt(b.questionCount, 0)
        : undefined;
    const parsedSolved = b.solvedCount !== undefined ? parseFiniteInt(b.solvedCount, 0) : undefined;
    const parsedMin =
      b.estimatedMinutes !== undefined ? parseFiniteInt(b.estimatedMinutes, 10) : undefined;
    const parsedActual =
      b.actualMinutes !== undefined && b.actualMinutes !== null
        ? parseFiniteInt(b.actualMinutes, 1)
        : undefined;
    if (parsedQ === null || parsedSolved === null || parsedMin === null || parsedActual === null) {
      throw new DemoHttpError('DPP numeric fields must be valid finite numbers.', 400);
    }
    if (
      b.plannedDate !== undefined &&
      b.plannedDate !== null &&
      b.plannedDate !== '' &&
      !isValidIsoDate(b.plannedDate)
    ) {
      throw new DemoHttpError('plannedDate must be a valid YYYY-MM-DD date.', 400);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const dpp = subj?.dpps.find((d) => d.id === params!.dppId);
      if (!subj || !dpp) throw new DemoHttpError('DPP not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const cleanTitle = cleanTrimmedString(b.title);
      if (cleanTitle) dpp.title = cleanTitle;
      if (b.chapterTag !== undefined) dpp.chapterTag = cleanTrimmedString(b.chapterTag);
      if (b.questionCount !== undefined) {
        dpp.questionCount = b.questionCount === null ? undefined : parsedQ;
      }
      if (parsedSolved !== undefined) dpp.solvedCount = parsedSolved;
      if (parsedMin !== undefined) dpp.estimatedMinutes = parsedMin;
      if (b.actualMinutes !== undefined) {
        dpp.actualMinutes = b.actualMinutes === null ? undefined : parsedActual;
      }
      if (b.notes !== undefined) dpp.notes = String(b.notes);
      if (b.plannedDate !== undefined) {
        dpp.plannedDate = b.plannedDate ? (b.plannedDate as string) : undefined;
      }
      if (b.syllabus !== undefined) dpp.syllabus = cleanTrimmedString(b.syllabus);
      if (b.originTag !== undefined) dpp.originTag = cleanTrimmedString(b.originTag);
      if (b.chapterId !== undefined) dpp.chapterId = cleanTrimmedString(b.chapterId);
      if (typeof b.completed === 'boolean') {
        const wasCompleted = Boolean(dpp.completed);
        dpp.completed = b.completed;
        dpp.completedAt = b.completed ? (wasCompleted ? (dpp.completedAt ?? today) : today) : undefined;
      }
      if (
        b.actualMinutes !== undefined ||
        typeof b.completed === 'boolean' ||
        parsedMin !== undefined
      ) {
        syncBlocksForEntity(
          db,
          { dppId: dpp.id },
          {
            ...(typeof b.completed === 'boolean'
              ? { status: dpp.completed ? 'completed' : 'pending', completedAt: dpp.completedAt }
              : {}),
            ...(b.actualMinutes !== undefined
              ? { actualMinutes: b.actualMinutes === null ? null : dpp.actualMinutes }
              : dpp.actualMinutes !== undefined && b.completed === true
                ? { actualMinutes: dpp.actualMinutes }
                : {}),
            ...(parsedMin !== undefined ? { plannedMinutes: dpp.estimatedMinutes } : {}),
          },
        );
      }
      if (parsedMin !== undefined || typeof b.completed === 'boolean') {
        recalculateFutureOnly(db, today, 13);
      }
      return { dpp, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, dppId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const idx = subj.dpps.findIndex((d) => d.id === dppId);
      if (idx === -1) throw new DemoHttpError('DPP not found.', 404);
      subj.dpps.splice(idx, 1);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.dppId === dppId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/pyqs', pathname);
  if (params && method === 'POST') {
    const delta = parseFiniteInt(b.count);
    if (delta === null || delta === 0) {
      throw new DemoHttpError('Non-zero PYQ count is required.', 400);
    }
    if (b.date !== undefined && b.date !== '' && !isValidIsoDate(b.date)) {
      throw new DemoHttpError('date must be a valid YYYY-MM-DD date.', 400);
    }
    const parsedCorrect =
      b.correctCount !== undefined ? parseFiniteInt(b.correctCount, 0, undefined, false) : undefined;
    const parsedMinutes =
      b.minutesSpent !== undefined ? parseFiniteInt(b.minutesSpent, 0, undefined, false) : undefined;
    if (parsedCorrect === null || parsedMinutes === null) {
      throw new DemoHttpError('PYQ numeric fields must be valid non-negative integers.', 400);
    }
    if (parsedCorrect !== undefined && delta > 0 && parsedCorrect > delta) {
      throw new DemoHttpError('correctCount cannot exceed count.', 400);
    }
    if (parsedCorrect !== undefined && delta < 0 && parsedCorrect > 0) {
      throw new DemoHttpError('correctCount cannot be positive when count is negative.', 400);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const nextSolved = Math.max(0, subj.pyqSolved + delta);
      const appliedDelta = nextSolved - subj.pyqSolved;
      subj.pyqSolved = nextSolved;
      const log = {
        id: `pyq-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        date: typeof b.date === 'string' && b.date ? b.date : today,
        count: appliedDelta,
        correctCount: parsedCorrect,
        minutesSpent: parsedMinutes,
        source: 'manual' as const,
        note: typeof b.note === 'string' ? b.note : undefined,
      };
      subj.pyqLogs.push(log);
      return { log, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/planned-tests/:testId', pathname);
  if (params && method === 'PATCH') {
    if (b.plannedDate !== undefined && !isValidIsoDate(b.plannedDate)) {
      throw new DemoHttpError('plannedDate must be a valid YYYY-MM-DD date.', 400);
    }
    const parsedEst =
      b.estimatedMinutes !== undefined
        ? parseFiniteInt(b.estimatedMinutes, 15, 360, false)
        : undefined;
    const parsedActual =
      b.actualMinutes !== undefined && b.actualMinutes !== null
        ? parseFiniteInt(b.actualMinutes, 1, undefined, false)
        : undefined;
    if (parsedEst === null || parsedActual === null) {
      throw new DemoHttpError(
        parsedEst === null
          ? 'estimatedMinutes must be an integer between 15 and 360.'
          : 'actualMinutes must be a positive integer or null.',
        400,
      );
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const test = subj?.plannedTests?.find((t) => t.id === params!.testId);
      if (!subj || !test) throw new DemoHttpError('Planned test not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const cleanTitle = cleanTrimmedString(b.title);
      if (cleanTitle) test.title = cleanTitle;
      if (b.kind === 'weekly' || b.kind === 'full_syllabus' || b.kind === 'other') {
        test.kind = b.kind;
      }
      if (b.plannedDate !== undefined) test.plannedDate = b.plannedDate as string;
      if (typeof b.syllabus === 'string') test.syllabus = b.syllabus.trim();
      if (Array.isArray(b.chapterTitles)) {
        test.chapterTitles = b.chapterTitles.filter((value): value is string => typeof value === 'string');
      }
      if (typeof b.notes === 'string') test.notes = b.notes;
      if (typeof b.completed === 'boolean') {
        const wasCompleted = Boolean(test.completed);
        test.completed = b.completed;
        test.completedAt = b.completed ? (wasCompleted ? (test.completedAt ?? today) : today) : undefined;
      }
      if (parsedEst !== undefined) test.estimatedMinutes = parsedEst;
      if (b.actualMinutes !== undefined) {
        test.actualMinutes = b.actualMinutes === null ? undefined : parsedActual;
      }
      if (
        typeof b.completed === 'boolean' ||
        b.estimatedMinutes !== undefined ||
        b.actualMinutes !== undefined
      ) {
        syncBlocksForEntity(
          db,
          { testId: test.id },
          {
            ...(typeof b.completed === 'boolean'
              ? { status: test.completed ? 'completed' : 'pending', completedAt: test.completedAt }
              : {}),
            ...(b.estimatedMinutes !== undefined && test.estimatedMinutes !== undefined
              ? { plannedMinutes: test.estimatedMinutes }
              : {}),
            ...(b.actualMinutes !== undefined ? { actualMinutes: test.actualMinutes ?? null } : {}),
          },
        );
      }
      if (
        parsedEst !== undefined ||
        typeof b.completed === 'boolean' ||
        (Boolean(db.settings.timetableGoal?.includeTests) &&
          (b.plannedDate !== undefined || Boolean(cleanTitle)))
      ) {
        recalculateFutureOnly(db, today, 13);
      }
      return { test, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, testId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj || !Array.isArray(subj.plannedTests)) {
        throw new DemoHttpError('Planned test not found.', 404);
      }
      const idx = subj.plannedTests.findIndex((t) => t.id === testId);
      if (idx === -1) throw new DemoHttpError('Planned test not found.', 404);
      subj.plannedTests.splice(idx, 1);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.testId === testId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/planned-tests', pathname);
  if (params && method === 'POST') {
    const cleanTitle = cleanTrimmedString(b.title);
    if (!cleanTitle) {
      throw new DemoHttpError('Test title is required.', 400);
    }
    if (!isValidIsoDate(b.plannedDate)) {
      throw new DemoHttpError('plannedDate must be a valid YYYY-MM-DD date.', 400);
    }
    const parsedEst =
      b.estimatedMinutes !== undefined
        ? parseFiniteInt(b.estimatedMinutes, 15, 360, false)
        : undefined;
    if (parsedEst === null) {
      throw new DemoHttpError('estimatedMinutes must be an integer between 15 and 360.', 400);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const test = {
        id: `test-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: cleanTitle,
        kind: (b.kind === 'full_syllabus' || b.kind === 'other' ? b.kind : 'weekly') as 'weekly' | 'full_syllabus' | 'other',
        plannedDate: b.plannedDate as string,
        syllabus: typeof b.syllabus === 'string' ? b.syllabus.trim() : '',
        ...(parsedEst !== undefined ? { estimatedMinutes: parsedEst } : {}),
        completed: false,
        source: 'manual' as const,
      };
      subj.plannedTests = [...(subj.plannedTests ?? []), test];
      if (!test.completed && db.settings.timetableGoal?.includeTests) {
        recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      }
      return { test, subject: subj, ...buildCurriculumSummary() };
    });
  }

  return NOT_HANDLED;
}
