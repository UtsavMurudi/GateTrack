import type { SourceKind, SourceSwitchMode, SubjectPlanSection } from '@shared/types';
import { pruneBlocksFromUnclosedPlans, recalculateFutureOnly, syncBlocksForEntity } from '@shared/services/scheduler';
import { getSubjectTargetMinutes, rebalanceSubjectDurations } from '@shared/services/plannerImport';
import { cleanTrimmedString, parseFiniteFloat, parseFiniteInt } from '@shared/services/validation';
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

export function handleCurriculumRoute({ method, pathname, b }: DemoRouteContext): unknown {
  if (method === 'GET' && pathname === '/curriculum') {
    return buildCurriculumSummary();
  }
  if (method === 'POST' && pathname === '/curriculum/subjects') {
    return mutateDemoDatabase((db) => {
      const name = String(b.name ?? '').trim();
      if (!name) throw new DemoHttpError('Subject name is required.', 400);
      const subject = {
        id: `subj-${randomUUID().slice(0, 8)}`,
        code: typeof b.code === 'string' && b.code.trim() ? b.code.trim().toUpperCase() : deriveSubjectCode(name),
        name,
        accent: (b.accent as 'amber' | 'olive' | 'cobalt' | 'red') ?? 'amber',
        order: db.subjects.length + 1,
        chapters: [],
        dpps: [],
        pyqTarget: Math.max(0, Math.round(Number(b.pyqTarget ?? 100))),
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
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      if (typeof b.name === 'string' && b.name.trim()) subj.name = b.name.trim();
      if (typeof b.code === 'string' && b.code.trim()) subj.code = b.code.trim().toUpperCase();
      if (b.accent) subj.accent = b.accent as typeof subj.accent;
      if (b.pyqTarget !== undefined) subj.pyqTarget = Math.max(0, Math.round(Number(b.pyqTarget)));
      if (b.pyqSolved !== undefined) subj.pyqSolved = Math.max(0, Math.round(Number(b.pyqSolved)));
      if (b.pyqAccuracyPct !== undefined) subj.pyqAccuracyPct = Number(b.pyqAccuracyPct);
      return { subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const removedId = params.subjectId;
    return mutateDemoDatabase((db) => {
      db.subjects = db.subjects.filter((s) => s.id !== removedId);
      db.revisions = db.revisions.filter((r) => r.subjectId !== removedId);
      for (const sess of db.ticktickCache.sessions) {
        if (sess.subjectId === removedId) {
          sess.subjectId = undefined;
          sess.manualAssignment = false;
          sess.autoMatchedBy = undefined;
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
        db.settings.activeSubjectIds = db.settings.activeSubjectIds.filter((x) => x !== removedId);
      }
      if (db.settings.subjectTargetDates && removedId in db.settings.subjectTargetDates) {
        delete db.settings.subjectTargetDates[removedId];
      }
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.subjectId === removedId);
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
        try {
          const parsed = new URL(cleaned);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new DemoHttpError('sourceUrl must be a valid http:// or https:// URL.', 400);
          }
          validatedSourceUrl = parsed.toString();
        } catch {
          throw new DemoHttpError('sourceUrl must be a valid http:// or https:// URL.', 400);
        }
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
      for (let i = 0; i < incomingSections.length; i += 1) {
        const incoming = incomingSections[i];
        const parsedHours = parsedHoursByIndex[i];
        const existing = incoming.id ? sections.find((s) => s.id === incoming.id) : undefined;
        if (existing) {
          const cleanLabel = cleanTrimmedString(incoming.label);
          if (cleanLabel) existing.label = cleanLabel;
          if (parsedHours !== undefined) existing.targetHours = Math.round(parsedHours * 100) / 100;
          if (incoming.sourceFile !== undefined) existing.sourceFile = cleanTrimmedString(incoming.sourceFile);
          if (Array.isArray(incoming.chapterIds)) {
            existing.chapterIds = incoming.chapterIds.filter(
              (cid): cid is string => typeof cid === 'string' && subj.chapters.some((c) => c.id === cid),
            );
          }
        } else if (incoming.id && cleanTrimmedString(incoming.label) && parsedHours !== undefined) {
          const chapterIds = Array.isArray(incoming.chapterIds)
            ? incoming.chapterIds.filter(
                (cid): cid is string => typeof cid === 'string' && subj.chapters.some((c) => c.id === cid),
              )
            : [];
          sections.push({
            id: incoming.id,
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
      subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
      const outcome = rebalanceSubjectDurations(subj, { markOverride: true, updateTimestamp: true });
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
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      const lecture = {
        id: `lec-${randomUUID().slice(0, 8)}`,
        title: String(b.title ?? 'New Lecture').trim(),
        order: ch.lectures.length + 1,
        durationMinutes: Math.max(10, Math.round(Number(b.durationMinutes ?? 60))),
        completed: false,
        source: 'manual' as const,
      };
      ch.lectures.push(lecture);
      return { lecture, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      const lec = ch?.lectures.find((l) => l.id === params!.lectureId);
      if (!subj || !ch || !lec) throw new DemoHttpError('Lecture not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.title === 'string' && b.title.trim()) lec.title = b.title.trim();
      if (b.durationMinutes !== undefined) {
        lec.durationMinutes = Math.max(1, Math.round(Number(b.durationMinutes)));
        lec.durationOverride = true;
      }
      if (b.actualMinutes !== undefined) {
        lec.actualMinutes = b.actualMinutes === null ? undefined : Math.max(1, Math.round(Number(b.actualMinutes)));
      }
      if (typeof b.completed === 'boolean') {
        lec.completed = b.completed;
        lec.completedAt = b.completed ? (typeof b.completedAt === 'string' ? b.completedAt : today) : undefined;
        syncBlocksForEntity(
          db,
          { lectureId: lec.id },
          { status: b.completed ? 'completed' : 'pending', completedAt: lec.completedAt },
        );
      }
      return { lecture: lec, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, chapterId, lectureId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      const ch = subj?.chapters.find((c) => c.id === chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      ch.lectures = ch.lectures.filter((l) => l.id !== lectureId);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.lectureId === lectureId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/dpps', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const dpp = {
        id: `dpp-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New DPP').trim(),
        estimatedMinutes: Math.max(10, Math.round(Number(b.estimatedMinutes ?? 45))),
        completed: false,
        source: 'manual' as const,
      };
      subj.dpps.push(dpp);
      return { dpp, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/dpps/:dppId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const dpp = subj?.dpps.find((d) => d.id === params!.dppId);
      if (!subj || !dpp) throw new DemoHttpError('DPP not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.title === 'string' && b.title.trim()) dpp.title = b.title.trim();
      if (b.estimatedMinutes !== undefined) dpp.estimatedMinutes = Math.max(5, Math.round(Number(b.estimatedMinutes)));
      if (typeof b.completed === 'boolean') {
        dpp.completed = b.completed;
        dpp.completedAt = b.completed ? today : undefined;
        syncBlocksForEntity(
          db,
          { dppId: dpp.id },
          { status: b.completed ? 'completed' : 'pending', completedAt: dpp.completedAt },
        );
      }
      return { dpp, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, dppId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      subj.dpps = subj.dpps.filter((d) => d.id !== dppId);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.dppId === dppId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/pyqs', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const count = Math.max(1, Math.round(Number(b.count ?? 1)));
      const log = {
        id: `pyq-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        date: typeof b.date === 'string' ? b.date : today,
        count,
        correctCount: b.correctCount !== undefined ? Number(b.correctCount) : undefined,
        minutesSpent: b.minutesSpent !== undefined ? Number(b.minutesSpent) : undefined,
        source: 'manual' as const,
        note: typeof b.note === 'string' ? b.note : undefined,
      };
      subj.pyqLogs.push(log);
      subj.pyqSolved += count;
      return { log, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/planned-tests/:testId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const test = subj?.plannedTests?.find((t) => t.id === params!.testId);
      if (!subj || !test) throw new DemoHttpError('Planned test not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.completed === 'boolean') {
        test.completed = b.completed;
        test.completedAt = b.completed ? today : undefined;
        syncBlocksForEntity(
          db,
          { testId: test.id },
          { status: b.completed ? 'completed' : 'pending', completedAt: test.completedAt },
        );
      }
      if (typeof b.notes === 'string') test.notes = b.notes;
      return { test, subject: subj, ...buildCurriculumSummary() };
    });
  }
  if (params && method === 'DELETE') {
    const { subjectId, testId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      subj.plannedTests = (subj.plannedTests ?? []).filter((t) => t.id !== testId);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.testId === testId);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    });
  }

  params = matchPath('/curriculum/subjects/:subjectId/planned-tests', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const test = {
        id: `test-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New Planned Test').trim(),
        kind: (b.kind === 'full_syllabus' || b.kind === 'other' ? b.kind : 'weekly') as 'weekly' | 'full_syllabus' | 'other',
        plannedDate: typeof b.plannedDate === 'string' ? b.plannedDate : today,
        syllabus: typeof b.syllabus === 'string' ? b.syllabus : '',
        estimatedMinutes: Math.max(15, Math.round(Number(b.estimatedMinutes ?? 90))),
        completed: false,
        source: 'manual' as const,
      };
      subj.plannedTests = [...(subj.plannedTests ?? []), test];
      return { test, subject: subj, ...buildCurriculumSummary() };
    });
  }

  return NOT_HANDLED;
}
