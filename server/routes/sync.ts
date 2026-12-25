import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type {
  AppDatabase,
  GateGrindDirectStatus,
  GateGrindSyncPayload,
  ListPassRule,
  SyncApplyRequest,
} from '../types.js';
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
  applyGateGrindSync,
  isGateGrindSyncNoOp,
  previewGateGrindSync,
} from '../services/syncDiff.js';
import { validateGateGrindPayload } from '../services/gateGrindPayload.js';
import {
  deleteGateGrindKey,
  fetchGateGrindPayloadWithKey,
  GateGrindDirectError,
  readGateGrindKey,
  writeGateGrindKey,
} from '../services/gateGrindDirect.js';
import { getEnvFilePath } from '../services/ticktick.js';
import {
  countNewTemplateSubjects,
  loadSubjectsTemplate,
  mergeSubjectTemplate,
  summarizeSubjectsTemplate,
} from '../services/subjectSeed.js';
import {
  deletePendingPreview,
  getPendingPreview,
  listPendingPreviews,
  storePendingPreview,
} from '../services/previewQueue.js';
import { parsePastedText } from '../services/textParser.js';
import { ensureTimetableInitialized, recalculateFutureOnly } from '../services/scheduler.js';
import { sortRevisionsByUrgency } from '../services/spacedRepetition.js';
import { csvCell } from '../services/csv.js';

export const syncRouter = Router();

