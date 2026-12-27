import fs from 'node:fs';
import { Router } from 'express';
import type { StatsPosterScope, WrappedPeriod } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import {
  buildOnThisDay,
  buildStatsPoster,
  buildWrappedSummary,
} from '../services/highlights.js';
import {
  indexGateResources,
  parseIncludeList,
} from '../services/gateResources.js';
import {
  ALLOWED_GEMINI_MODELS,
  buildRecallStatus,
  generateRecallDeckForChapter,
} from '../services/recallGenerator.js';
import { deleteEnvValue, writeEnvValue } from '../services/ticktick.js';

export const highlightsRouter = Router();

highlightsRouter.get('/wrapped', (req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const rawPeriod = String(req.query.period ?? 'month');
  const period: WrappedPeriod =
    rawPeriod === 'quarter' || rawPeriod === 'year' ? rawPeriod : 'month';
  const key =
    typeof req.query.key === 'string' && req.query.key.trim()
      ? req.query.key.trim()
      : undefined;

  res.json(buildWrappedSummary(db, today, period, key));
});

highlightsRouter.get('/poster', (req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const rawScope = String(req.query.scope ?? 'year');
  const scope: StatsPosterScope =
    rawScope === 'month' || rawScope === 'all' ? rawScope : 'year';

  res.json(buildStatsPoster(db, today, scope));
});

highlightsRouter.get('/on-this-day', (req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const excludeId =
    typeof req.query.excludeId === 'string' && req.query.excludeId.trim()
      ? req.query.excludeId.trim()
      : undefined;
  const rawCardIndex = req.query.cardIndex;
  const cardIndex =
    typeof rawCardIndex === 'string' && rawCardIndex.trim() !== '' && /^\d+$/.test(rawCardIndex.trim())
      ? Number(rawCardIndex.trim())
      : undefined;
  const chapterKey =
    typeof req.query.chapterKey === 'string' && req.query.chapterKey.trim()
      ? req.query.chapterKey.trim()
      : undefined;

  res.json(buildOnThisDay(db, today, excludeId, cardIndex, chapterKey));
});

highlightsRouter.get('/recall/status', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.json(buildRecallStatus(db, today));
});

highlightsRouter.post('/recall/key', (req, res) => {
  const { key } = (req.body ?? {}) as { key?: unknown };
  if (typeof key !== 'string' || key.trim().length < 8 || /[\r\n]/.test(key.trim())) {
    res.status(400).json({ error: 'Provide a valid single-line Gemini API key.' });
    return;
  }
  writeEnvValue('GEMINI_API_KEY', key);
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  // Intentionally NEVER echo back the API key value
  res.json({ ok: true, status: buildRecallStatus(db, today) });
});

highlightsRouter.delete('/recall/key', (_req, res) => {
  deleteEnvValue('GEMINI_API_KEY');
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.json({ ok: true, status: buildRecallStatus(db, today) });
});

