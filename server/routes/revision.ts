import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { ConfidenceLevel, RevisionRow } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import {
  addDays,
  applyFsrsRevisionReview,
  blockMatchesRevisionRow,
  buildInterleavedDrill,
  createRevisionRow,
  enrichRevisionRow,
  intervalForStage,
  sortRevisionsByUrgency,
} from '../services/spacedRepetition.js';
import { clampDesiredRetention } from '../services/fsrs.js';
import { computeBlockEffectiveAdjustedMinutes, recomputeDayTotals } from '../services/scheduler.js';
import { csvCell, sanitizeSpreadsheetCell } from '../services/csv.js';
import { cleanTrimmedString, isValidIsoDate, parseFiniteInt } from '../services/validation.js';
import { scheduleTickTickTaskSync } from '../services/ticktickTaskSync.js';

export const revisionRouter = Router();

revisionRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const rows = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  res.json({
    today,
    rows,
    dueCount: rows.filter((r) => r.isDue).length,
    totalCount: rows.length,
  });
});

revisionRouter.get('/interleaved-drill', (req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const count = Number(req.query.count ?? 15);
  const items = buildInterleavedDrill(db, today, Number.isFinite(count) ? count : 15);
  res.json({ today, totalQuestions: items.reduce((a, b) => a + b.questionQuota, 0), items });
});

revisionRouter.post('/', (req, res) => {
  const {
    subjectId,
    subjectName,
    chapterId,
    chapterTitle,
    confidence,
    stageIndex,
    notes,
    date,
    completedDate,
  } = req.body as {
    subjectId?: string;
    subjectName?: string;
    chapterId?: string;
    chapterTitle?: string;
    confidence?: ConfidenceLevel;
    stageIndex?: number;
    notes?: string;
    date?: string;
    completedDate?: string;
  };

  const cleanChapterTitle = cleanTrimmedString(chapterTitle);
  if (!cleanChapterTitle) {
    res.status(400).json({ error: 'Chapter title is required.' });
    return;
  }
  const parsedStage =
    stageIndex !== undefined ? parseFiniteInt(stageIndex, 0, 7, false) : 0;
  if (parsedStage === null) {
    res.status(400).json({ error: 'stageIndex must be a valid finite number between 0 and 7.' });
    return;
  }
  if (confidence !== undefined && !['low', 'medium', 'high'].includes(confidence)) {
    res.status(400).json({ error: "Confidence must be 'low', 'medium', or 'high'." });
    return;
  }
  if (date !== undefined && date !== '' && !isValidIsoDate(date)) {
    res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
    return;
  }
  if (completedDate !== undefined && completedDate !== '' && !isValidIsoDate(completedDate)) {
    res.status(400).json({ error: 'completedDate must be a valid YYYY-MM-DD date.' });
    return;
  }

  const created = mutateDatabase((db) => {
    const localToday = getTodayLocal(db.settings.timezoneOffset);
    const effectiveDate = date || completedDate || localToday;
    const effectiveCompletedDate = completedDate || effectiveDate;
    const subj = subjectId ? db.subjects.find((s) => s.id === subjectId) : undefined;
    const row = createRevisionRow({
      id: `rev-${randomUUID().slice(0, 8)}`,
      subjectId: subj?.id ?? subjectId ?? 'general',
      subjectName: subj?.name ?? cleanTrimmedString(subjectName) ?? 'General',
      chapterId,
      chapterTitle: cleanChapterTitle,
      date: effectiveDate,
      completedDate: effectiveCompletedDate,
      stageIndex: parsedStage,
      confidence: confidence ?? 'medium',
      autoAdded: false,
      notes,
    });
    db.revisions.push(row);
    return {
      row,
      rows: sortRevisionsByUrgency(db.revisions, localToday, db.settings.srDesiredRetention),
    };
  });

  res.status(201).json(created);
});

