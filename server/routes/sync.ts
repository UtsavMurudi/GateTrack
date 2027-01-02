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
import { buildExportCsv } from '../services/spacedRepetition.js';

export const syncRouter = Router();

function sendCsv(res: import('express').Response, scope: string): void {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const file = buildExportCsv(db, scope, today);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.send(file.content);
}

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
    if (subjectIds !== undefined && subjectIds.length === 0) {
      const db = getDatabase();
      res.json({
        addedSubjects: 0,
        skippedSubjects: 0,
        addedIds: [],
        totalTemplateSubjects: template.subjects.length,
        subjects: [...db.subjects].sort((a, b) => a.order - b.order),
      });
      return;
    }
    const pendingAdditions = countNewTemplateSubjects(
      getDatabase().subjects,
      template.subjects,
      subjectIds,
    );
    if (pendingAdditions > 0) {
      createBackup('pre-subject-seed', false);
    }
    const outcome = mutateDatabase((db) => {
      const merged = mergeSubjectTemplate(db.subjects, template.subjects, subjectIds);
      const today = getTodayLocal(db.settings.timezoneOffset);
      ensureTimetableInitialized(db, today, 14);
      recalculateFutureOnly(db, today, 13);
      return {
        ...merged,
        totalTemplateSubjects: template.subjects.length,
        subjects: [...db.subjects].sort((a, b) => a.order - b.order),
      };
    });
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
