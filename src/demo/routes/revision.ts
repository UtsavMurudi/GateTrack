import type { ConfidenceLevel } from '@shared/types';
import { computeBlockEffectiveAdjustedMinutes, recomputeDayTotals } from '@shared/services/scheduler';
import { cleanTrimmedString, isValidIsoDate, parseFiniteInt } from '@shared/services/validation';
import {
  applyFsrsRevisionReview,
  blockMatchesRevisionRow,
  buildInterleavedDrill,
  createRevisionRow,
  enrichRevisionRow,
  intervalForStage,
  sortRevisionsByUrgency,
} from '@shared/services/spacedRepetition';
import { clampDesiredRetention } from '@shared/services/fsrs';
import { csvCell, sanitizeSpreadsheetCell } from '@shared/services/csv';
import { addDays } from '@shared/services/dateUtils';
import { randomUUID } from '../cryptoShim';
import { getDemoDatabase, getDemoTodayLocal, mutateDemoDatabase } from '../demoStore';
import { DemoHttpError, type DemoRouteContext, matchPath, NOT_HANDLED } from './shared';

function buildRevisionCsv(isTsv = false): string {
  const db = getDemoDatabase();
  const today = getDemoTodayLocal(db.settings.timezoneOffset);
  const sep = isTsv ? '\t' : ',';
  const rows = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  const header = [
    'Subject',
    'Chapter',
    'Days Since Revision',
    'Stage',
    'Interval (Days)',
    'Confidence',
    'Next Due Date',
    'Due Now',
    'Action Method',
  ];
  const lines = [
    header.map((h) => (isTsv ? h : csvCell(h))).join(sep),
    ...rows.map((r) =>
      [
        r.subjectName,
        r.chapterTitle,
        r.daysSinceRevision,
        `S${r.stageIndex + 1}`,
        r.intervalDays,
        r.confidence,
        r.nextDueDate,
        r.isDue ? 'YES' : 'NO',
        r.actionMethod,
      ]
        .map((val) => (isTsv ? sanitizeSpreadsheetCell(val).replace(/[\t\r\n]+/g, ' ') : csvCell(val)))
        .join(sep),
    ),
  ];
  return lines.join('\n');
}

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
    return buildRevisionCsv(query.get('format') === 'tsv');
  }
  if (method === 'POST' && pathname === '/revision') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const chapterTitle = String(b.chapterTitle ?? '').trim();
      if (!chapterTitle) throw new DemoHttpError('Chapter title is required.', 400);
      const subj = typeof b.subjectId === 'string' ? db.subjects.find((s) => s.id === b.subjectId) : undefined;
      const effectiveDate = (b.date as string) || (b.completedDate as string) || today;
      const row = createRevisionRow({
        id: `rev-${randomUUID().slice(0, 8)}`,
        subjectId: subj?.id ?? (b.subjectId as string) ?? 'general',
        subjectName: subj?.name ?? (b.subjectName as string) ?? 'General',
        chapterId: b.chapterId as string | undefined,
        chapterTitle,
        date: effectiveDate,
        completedDate: (b.completedDate as string) || effectiveDate,
        stageIndex: Number(b.stageIndex ?? 0),
        confidence: (b.confidence as ConfidenceLevel) ?? 'medium',
        autoAdded: false,
        notes: b.notes as string | undefined,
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
        history: Array.isArray(b.history) ? (b.history as typeof db.revisions[number]['history']) : [],
        fsrs:
          rawFsrs &&
          typeof rawFsrs === 'object' &&
          typeof rawFsrs.stability === 'number' &&
          Number.isFinite(rawFsrs.stability) &&
          rawFsrs.stability > 0 &&
          typeof rawFsrs.difficulty === 'number' &&
          Number.isFinite(rawFsrs.difficulty) &&
          rawFsrs.difficulty > 0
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
      if (typeof b.stageIndex === 'number') {
        row.stageIndex = Math.max(0, Math.min(7, Math.round(b.stageIndex)));
        row.intervalDays = intervalForStage(row.stageIndex);
        recalcDue = true;
      }
      if (recalcDue) {
        row.nextDueDate = addDays(row.lastRevisedDate, Math.max(1, row.intervalDays || intervalForStage(row.stageIndex)));
      }
      if (Array.isArray(b.history)) row.history = b.history as typeof row.history;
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
      return { deleted: true, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    });
  }

  return NOT_HANDLED;
}