revisionRouter.post('/:id/review', (req, res) => {
  const { confidence, date, note, overrideStageIndex } = req.body as {
    confidence?: ConfidenceLevel;
    date?: string;
    note?: string;
    overrideStageIndex?: number;
  };
  if (!confidence || !['low', 'medium', 'high'].includes(confidence)) {
    res.status(400).json({ error: "Confidence must be 'low', 'medium', or 'high'." });
    return;
  }
  if (date !== undefined && date !== '' && !isValidIsoDate(date)) {
    res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
    return;
  }
  const parsedOverrideStage =
    overrideStageIndex === undefined
      ? undefined
      : typeof overrideStageIndex === 'number' &&
          Number.isInteger(overrideStageIndex) &&
          overrideStageIndex >= 0 &&
          overrideStageIndex <= 7
        ? overrideStageIndex
        : null;
  if (parsedOverrideStage === null) {
    res.status(400).json({ error: 'overrideStageIndex must be an integer between 0 and 7.' });
    return;
  }

  const result = mutateDatabase((db) => {
    const idx = db.revisions.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return null;
    const prev = db.revisions[idx];
    const localToday = getTodayLocal(db.settings.timezoneOffset);
    const reviewDate = date || localToday;
    const dr = clampDesiredRetention(db.settings.srDesiredRetention);
    const updated = applyFsrsRevisionReview(prev, confidence, reviewDate, note, dr, parsedOverrideStage);
    db.revisions[idx] = updated;

    // Two-way sync: mark matching revision block(s) complete on reviewDate (and today if same block)
    const datesToSync = new Set<string>([reviewDate, localToday]);
    const nowIso = new Date().toISOString();
    for (const d of datesToSync) {
      const plan = db.timetable[d];
      if (!plan || plan.closed) continue;
      let planChanged = false;
      for (const blk of plan.blocks) {
        if (blockMatchesRevisionRow(blk, updated)) {
          blk.revisionId = updated.id;
          blk.meta = `S${updated.stageIndex + 1} · ${updated.intervalDays}d`;
          blk.confidence = updated.confidence;
          if (blk.status !== 'completed') {
            blk.status = 'completed';
            blk.completedAt = nowIso;
            blk.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(
              blk,
              db.meta.currentPaceFactor || 1.0,
            );
          }
          planChanged = true;
        }
      }
      if (planChanged) recomputeDayTotals(plan);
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
      rows: sortRevisionsByUrgency(db.revisions, localToday, dr),
    };
  });

  if (!result) {
    res.status(404).json({ error: 'Revision row not found.' });
    return;
  }
  scheduleTickTickTaskSync('revision_review');
  res.json(result);
});

