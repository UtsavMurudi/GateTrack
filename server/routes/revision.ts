import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { ConfidenceLevel } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import {
  applyFsrsRevisionReview,
  createRevisionRow,
  sortRevisionsByUrgency,
} from '../services/spacedRepetition.js';
import { clampDesiredRetention } from '../services/fsrs.js';
import { buildInterleavedDrill, resolvePrerequisiteIds } from '../services/prereqs.js';
import { csvCell, sanitizeSpreadsheetCell } from '../services/csv.js';
import { isValidIsoDate } from '../services/validation.js';

export const revisionRouter = Router();

revisionRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const byId = new Map(db.subjects.map((s) => [s.id, s]));
  const rows = sortRevisionsByUrgency(db.revisions, today).map((row) => {
    const subj = byId.get(row.subjectId);
    const prereqCodes = subj
      ? resolvePrerequisiteIds(subj, db.subjects)
          .map((id) => byId.get(id)?.code)
          .filter((c): c is string => Boolean(c))
      : [];
    return { ...row, prereqCodes };
  });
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
  const { subjectId, subjectName, chapterId, chapterTitle, confidence, stageIndex, notes } =
    req.body as {
      subjectId?: string;
      subjectName?: string;
      chapterId?: string;
      chapterTitle?: string;
      confidence?: ConfidenceLevel;
      stageIndex?: number;
      notes?: string;
    };

  if (!chapterTitle || !chapterTitle.trim()) {
    res.status(400).json({ error: 'Chapter title is required.' });
    return;
  }

  const created = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    const subj = subjectId ? db.subjects.find((s) => s.id === subjectId) : undefined;
    const row = createRevisionRow({
      id: `rev-${randomUUID().slice(0, 8)}`,
      subjectId: subj?.id ?? subjectId ?? 'general',
      subjectName: subj?.name ?? subjectName?.trim() ?? 'General',
      chapterId,
      chapterTitle: chapterTitle.trim(),
      date: today,
      stageIndex: stageIndex ?? 0,
      confidence: confidence ?? 'medium',
      autoAdded: false,
      notes,
    });
    db.revisions.push(row);
    return {
      row,
      rows: sortRevisionsByUrgency(db.revisions, today),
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

  const result = mutateDatabase((db) => {
    const idx = db.revisions.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return null;
    const prev = db.revisions[idx];
    const today = date || getTodayLocal(db.settings.timezoneOffset);
    const dr = clampDesiredRetention(db.settings.srDesiredRetention);
    const updated = applyFsrsRevisionReview(prev, confidence, today, note, dr, overrideStageIndex);
    db.revisions[idx] = updated;

    const transitionSummary =
      typeof overrideStageIndex === 'number'
        ? `Manual override: ${prev.intervalDays}d -> ${updated.intervalDays}d`
        : confidence === 'low'
          ? `FSRS lapse repair: ${prev.intervalDays}d -> ${updated.intervalDays}d`
          : confidence === 'medium'
            ? `FSRS Hard: ${prev.intervalDays}d -> ${updated.intervalDays}d`
            : `FSRS Good: ${prev.intervalDays}d -> ${updated.intervalDays}d`;

    return {
      row: updated,
      transitionSummary,
      rows: sortRevisionsByUrgency(db.revisions, today),
    };
  });

  if (!result) {
    res.status(404).json({ error: 'Revision row not found.' });
    return;
  }
  res.json(result);
});

revisionRouter.patch('/:id', (req, res) => {
  const updated = mutateDatabase((db) => {
    const row = db.revisions.find((r) => r.id === req.params.id);
    if (!row) return null;
    const body = req.body as { chapterTitle?: string; subjectName?: string; notes?: string };
    if (body.chapterTitle !== undefined && body.chapterTitle.trim()) {
      row.chapterTitle = body.chapterTitle.trim();
    }
    if (body.subjectName !== undefined && body.subjectName.trim()) {
      row.subjectName = body.subjectName.trim();
    }
    if (body.notes !== undefined) row.notes = body.notes;
    return row;
  });
  if (!updated) {
    res.status(404).json({ error: 'Revision row not found.' });
    return;
  }
  res.json({ row: updated });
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
  const rows = sortRevisionsByUrgency(db.revisions, today);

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