function buildCsv(db: AppDatabase, scope: string, today: string): { filename: string; content: string; contentType: string } {
  if (scope === 'revisions') {
    const rows = sortRevisionsByUrgency(db.revisions, today);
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

syncRouter.get('/userscript/gategrind.user.js', (_req, res) => {
  const scriptPath = path.join(process.cwd(), 'extension', 'gcc-gategrind-autosync.user.js');
  if (!fs.existsSync(scriptPath)) {
    res.status(404).type('text/plain').send('Userscript not built. Run npm run build:extension.');
    return;
  }
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(scriptPath);
});

syncRouter.get('/pending-previews', (_req, res) => {
  res.json({
    previews: listPendingPreviews(),
    lastGateGrindSyncAt: getDatabase().meta.lastGateGrindSyncAt,
  });
});

syncRouter.get('/pending-previews/:id', (req, res) => {
  const entry = getPendingPreview(req.params.id);
  if (!entry) {
    res.status(404).json({ error: 'Pending preview not found or expired.' });
    return;
  }
  res.json(entry.preview);
});

syncRouter.delete('/pending-previews/:id', (req, res) => {
  const deleted = deletePendingPreview(req.params.id);
  res.json({ deleted });
});

syncRouter.post('/preview/gategrind', (req, res) => {
  const body = req.body as Record<string, unknown> | null;
  const validated = validateGateGrindPayload(body);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  const db = getDatabase();
  const rawOverrides = body?.aliasOverrides;
  const aliasOverrides =
    rawOverrides && typeof rawOverrides === 'object' && !Array.isArray(rawOverrides)
      ? (rawOverrides as Record<string, string>)
      : undefined;
  const preview = previewGateGrindSync(db, validated.payload, aliasOverrides);
  if (validated.apiMode && db.settings.autoApplyGateGrindApi === true) {
    if (isGateGrindSyncNoOp(db, validated.payload, aliasOverrides)) {
      res.json({ ...preview, autoApplied: true, unchanged: true });
      return;
    }
    const backup = createBackup('pre-gg-sync');
    mutateDatabase((mutDb) => {
      const today = getTodayLocal(mutDb.settings.timezoneOffset);
      applyGateGrindSync(mutDb, validated.payload, today, {
        aliasOverrides,
        saveAliasRules: true,
        overwritePyqSolved: false,
      });
      if (mutDb.syncAuditLog && mutDb.syncAuditLog[0]) {
        mutDb.syncAuditLog[0].snapshotBackupFilename = backup.filename;
      }
      ensureTimetableInitialized(mutDb, today, 14);
      recalculateFutureOnly(mutDb, today, 13);
    });
    res.json({ ...preview, autoApplied: true });
    return;
  }
  storePendingPreview('gategrind', validated.payload, preview);
  res.json(preview);
});

syncRouter.post('/apply/gategrind', (req, res) => {
  const body = req.body as SyncApplyRequest;
  let payload = body?.payload as GateGrindSyncPayload | undefined;
  if (!payload && body?.previewId) {
    const cached = getPendingPreview(body.previewId);
    if (cached && cached.kind === 'gategrind') {
      payload = cached.payload as GateGrindSyncPayload;
    }
  }
  if (!payload) {
    res.status(400).json({ error: 'Missing GATE Grind payload or expired previewId.' });
    return;
  }
  const validated = validateGateGrindPayload(payload);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }
  payload = validated.payload;

  const backup = createBackup('pre-gg-sync');
  const result = mutateDatabase((db) => {
    const today = getTodayLocal(db.settings.timezoneOffset);
    const applied = applyGateGrindSync(db, payload!, today, {
      aliasOverrides: body.aliasOverrides,
      saveAliasRules: body.saveAliasRules !== false,
      overwritePyqSolved: Boolean(body.overwritePyqSolved),
    });
    if (db.syncAuditLog && db.syncAuditLog[0]) {
      db.syncAuditLog[0].snapshotBackupFilename = backup.filename;
    }
    ensureTimetableInitialized(db, today, 14);
    recalculateFutureOnly(db, today, 13);
    return applied;
  });

  if (body?.previewId) deletePendingPreview(body.previewId);
  res.json(result);
});

function buildGateGrindStatus(): GateGrindDirectStatus {
  const db = getDatabase();
  return {
    configured: Boolean(readGateGrindKey()),
    envPath: getEnvFilePath(),
    lastSyncedAt: db.meta.lastGateGrindSyncAt,
  };
}

syncRouter.get('/gategrind/status', (_req, res) => {
  res.json(buildGateGrindStatus());
});

syncRouter.post('/gategrind/key', (req, res) => {
  const { key } = req.body as { key?: string };
  if (typeof key !== 'string' || key.trim().length < 8 || /[\r\n]/.test(key.trim())) {
    res.status(400).json({ error: 'Provide a valid single-line GATE Grind access key (pyq_...).' });
    return;
  }
  writeGateGrindKey(key);
  // Intentionally NEVER echo back the access key value
  res.json({ ok: true, status: buildGateGrindStatus() });
});

syncRouter.delete('/gategrind/key', (_req, res) => {
  deleteGateGrindKey();
  res.json({ ok: true, status: buildGateGrindStatus() });
});

syncRouter.post('/gategrind/pull', async (req, res) => {
  const key = readGateGrindKey();
  if (!key) {
    res.status(400).json({
      error: 'GATE Grind access key is not configured. Save your pyq_... key in Settings first.',
    });
    return;
  }
  const mode = (req.body as { mode?: string } | undefined)?.mode === 'preview' ? 'preview' : 'apply';
  try {
    const payload = await fetchGateGrindPayloadWithKey(key);
    if (mode === 'preview') {
      const preview = previewGateGrindSync(getDatabase(), payload);
      storePendingPreview('gategrind', payload, preview);
      res.json({ synced: true, autoApplied: false, preview, status: buildGateGrindStatus() });
      return;
    }

    const preview = previewGateGrindSync(getDatabase(), payload);
    if (isGateGrindSyncNoOp(getDatabase(), payload)) {
      res.json({
        synced: true,
        autoApplied: true,
        unchanged: true,
        counts: { added: 0, updated: 0, kept: preview.counts.kept },
        warnings: payload.warnings ?? [],
        preview,
        status: buildGateGrindStatus(),
      });
      return;
    }
    const backup = createBackup('pre-gg-sync');
    const applied = mutateDatabase((mutDb) => {
      const today = getTodayLocal(mutDb.settings.timezoneOffset);
      const result = applyGateGrindSync(mutDb, payload, today, {
        saveAliasRules: true,
        overwritePyqSolved: false,
      });
      if (mutDb.syncAuditLog && mutDb.syncAuditLog[0]) {
        mutDb.syncAuditLog[0].snapshotBackupFilename = backup.filename;
      }
      ensureTimetableInitialized(mutDb, today, 14);
      recalculateFutureOnly(mutDb, today, 13);
      return result;
    });
    res.json({
      synced: true,
      autoApplied: true,
      counts: applied.counts,
      warnings: payload.warnings ?? [],
      preview,
      status: buildGateGrindStatus(),
    });
  } catch (err) {
    if (err instanceof GateGrindDirectError) {
      res.status(err.status).json({ error: err.message });
      return;
    }
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to sync with GATE Grind.',
    });
  }
});

