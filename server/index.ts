import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { AppBootstrapResponse } from './types.js';
import { getDatabase, getTodayLocal, loadDatabase, saveDatabase } from './store.js';
import { computeOverallMastery } from './services/mastery.js';
import { computeCountdown, computeGoalSummary, ensureTimetableInitialized } from './services/scheduler.js';
import {
  buildYearActivityHeatmap,
  buildDoneList,
  computeNextNearestWins,
} from './services/activity.js';
import { sortRevisionsByUrgency } from './services/spacedRepetition.js';
import { buildEffortSummary } from './services/dbDefaults.js';
import { syncRouter } from './routes/sync.js';
import { curriculumRouter } from './routes/curriculum.js';
import { timetableRouter } from './routes/timetable.js';
import { revisionRouter } from './routes/revision.js';
import { studyRouter } from './routes/study.js';
import { settingsRouter } from './routes/settings.js';
import { highlightsRouter } from './routes/highlights.js';
import { pyqRouter } from './routes/pyq.js';
import { loadPyqIndex } from './services/pyqIndexer.js';
import { buildPyqOverview } from './services/pyqMapper.js';

const HOST = '127.0.0.1';
const PORT = Number(process.env.PORT || 3001);
const SERVER_STARTED_AT = new Date().toISOString();

function readBuildInfo(): { version: string; distServerMtime: string | null; gitSha: string | null } {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(selfDir, '..');
  let version = '0.0.0';
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    if (typeof pkg.version === 'string' && pkg.version.trim()) {
      version = pkg.version.trim();
    }
  } catch {
    version = '0.0.0';
  }
  const entry = path.join(repoRoot, 'dist-server', 'index.js');
  let distServerMtime: string | null = null;
  try {
    distServerMtime = fs.statSync(entry).mtime.toISOString();
  } catch {
    distServerMtime = null;
  }
  let gitSha: string | null = null;
  if (path.basename(selfDir) === 'dist-server') {
    try {
      const stamped = fs.readFileSync(path.join(selfDir, '.build-sha'), 'utf8').trim();
      if (stamped) gitSha = stamped;
    } catch {
      gitSha = null;
    }
  }
  if (!gitSha) {
    try {
      gitSha = execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
        cwd: repoRoot,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 1500,
      }).trim() || null;
    } catch {
      gitSha = null;
    }
  }
  return { version, distServerMtime, gitSha };
}

const BUILD_INFO = readBuildInfo();

const LOCAL_APP_ORIGINS = new Set([
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:3001',
  'http://127.0.0.1:3001',
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
]);

export function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return true;
  const trimmed = hostHeader.trim().toLowerCase();
  if (!trimmed) return true;
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(trimmed);
}

export function isAllowedOrigin(
  origin: string | undefined,
  _reqPath = '/',
  _method = 'GET',
): boolean {
  if (!origin) return true; // non-browser / same-origin curl / server-side requests
  if (LOCAL_APP_ORIGINS.has(origin)) return true;
  return false;
}

export function createApp(): express.Express {
  loadDatabase();

  const app = express();

  // Host header check (DNS rebinding protection) + CORS / Chrome PNA allowlist
  app.use((req, res, next) => {
    if (!isAllowedHost(req.headers.host)) {
      next(new Error(`Origin not allowed by GCC host allowlist: ${req.headers.host}`));
      return;
    }
    const origin = req.headers.origin;
    const targetMethod =
      req.method === 'OPTIONS'
        ? String(req.headers['access-control-request-method'] || 'GET')
        : req.method;
    if (!isAllowedOrigin(origin, req.path, targetMethod)) {
      next(new Error(`Origin not allowed by GCC allowlist: ${origin}`));
      return;
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    const db = getDatabase();
    res.json({
      ok: true,
      service: 'gate-command-center',
      host: HOST,
      port: PORT,
      today: getTodayLocal(db.settings.timezoneOffset),
      isDemo: db.meta.isDemo,
      subjectsCount: db.subjects.length,
      startedAt: SERVER_STARTED_AT,
      version: BUILD_INFO.version,
      distServerMtime: BUILD_INFO.distServerMtime,
      gitSha: BUILD_INFO.gitSha,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/bootstrap', (_req, res) => {
    const liveDb = getDatabase();
    const today = getTodayLocal(liveDb.settings.timezoneOffset);
    const draft = structuredClone(liveDb);
    const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(draft, today, 14);
    if (changed) {
      saveDatabase(draft);
    }
    const db = changed ? draft : liveDb;
    const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
    const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
    const countdown = computeCountdown(db, today);
    const goalSummary = computeGoalSummary(db, today);
    const revisions = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
    const effortSummary = buildEffortSummary(db, today);
    const hasCompletedBlock = Object.values(db.timetable).some((plan) =>
      plan.blocks.some((b) => b.status === 'completed'),
    );
    const activityHeatmap = buildYearActivityHeatmap(db, today, db.settings.timezoneOffset);
    const doneListToday = buildDoneList(db, today, db.settings.timezoneOffset);
    const nextNearestWins = computeNextNearestWins(db, today, 3);

    const snapshot: AppBootstrapResponse = {
      today,
      meta: db.meta,
      settings: db.settings,
      subjects,
      mastery,
      countdown,
      revisions,
      todayPlan,
      futurePlans,
      goalSummary,
      pyqOverview: buildPyqOverview(loadPyqIndex(), db, today),
      activityHeatmap,
      doneListToday,
      nextNearestWins,
      effortSummary,
      setupChecklist: {
        hasSubjects: db.subjects.length > 0,
        hasActiveSubjects: (db.settings.activeSubjectIds?.length ?? 0) > 0,
        hasPyqData: db.subjects.some((s) => s.pyqSolved > 0),
        hasCompletedBlock,
        examDateSet: Boolean(db.settings.examDate),
        hasRevisions: db.revisions.length > 0,
      },
    };
    res.json(snapshot);
  });

  app.use('/api/sync', syncRouter);
  app.use('/api/curriculum', curriculumRouter);
  app.use('/api/timetable', timetableRouter);
  app.use('/api/revision', revisionRouter);
  app.use('/api/study', studyRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/highlights', highlightsRouter);
  app.use('/api/pyq', pyqRouter);

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Error handler (including CORS rejection and body-parser 4xx errors)
  app.use((err: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err.message?.includes('Origin not allowed')) {
      res.status(403).json({ error: err.message });
      return;
    }
    const httpErr = err as Error & { status?: number; statusCode?: number; type?: string };
    const status = typeof httpErr.status === 'number' ? httpErr.status : httpErr.statusCode;
    if (httpErr.type === 'entity.too.large' || status === 413) {
      res.status(413).json({ error: 'Request body exceeds the maximum allowed size.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
      return;
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      res.status(status).json({ error: err.message || 'Bad request.' });
      return;
    }
    console.error('[GCC] Unhandled request error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Serve built frontend statically in production single-origin mode
  const distDir = process.env.GCC_DIST_DIR
    ? path.resolve(process.env.GCC_DIST_DIR)
    : path.join(process.cwd(), 'dist');
  const indexHtml = path.join(distDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(indexHtml);
    });
  }

  return app;
}

const isMain =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const app = createApp();
  const server = app.listen(PORT, HOST, () => {
    console.log(`[GCC] Server listening on http://${HOST}:${PORT}`);
  });
  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `[GCC] Port ${PORT} on ${HOST} is already in use. Stop the existing server instance before starting a new one.`,
      );
      process.exit(1);
    }
    throw err;
  });
}