revisionRouter.patch('/:id', (req, res) => {
  const body = req.body as {
    chapterTitle?: string;
    subjectName?: string;
    notes?: string;
    completedDate?: string;
    lastRevisedDate?: string;
    historyDateUpdate?: { index: number; date: string };
  };

  if (body.completedDate !== undefined && !isValidIsoDate(body.completedDate)) {
    res.status(400).json({ error: 'completedDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  if (body.lastRevisedDate !== undefined && !isValidIsoDate(body.lastRevisedDate)) {
    res.status(400).json({ error: 'lastRevisedDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  if (body.historyDateUpdate !== undefined) {
    const h = body.historyDateUpdate;
    if (
      !h ||
      typeof h !== 'object' ||
      !Number.isInteger(h.index) ||
      h.index < 0 ||
      !isValidIsoDate(h.date)
    ) {
      res
        .status(400)
        .json({ error: 'historyDateUpdate must include a non-negative integer index and valid YYYY-MM-DD date.' });
      return;
    }
  }

  const outcome = mutateDatabase((db) => {
    const row = db.revisions.find((r) => r.id === req.params.id);
    if (!row) return { errorStatus: 404 as const, error: 'Revision row not found.' };

    let recalcDue = false;
    if (body.historyDateUpdate !== undefined) {
      const hIdx = body.historyDateUpdate.index;
      if (hIdx >= (row.history?.length ?? 0)) {
        return { errorStatus: 400 as const, error: 'historyDateUpdate.index is out of range.' };
      }
      row.history[hIdx].date = body.historyDateUpdate.date;
      if (hIdx === row.history.length - 1 && body.lastRevisedDate === undefined) {
        row.lastRevisedDate = body.historyDateUpdate.date;
        recalcDue = true;
      } else if (
        hIdx < row.history.length - 1 &&
        row.history[hIdx + 1]?.prevLastRevisedDate !== undefined
      ) {
        row.history[hIdx + 1].prevLastRevisedDate = body.historyDateUpdate.date;
      }
    }

    const cleanChapterTitle = cleanTrimmedString(body.chapterTitle);
    if (cleanChapterTitle) {
      row.chapterTitle = cleanChapterTitle;
    }
    const cleanSubjectName = cleanTrimmedString(body.subjectName);
    if (cleanSubjectName) {
      row.subjectName = cleanSubjectName;
    }
    if (body.notes !== undefined) row.notes = body.notes;

    if (body.completedDate !== undefined) {
      row.completedDate = body.completedDate;
      if ((row.totalRevisions || 0) === 0 && body.lastRevisedDate === undefined) {
        row.lastRevisedDate = body.completedDate;
        recalcDue = true;
      }
    }
    if (body.lastRevisedDate !== undefined) {
      row.lastRevisedDate = body.lastRevisedDate;
      recalcDue = true;
    }
    if (recalcDue) {
      const interval = Math.max(1, row.intervalDays || intervalForStage(row.stageIndex));
      row.nextDueDate = addDays(row.lastRevisedDate, interval);
    }

    const localToday = getTodayLocal(db.settings.timezoneOffset);
    return {
      row: enrichRevisionRow(row, localToday, db.settings.srDesiredRetention),
      rows: sortRevisionsByUrgency(db.revisions, localToday, db.settings.srDesiredRetention),
    };
  });

  if ('errorStatus' in outcome && outcome.errorStatus !== undefined) {
    res.status(outcome.errorStatus).json({ error: outcome.error });
    return;
  }
  res.json(outcome);
});

revisionRouter.post('/restore', (req, res) => {
  const raw = req.body as Partial<RevisionRow> | null;
  const cleanRestoreTitle = raw ? cleanTrimmedString(raw.chapterTitle) : undefined;
  if (!raw || typeof raw.id !== 'string' || !cleanRestoreTitle || !isValidIsoDate(raw.lastRevisedDate)) {
    res.status(400).json({ error: 'Valid revision row with id, chapterTitle, and lastRevisedDate is required.' });
    return;
  }
  let sanitizedHistory: RevisionRow['history'] = [];
  if (raw.history !== undefined) {
    if (!Array.isArray(raw.history)) {
      res.status(400).json({ error: 'history must be an array.' });
      return;
    }
    for (const entry of raw.history) {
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
        res.status(400).json({ error: 'Each history entry must be an object with valid date, confidence, stage, and interval fields.' });
        return;
      }
    }
    sanitizedHistory = raw.history;
  }
  const restored = mutateDatabase((db) => {
    if (db.revisions.some((r) => r.id === raw.id)) {
      const localToday = getTodayLocal(db.settings.timezoneOffset);
      return { row: db.revisions.find((r) => r.id === raw.id)!, rows: sortRevisionsByUrgency(db.revisions, localToday, db.settings.srDesiredRetention) };
    }
    const localToday = getTodayLocal(db.settings.timezoneOffset);
    const row: RevisionRow = {
      id: raw.id!,
      subjectId: typeof raw.subjectId === 'string' ? raw.subjectId : 'general',
      subjectName: typeof raw.subjectName === 'string' ? raw.subjectName : 'General',
      chapterId: typeof raw.chapterId === 'string' ? raw.chapterId : undefined,
      chapterTitle: cleanRestoreTitle,
      stageIndex: parseFiniteInt(raw.stageIndex, 0, 7) ?? 0,
      intervalDays: parseFiniteInt(raw.intervalDays, 1, 365) ?? intervalForStage(parseFiniteInt(raw.stageIndex, 0, 7) ?? 0),
      completedDate: isValidIsoDate(raw.completedDate) ? raw.completedDate : raw.lastRevisedDate,
      lastRevisedDate: raw.lastRevisedDate!,
      nextDueDate: isValidIsoDate(raw.nextDueDate) ? raw.nextDueDate : addDays(raw.lastRevisedDate!, 3),
      confidence: raw.confidence && ['low', 'medium', 'high'].includes(raw.confidence) ? raw.confidence : 'medium',
      totalRevisions: parseFiniteInt(raw.totalRevisions, 0) ?? 0,
      autoAdded: Boolean(raw.autoAdded),
      lastStepBack: Boolean(raw.lastStepBack),
      actionMethod: typeof raw.actionMethod === 'string' ? raw.actionMethod : '',
      notes: typeof raw.notes === 'string' ? raw.notes : undefined,
      history: sanitizedHistory,
      fsrs:
        raw.fsrs &&
        typeof raw.fsrs === 'object' &&
        typeof raw.fsrs.stability === 'number' &&
        Number.isFinite(raw.fsrs.stability) &&
        raw.fsrs.stability > 0 &&
        typeof raw.fsrs.difficulty === 'number' &&
        Number.isFinite(raw.fsrs.difficulty) &&
        raw.fsrs.difficulty > 0
          ? raw.fsrs
          : undefined,
    };
    db.revisions.push(row);
    if (row.chapterId) {
      const ch = db.subjects.find((s) => s.id === row.subjectId)?.chapters.find((c) => c.id === row.chapterId);
      if (ch) ch.autoAddedToRevision = true;
    }
    return { row, rows: sortRevisionsByUrgency(db.revisions, localToday, db.settings.srDesiredRetention) };
  });
  res.status(201).json(restored);
});

revisionRouter.delete('/:id', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const idx = db.revisions.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return false;
    const [removed] = db.revisions.splice(idx, 1);
    if (removed.chapterId) {
      const subj = db.subjects.find((s) => s.id === removed.subjectId);
      const ch = subj?.chapters.find((c) => c.id === removed.chapterId);
      if (ch) ch.autoAddedToRevision = false;
    }
    return true;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Revision row not found.' });
    return;
  }
  res.json({ deleted: true });
});

revisionRouter.get('/export-csv', (req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const isTsv = req.query.format === 'tsv';
  const sep = isTsv ? '\t' : ',';
  const ext = isTsv ? 'tsv' : 'csv';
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

  res.setHeader(
    'Content-Type',
    isTsv ? 'text/tab-separated-values; charset=utf-8' : 'text/csv; charset=utf-8',
  );
  res.setHeader('Content-Disposition', `attachment; filename="gate-revision-${today}.${ext}"`);
  res.send(lines.join('\n'));
});
