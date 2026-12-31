import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { AppDatabase } from '../types.js';
import {
  createBackup,
  getDatabase,
  getTodayLocal,
  listBackups,
  loadDemoWorkspace,
  mutateDatabase,
  restoreBackup,
  saveDatabase,
  wipeDemoWorkspace,
} from '../store.js';
import {
  countNewTemplateSubjects,
  loadSubjectsTemplate,
  mergeSubjectTemplate,
  summarizeSubjectsTemplate,
} from '../services/subjectSeed.js';
import { ensureTimetableInitialized, recalculateFutureOnly } from '../services/scheduler.js';
import { scheduleTickTickTaskSync } from '../services/ticktickTaskSync.js';
import { sortRevisionsByUrgency } from '../services/spacedRepetition.js';
import { csvCell } from '../services/csv.js';

export const syncRouter = Router();

function buildCsv(db: AppDatabase, scope: string, today: string): { filename: string; content: string; contentType: string } {
  if (scope === 'revisions') {
    const rows = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
    const lines = [
      ['Subject', 'Chapter', 'Days Since', 'Stage', 'Interval (d)', 'Confidence', 'Next Due', 'Action Method'].map(csvCell).join(','),
      ...rows.map((r) =>
        [
          r.subjectName,
          r.chapterTitle,
          r.daysSinceRevision,
          `S${r.stageIndex + 1}`,
          r.intervalDays,
          r.confidence,
          r.nextDueDate,
          r.actionMethod,
        ]
          .map(csvCell)
          .join(','),
      ),
    ];
    return { filename: `gcc-revisions-${today}.csv`, content: lines.join('\n'), contentType: 'text/csv; charset=utf-8' };
  }

  if (scope === 'pyqs') {
    const lines = [
      ['Subject Code', 'Subject', 'PYQ Solved', 'PYQ Target', 'Mocks Completed', 'Mocks Total'].map(csvCell).join(','),
      ...db.subjects.map((s) =>
        [s.code, s.name, s.pyqSolved, s.pyqTarget, s.mockStats?.completed ?? 0, s.mockStats?.total ?? 0]
          .map(csvCell)
          .join(','),
      ),
    ];
    return { filename: `gcc-pyqs-${today}.csv`, content: lines.join('\n'), contentType: 'text/csv; charset=utf-8' };
  }

  const lines = [
    ['Subject Code', 'Subject', 'Chapter', 'Item Type', 'Title', 'Planned Min', 'Actual Min', 'Completed', 'Notes'].map(csvCell).join(','),
  ];
  for (const s of db.subjects) {
    for (const ch of s.chapters) {
      for (const l of ch.lectures) {
        lines.push(
          [s.code, s.name, ch.title, 'lecture', l.title, l.durationMinutes, l.actualMinutes ?? '', l.completed ? 'yes' : 'no', l.notes ?? '']
            .map(csvCell)
            .join(','),
        );
      }
    }
    for (const d of s.dpps) {
      lines.push(
        [s.code, s.name, d.chapterTag ?? '', 'dpp', d.title, d.estimatedMinutes, d.actualMinutes ?? '', d.completed ? 'yes' : 'no', d.notes ?? '']
          .map(csvCell)
          .join(','),
      );
    }
  }
  return { filename: `gcc-curriculum-${today}.csv`, content: lines.join('\n'), contentType: 'text/csv; charset=utf-8' };
}

function sendCsv(res: import('express').Response, scope: string): void {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const file = buildCsv(db, scope, today);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.send(file.content);
}

syncRouter.get('/audit', (_req, res) => {
  const db = getDatabase();
  res.json({ entries: db.syncAuditLog ?? [] });
});

syncRouter.post('/demo/load', (_req, res) => {
  createBackup('pre-demo');
  const db = loadDemoWorkspace();
  res.json({ loaded: true, isDemo: db.meta.isDemo, subjectCount: db.subjects.length });
});

syncRouter.post('/demo/wipe', (_req, res) => {
  createBackup('pre-wipe');
  const db = wipeDemoWorkspace();
  res.json({ wiped: true, isDemo: db.meta.isDemo, subjectCount: db.subjects.length });
});

syncRouter.get('/subjects-template', (_req, res) => {
  try {
    const template = loadSubjectsTemplate();
    res.json({
      schemaVersion: template.schemaVersion,
      subjects: summarizeSubjectsTemplate(template),
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to load syllabus template.',
    });
  }
});

syncRouter.post('/seed-subjects', (req, res) => {
  try {
    const body = (req.body ?? {}) as { subjectIds?: unknown };
    const subjectIds = Array.isArray(body.subjectIds)
      ? body.subjectIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : undefined;
    const template = loadSubjectsTemplate();
    const pendingAdditions = countNewTemplateSubjects(
      getDatabase().subjects,
      template.subjects,
      subjectIds,
    );
    if (pendingAdditions > 0) {
      createBackup('pre-subject-seed', false);
    }
    let rolledOver = false;
    const outcome = mutateDatabase((db) => {
      const merged = mergeSubjectTemplate(db.subjects, template.subjects, subjectIds);
      const today = getTodayLocal(db.settings.timezoneOffset);
      const { changed } = ensureTimetableInitialized(db, today, 14);
      rolledOver = changed;
      recalculateFutureOnly(db, today, 13);
      return {
        ...merged,
        totalTemplateSubjects: template.subjects.length,
        subjects: [...db.subjects].sort((a, b) => a.order - b.order),
      };
    });
    if (rolledOver) {
      scheduleTickTickTaskSync('rollover');
    }
    res.json(outcome);
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to seed syllabus template.',
    });
  }
});

syncRouter.get('/backups', (_req, res) => {
  res.json({ backups: listBackups() });
});

syncRouter.post('/backup', (req, res) => {
  const label = typeof req.body?.label === 'string' ? req.body.label : `manual-${randomUUID().slice(0, 4)}`;
  const backup = createBackup(label);
  res.json({ backup });
});

syncRouter.post('/restore', (req, res) => {
  try {
    const body = req.body as { filename?: string; data?: Partial<AppDatabase> };
    const next = restoreBackup({ filename: body?.filename, data: body?.data });
    const today = getTodayLocal(next.settings.timezoneOffset);
    const { changed } = ensureTimetableInitialized(next, today, 14);
    if (changed) saveDatabase(next);
    res.json({
      restored: true,
      isDemo: next.meta.isDemo,
      subjectsCount: next.subjects.length,
      revisionsCount: next.revisions.length,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed.' });
  }
});

syncRouter.get('/export-json', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="gcc-backup-${today}.json"`);
  res.send(JSON.stringify(db, null, 2));
});

syncRouter.get('/export-csv', (req, res) => {
  sendCsv(res, String(req.query.scope || 'all'));
});

syncRouter.post('/export-csv', (req, res) => {
  sendCsv(res, String(req.body?.scope || 'all'));
});