syncRouter.get('/audit', (_req, res) => {
  const db = getDatabase();
  res.json({ entries: db.syncAuditLog ?? [] });
});

syncRouter.get('/gategrind/canary', (_req, res) => {
  const db = getDatabase();
  const snap = db.gateGrindSnapshot;
  const checks = [
    { name: 'snapshot_present', ok: Boolean(snap), detail: snap ? `Captured ${snap.capturedAt.slice(0, 10)}` : 'No GATE Grind sync yet' },
    { name: 'api_v1_schema', ok: Boolean(snap && snap.apiVersion === 1), detail: snap?.apiVersion === 1 ? 'api-v1 validated' : 'Legacy or missing apiVersion' },
    { name: 'routes_scanned', ok: Boolean(snap && snap.routesScanned.length >= 6), detail: `${snap?.routesScanned.length ?? 0} routes recorded` },
    { name: 'pyq_totals', ok: Boolean(snap && (snap.overallPyqTotal ?? 0) > 0), detail: snap ? `${snap.overallPyqSolved ?? 0}/${snap.overallPyqTotal ?? 0} PYQs` : 'Missing totals' },
    { name: 'test_history', ok: Boolean(snap && Array.isArray(snap.tests)), detail: `${snap?.tests?.length ?? 0} test attempts` },
  ];
  const healthy = checks.every((c) => c.ok);
  const driftWarnings = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
  res.json({ healthy, checks, driftWarnings, lastSyncedAt: db.meta.lastGateGrindSyncAt });
});

syncRouter.patch('/gategrind/lists/:id', (req, res) => {
  const { subjectId, showOnPass } = req.body as {
    subjectId?: string | null;
    showOnPass?: ListPassRule;
  };
  if (showOnPass !== undefined && !['all', '2plus', '3plus'].includes(showOnPass)) {
    res.status(400).json({ error: 'showOnPass must be one of: all, 2plus, 3plus.' });
    return;
  }

  const outcome = mutateDatabase((db) => {
    const list = db.gateGrindSnapshot?.lists?.find((l) => l.id === req.params.id);
    if (!list) return { status: 404 as const, error: 'Saved list not found.' };

    if (subjectId === null || subjectId === '') {
      list.subjectId = undefined;
      list.subjectName = undefined;
    } else if (typeof subjectId === 'string') {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) return { status: 404 as const, error: 'Target subject not found.' };
      list.subjectId = subj.id;
      list.subjectName = subj.name;
    }

    if (showOnPass !== undefined) {
      list.showOnPass = showOnPass;
    }

    return {
      status: 200 as const,
      list,
      gateGrindSnapshot: db.gateGrindSnapshot,
    };
  });

  if (outcome.status !== 200) {
    res.status(outcome.status).json({ error: outcome.error });
    return;
  }
  res.json({ list: outcome.list, gateGrindSnapshot: outcome.gateGrindSnapshot });
});

syncRouter.post('/parse-text', (req, res) => {
  const { text, defaultSubjectName } = req.body as {
    text?: string;
    defaultSubjectName?: string;
  };
  if (typeof text !== 'string' || !text.trim()) {
    res.status(400).json({ error: 'Provide non-empty text to parse.' });
    return;
  }
  const parsed = parsePastedText(text, { defaultSubjectName });
  res.json(parsed);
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
      createBackup('pre-subject-seed');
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
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const scope = String(req.query.scope || 'all');
  const file = buildCsv(db, scope, today);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.send(file.content);
});

syncRouter.post('/export-csv', (req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const scope = String(req.body?.scope || 'all');
  const file = buildCsv(db, scope, today);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.send(file.content);
});