highlightsRouter.post('/recall/config', (req, res) => {
  const body = (req.body ?? {}) as {
    model?: unknown;
    resourcesDir?: unknown;
    resourcesInclude?: unknown;
    webGroundingEnabled?: unknown;
    autoGenerateEnabled?: unknown;
    autoIndexOnStartupEnabled?: unknown;
  };

  if (body.model !== undefined) {
    if (typeof body.model !== 'string' || !body.model.trim() || /[\r\n]/.test(body.model)) {
      res.status(400).json({ error: 'Invalid model identifier.' });
      return;
    }
    const cleanModel = body.model.trim();
    if (!(ALLOWED_GEMINI_MODELS as readonly string[]).includes(cleanModel)) {
      res.status(400).json({ error: `Unsupported model "${cleanModel}".` });
      return;
    }
    writeEnvValue('GEMINI_MODEL', cleanModel);
  }

  if (body.resourcesDir !== undefined) {
    if (typeof body.resourcesDir !== 'string' || /[\r\n]/.test(body.resourcesDir)) {
      res.status(400).json({ error: 'resourcesDir must be a single-line path.' });
      return;
    }
    const cleanDir = body.resourcesDir.trim();
    if (!cleanDir) {
      deleteEnvValue('GATE_RESOURCES_DIR');
    } else {
      if (!fs.existsSync(cleanDir)) {
        res.status(400).json({ error: `Resources directory does not exist: ${cleanDir}` });
        return;
      }
      writeEnvValue('GATE_RESOURCES_DIR', cleanDir);
    }
  }

  if (body.resourcesInclude !== undefined) {
    if (Array.isArray(body.resourcesInclude)) {
      const cleaned = body.resourcesInclude
        .filter((x): x is string => typeof x === 'string')
        .map((s) => s.trim())
        .filter(Boolean);
      if (cleaned.some((s) => /[\r\n]/.test(s))) {
        res.status(400).json({ error: 'Invalid include entry.' });
        return;
      }
      writeEnvValue('GATE_RESOURCES_INCLUDE', cleaned.join(';'));
    } else if (typeof body.resourcesInclude === 'string') {
      if (/[\r\n]/.test(body.resourcesInclude)) {
        res.status(400).json({ error: 'resourcesInclude must be a single semicolon-separated line.' });
        return;
      }
      const parsed = parseIncludeList(body.resourcesInclude);
      writeEnvValue('GATE_RESOURCES_INCLUDE', parsed.join(';'));
    } else {
      res.status(400).json({ error: 'Invalid resourcesInclude value.' });
      return;
    }
  }

  if (typeof body.webGroundingEnabled === 'boolean') {
    writeEnvValue('GEMINI_WEB_GROUNDING', body.webGroundingEnabled ? 'true' : 'false');
  }
  if (typeof body.autoGenerateEnabled === 'boolean') {
    writeEnvValue('GEMINI_AUTO_GENERATE', body.autoGenerateEnabled ? 'true' : 'false');
  }
  if (typeof body.autoIndexOnStartupEnabled === 'boolean') {
    writeEnvValue('PYQ_AUTO_INDEX', body.autoIndexOnStartupEnabled ? 'true' : 'false');
  }

  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.json({ ok: true, status: buildRecallStatus(db, today) });
});

highlightsRouter.post('/recall/resources/scan', async (req, res) => {
  const body = (req.body ?? {}) as { dryRun?: unknown; reindex?: unknown; async?: unknown };
  const dryRun = Boolean(body.dryRun);
  const reindex = Boolean(body.reindex);
  const runAsync = Boolean(body.async) && !dryRun;
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);

  if (runAsync) {
    void indexGateResources({
      subjects: db.subjects,
      dryRun: false,
      reindex,
      trigger: 'manual',
    });
    res.status(202).json({
      ok: true,
      started: true,
      dryRun: false,
      status: buildRecallStatus(db, today),
    });
    return;
  }

  const result = await indexGateResources({
    subjects: db.subjects,
    dryRun,
    reindex,
    trigger: 'manual',
  });

  res.json({
    ok: result.run.status !== 'error' && result.run.status !== 'offline',
    dryRun: result.dryRun,
    run: result.run,
    candidateCount: result.candidates.length,
    skippedCount: result.skipped.length,
    estimatedStoreMB: result.run.estimatedStoreMB,
    status: buildRecallStatus(db, today),
  });
});

highlightsRouter.post('/recall/generate', async (req, res) => {
  const body = (req.body ?? {}) as { chapterKey?: unknown; mode?: unknown };
  const chapterKey = typeof body.chapterKey === 'string' ? body.chapterKey.trim() : '';
  if (!chapterKey) {
    res.status(400).json({ error: 'chapterKey is required.' });
    return;
  }
  const mode: 'auto' | 'manual' = body.mode === 'auto' ? 'auto' : 'manual';
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);

  const genResult = await generateRecallDeckForChapter(db, chapterKey, {
    mode,
    today,
    onCommit: (mutator) => {
      mutateDatabase((mutDb) => {
        mutator(mutDb);
      });
    },
  });

  if (!genResult.ok) {
    res.status(502).json({
      ok: false,
      error: genResult.error ?? 'Failed to generate recall deck.',
      autoGenUsedToday: genResult.autoGenUsedToday,
      autoGenDailyCap: genResult.autoGenDailyCap,
    });
    return;
  }

  const latestDb = getDatabase();
  res.json({
    ok: true,
    skipped: Boolean(genResult.skipped),
    reason: genResult.reason,
    warning: genResult.warning,
    deck: genResult.deck,
    status: buildRecallStatus(latestDb, today),
  });
});
