import type { ConfidenceLevel, RevisionRow } from '@shared/types';
import {
  computeBlockEffectiveAdjustedMinutes,
  pruneBlocksFromUnclosedPlans,
  recalculateFutureOnly,
  recomputeDayTotals,
} from '@shared/services/scheduler';
import { cleanTrimmedString, isValidIsoDate, parseFiniteInt } from '@shared/services/validation';
import {
  applyFsrsRevisionReview,
  blockMatchesRevisionRow,
  buildInterleavedDrill,
  buildRevisionCsv,
  createRevisionRow,
  enrichRevisionRow,
  intervalForStage,
  sortRevisionsByUrgency,
} from '@shared/services/spacedRepetition';
import { clampDesiredRetention } from '@shared/services/fsrs';
import { addDays } from '@shared/services/dateUtils';
import { randomUUID } from '../cryptoShim';
import { getDemoDatabase, getDemoTodayLocal, mutateDemoDatabase } from '../demoStore';
import { DemoHttpError, type DemoRouteContext, matchPath, NOT_HANDLED } from './shared';

export function handleRevisionRoute({ method, pathname, query, b }: DemoRouteContext): unknown {
  if (method === 'GET' && pathname === '/revision') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const rows = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
    return { today, rows, dueCount: rows.filter((r) => r.isDue).length, totalCount: rows.length };
  }
  if (method === 'GET' && pathname === '/revision/interleaved-drill') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const count = Number(query.get('count') ?? 15);
    const items = buildInterleavedDrill(db, today, Number.isFinite(count) ? count : 15);
    return { today, totalQuestions: items.reduce((a, x) => a + x.questionQuota, 0), items };
  }
  if (method === 'GET' && pathname === '/revision/export-csv') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    return buildRevisionCsv(db.revisions, today, db.settings.srDesiredRetention, query.get('format') === 'tsv');
  }
  if (method === 'POST' && pathname === '/revision') {
    const chapterTitle = cleanTrimmedString(b.chapterTitle);
    if (!chapterTitle) throw new DemoHttpError('Chapter title is required.', 400);
    const parsedStage = b.stageIndex !== undefined ? parseFiniteInt(b.stageIndex, 0, 7, false) : 0;
    if (parsedStage === null) {
      throw new DemoHttpError('stageIndex must be a valid finite number between 0 and 7.', 400);
    }
    if (b.confidence !== undefined && !['low', 'medium', 'high'].includes(String(b.confidence))) {
      throw new DemoHttpError("Confidence must be 'low', 'medium', or 'high'.", 400);
    }
    if (b.date !== undefined && b.date !== '' && !isValidIsoDate(b.date)) {
      throw new DemoHttpError('date must be a valid YYYY-MM-DD date.', 400);
    }
    if (b.completedDate !== undefined && b.completedDate !== '' && !isValidIsoDate(b.completedDate)) {
      throw new DemoHttpError('completedDate must be a valid YYYY-MM-DD date.', 400);
    }
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const subj = typeof b.subjectId === 'string' ? db.subjects.find((s) => s.id === b.subjectId) : undefined;
      const effectiveDate =
        (typeof b.date === 'string' && b.date) ||
        (typeof b.completedDate === 'string' && b.completedDate) ||
        today;
      const effectiveCompletedDate =
        (typeof b.completedDate === 'string' && b.completedDate) || effectiveDate;
      const row = createRevisionRow({
        id: `rev-${randomUUID().slice(0, 8)}`,
        subjectId: subj?.id ?? (typeof b.subjectId === 'string' ? b.subjectId : 'general'),
        subjectName: subj?.name ?? cleanTrimmedString(b.subjectName) ?? 'General',
        chapterId: typeof b.chapterId === 'string' ? b.chapterId : undefined,
        chapterTitle,
        date: effectiveDate,
        completedDate: effectiveCompletedDate,
        stageIndex: parsedStage,
        confidence: (b.confidence as ConfidenceLevel) ?? 'medium',
        autoAdded: false,
        notes: typeof b.notes === 'string' ? b.notes : undefined,
      });
      db.revisions.push(row);
      return { row, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    });
  }

  let params = matchPath('/revision/:id/review', pathname);
  if (params && method === 'POST') {
    const revId = params.id;
    if (!b.confidence || !['low', 'medium', 'high'].includes(String(b.confidence))) {
      throw new DemoHttpError("Confidence must be 'low', 'medium', or 'high'.", 400);
    }
    if (b.date !== undefined && b.date !== '' && !isValidIsoDate(b.date)) {
      throw new DemoHttpError('date must be a valid YYYY-MM-DD date.', 400);
    }
    const parsedOverrideStage =
      b.overrideStageIndex === undefined
        ? undefined
        : typeof b.overrideStageIndex === 'number' &&
            Number.isInteger(b.overrideStageIndex) &&
            b.overrideStageIndex >= 0 &&
            b.overrideStageIndex <= 7
          ? b.overrideStageIndex
          : null;
    if (parsedOverrideStage === null) {
      throw new DemoHttpError('overrideStageIndex must be an integer between 0 and 7.', 400);
    }
    return mutateDemoDatabase((db) => {
      const idx = db.revisions.findIndex((r) => r.id === revId);
      if (idx === -1) throw new DemoHttpError('Revision row not found.', 404);
      const prev = db.revisions[idx];
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const reviewDate = (typeof b.date === 'string' && b.date) || today;
      const dr = clampDesiredRetention(db.settings.srDesiredRetention);
      const confidence = b.confidence as ConfidenceLevel;
      const updated = applyFsrsRevisionReview(
        prev,
        confidence,
        reviewDate,
        b.note as string | undefined,
        dr,
        parsedOverrideStage,
      );
      db.revisions[idx] = updated;
      const nowIso = new Date().toISOString();
      for (const d of new Set([reviewDate, today])) {
        const plan = db.timetable[d];
        if (!plan || plan.closed) continue;
        let changed = false;
        for (const blk of plan.blocks) {
          if (blockMatchesRevisionRow(blk, updated)) {
            blk.revisionId = updated.id;
            blk.meta = `S${updated.stageIndex + 1} · ${updated.intervalDays}d`;
            blk.confidence = updated.confidence;
            if (blk.status !== 'completed') {
              blk.status = 'completed';
              blk.completedAt = nowIso;
              blk.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(blk, db.meta.currentPaceFactor || 1.0);
            }
            changed = true;
          }
        }
        if (changed) recomputeDayTotals(plan);
      }
      recalculateFutureOnly(db, today, 13);
      const transitionSummary =
        parsedOverrideStage !== undefined
          ? `Manual override: ${prev.intervalDays}d -> ${updated.intervalDays}d`
          : confidence === 'low'
            ? `FSRS lapse repair: ${prev.intervalDays}d -> ${updated.intervalDays}d`
            : confidence === 'medium'
              ? `FSRS Hard: ${prev.intervalDays}d -> ${updated.intervalDays}d`
              : `FSRS Good: ${prev.intervalDays}d -> ${updated.intervalDays}d`;
      return {
        row: updated,
        transitionSummary,
        rows: sortRevisionsByUrgency(db.revisions, today, dr),
      };
    });
  }

  if (method === 'POST' && pathname === '/revision/restore') {
    const cleanRestoreTitle = cleanTrimmedString(b.chapterTitle);
    if (typeof b.id !== 'string' || !cleanRestoreTitle || !isValidIsoDate(b.lastRevisedDate)) {
      throw new DemoHttpError('Valid revision row with id, chapterTitle, and lastRevisedDate is required.', 400);
    }
    let sanitizedHistory: RevisionRow['history'] = [];
    if (b.history !== undefined) {
      if (!Array.isArray(b.history)) {
        throw new DemoHttpError('history must be an array.', 400);
      }
      for (const entry of b.history) {
        if (
          !entry ||
          typeof entry !== 'object' ||
          Array.isArray(entry) ||
          !isValidIsoDate((entry as { date?: unknown }).date) ||
          !['low', 'medium', 'high'].includes(String((entry as { confidence?: unknown }).confidence)) ||
          typeof (entry as { prevStage?: unknown }).prevStage !== 'number' ||
          !Number.isFinite((entry as { prevStage: number }).prevStage) ||
          typeof (entry as { nextStage?: unknown }).nextStage !== 'number' ||
          !Number.isFinite((entry as { nextStage: number }).nextStage) ||
          typeof (entry as { prevIntervalDays?: unknown }).prevIntervalDays !== 'number' ||
          !Number.isFinite((entry as { prevIntervalDays: number }).prevIntervalDays) ||
          typeof (entry as { nextIntervalDays?: unknown }).nextIntervalDays !== 'number' ||
          !Number.isFinite((entry as { nextIntervalDays: number }).nextIntervalDays)
        ) {
          throw new DemoHttpError(
            'Each history entry must be an object with valid date, confidence, stage, and interval fields.',
            400,
          );
        }
      }
      sanitizedHistory = b.history as RevisionRow['history'];
    }
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const existing = db.revisions.find((r) => r.id === b.id);
      if (existing) {
        return { row: existing, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
      }
      const stageIndex = parseFiniteInt(b.stageIndex, 0, 7) ?? 0;
      const rawFsrs = b.fsrs as { stability?: unknown; difficulty?: unknown; reps?: unknown; lapses?: unknown; desiredRetention?: unknown } | undefined;
      const row = {
        id: b.id as string,
        subjectId: typeof b.subjectId === 'string' ? b.subjectId : 'general',
        subjectName: typeof b.subjectName === 'string' ? b.subjectName : 'General',
        chapterId: typeof b.chapterId === 'string' ? b.chapterId : undefined,
        chapterTitle: cleanRestoreTitle,
        stageIndex,
        intervalDays: parseFiniteInt(b.intervalDays, 1, 365) ?? intervalForStage(stageIndex),
        completedDate: isValidIsoDate(b.completedDate) ? b.completedDate : (b.lastRevisedDate as string),
        lastRevisedDate: b.lastRevisedDate as string,
        nextDueDate: isValidIsoDate(b.nextDueDate) ? b.nextDueDate : addDays(b.lastRevisedDate as string, 3),
        confidence: (b.confidence && ['low', 'medium', 'high'].includes(String(b.confidence)) ? b.confidence : 'medium') as ConfidenceLevel,
        totalRevisions: parseFiniteInt(b.totalRevisions, 0) ?? 0,
        autoAdded: Boolean(b.autoAdded),
        lastStepBack: Boolean(b.lastStepBack),
        actionMethod: typeof b.actionMethod === 'string' ? b.actionMethod : '',
        notes: typeof b.notes === 'string' ? b.notes : undefined,
        history: sanitizedHistory,
        fsrs:
          rawFsrs &&
          typeof rawFsrs === 'object' &&
          typeof rawFsrs.stability === 'number' &&
          Number.isFinite(rawFsrs.stability) &&
          rawFsrs.stability > 0 &&
          rawFsrs.stability <= 3650 &&
          typeof rawFsrs.difficulty === 'number' &&
          Number.isFinite(rawFsrs.difficulty) &&
          rawFsrs.difficulty > 0 &&
          rawFsrs.difficulty <= 10
            ? (rawFsrs as typeof db.revisions[number]['fsrs'])
            : undefined,
      };
      db.revisions.push(row);
      if (row.chapterId) {
        const ch = db.subjects.find((s) => s.id === row.subjectId)?.chapters.find((c) => c.id === row.chapterId);
        if (ch) ch.autoAddedToRevision = true;
      }
      return { row, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    });
  }

  params = matchPath('/revision/:id', pathname);
  if (params && method === 'PATCH') {
    const revId = params.id;
    if (b.completedDate !== undefined && !isValidIsoDate(b.completedDate)) {
      throw new DemoHttpError('completedDate must be a valid YYYY-MM-DD date.', 400);
    }
    if (b.lastRevisedDate !== undefined && !isValidIsoDate(b.lastRevisedDate)) {
      throw new DemoHttpError('lastRevisedDate must be a valid YYYY-MM-DD date.', 400);
    }
    const historyUpdate = b.historyDateUpdate as { index?: unknown; date?: unknown } | undefined;
    if (historyUpdate !== undefined) {
      if (
        !historyUpdate ||
        typeof historyUpdate !== 'object' ||
        !Number.isInteger(historyUpdate.index) ||
        (historyUpdate.index as number) < 0 ||
        !isValidIsoDate(historyUpdate.date)
      ) {
        throw new DemoHttpError('historyDateUpdate must include a non-negative integer index and valid YYYY-MM-DD date.', 400);
      }
    }
    return mutateDemoDatabase((db) => {
      const row = db.revisions.find((r) => r.id === revId);
      if (!row) throw new DemoHttpError('Revision row not found.', 404);
      let recalcDue = false;
      if (historyUpdate !== undefined) {
        const idx = historyUpdate.index as number;
        if (idx >= (row.history?.length ?? 0)) {
          throw new DemoHttpError('historyDateUpdate.index is out of range.', 400);
        }
        row.history[idx].date = historyUpdate.date as string;
        if (idx === row.history.length - 1 && b.lastRevisedDate === undefined) {
          row.lastRevisedDate = historyUpdate.date as string;
          recalcDue = true;
        } else if (
          idx < row.history.length - 1 &&
          row.history[idx + 1]?.prevLastRevisedDate !== undefined
        ) {
          row.history[idx + 1].prevLastRevisedDate = historyUpdate.date as string;
        }
      }
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.chapterTitle === 'string' && b.chapterTitle.trim()) row.chapterTitle = b.chapterTitle.trim();
      if (typeof b.subjectName === 'string' && b.subjectName.trim()) row.subjectName = b.subjectName.trim();
      if (typeof b.notes === 'string') row.notes = b.notes;
      if (typeof b.completedDate === 'string') {
        row.completedDate = b.completedDate;
        if ((row.totalRevisions || 0) === 0 && b.lastRevisedDate === undefined) {
          row.lastRevisedDate = b.completedDate;
          recalcDue = true;
        }
      }
      if (typeof b.lastRevisedDate === 'string') {
        row.lastRevisedDate = b.lastRevisedDate;
        recalcDue = true;
      }
      if (recalcDue) {
        row.nextDueDate = addDays(row.lastRevisedDate, Math.max(1, row.intervalDays || intervalForStage(row.stageIndex)));
      }
      return {
        row: enrichRevisionRow(row, today, db.settings.srDesiredRetention),
        rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention),
      };
    });
  }
  if (params && method === 'DELETE') {
    const revId = params.id;
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const idx = db.revisions.findIndex((r) => r.id === revId);
      if (idx === -1) throw new DemoHttpError('Revision row not found.', 404);
      const [removed] = db.revisions.splice(idx, 1);
      if (removed.chapterId) {
        const ch = db.subjects
          .find((s) => s.id === removed.subjectId)
          ?.chapters.find((c) => c.id === removed.chapterId);
        if (ch) ch.autoAddedToRevision = false;
      }
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.revisionId === revId);
      recalculateFutureOnly(db, today, 13);
      return { deleted: true, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    });
  }

  return NOT_HANDLED;
}
