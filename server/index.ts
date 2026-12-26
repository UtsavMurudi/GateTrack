import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import type { AppBootstrapResponse } from './types.js';
import { getDatabase, getTodayLocal, loadDatabase, saveDatabase } from './store.js';
import { computeOverallMastery } from './services/mastery.js';
import { computeCountdown, computeGoalSummary, ensureTimetableInitialized } from './services/scheduler.js';
import { sortRevisionsByUrgency } from './services/spacedRepetition.js';
import {
  buildActivityHeatmap,
  buildDoneList,
  computeNextNearestWins,
} from './services/activity.js';
import { resolvePrerequisiteIds } from './services/prereqs.js';
import { readGateGrindKey } from './services/gateGrindDirect.js';
import {
  buildTickTickFocusResponse,
  getEnvFilePath,
  normalizeOffset,
  readTickTickToken,
} from './services/ticktick.js';
import { syncRouter } from './routes/sync.js';
import { curriculumRouter } from './routes/curriculum.js';
import { timetableRouter } from './routes/timetable.js';
import { revisionRouter } from './routes/revision.js';
import { ticktickRouter } from './routes/ticktick.js';
import { settingsRouter } from './routes/settings.js';
import { analysisRouter } from './routes/analysis.js';
import { highlightsRouter } from './routes/highlights.js';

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

const EXTENSION_ALLOWED_ROUTES = new Map<string, Set<string>>([
  ['/api/health', new Set(['GET'])],
  ['/api/sync/preview/gategrind', new Set(['POST'])],
]);

function isGateGrindOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'thegategrind.online' || host.endsWith('.thegategrind.online');
  } catch {
    return false;
  }
}

function normalizePath(rawPath: string): string {
  const clean = rawPath.split('?')[0];
  return clean.length > 1 && clean.endsWith('/') ? clean.slice(0, -1) : clean;
}

export function isAllowedOrigin(
  origin: string | undefined,
  reqPath = '/',
  method = 'GET',
): boolean {
  if (!origin) return true; // non-browser / same-origin curl / server-side requests
  if (LOCAL_APP_ORIGINS.has(origin)) return true;

  const pathKey = normalizePath(reqPath);
  const effectiveMethod = method.toUpperCase();

  // Only permit signed-in GATE Grind tabs (root or subdomain) to POST normalized previews.
  if (isGateGrindOrigin(origin)) {
    return pathKey === '/api/sync/preview/gategrind' && effectiveMethod === 'POST';
  }

  // Only permit browser extensions on health + preview ingest endpoints.
  if (origin.startsWith('moz-extension://') || origin.startsWith('chrome-extension://')) {
    const allowedMethods = EXTENSION_ALLOWED_ROUTES.get(pathKey);
    return Boolean(allowedMethods && allowedMethods.has(effectiveMethod));
  }

  return false;
}

export function createApp(): express.Express {
  loadDatabase();

  const app = express();

  // Chrome Private Network Access preflight: only grant to explicitly allowlisted origin+route pairs.
  app.use((req, res, next) => {
    const targetMethod =
      req.method === 'OPTIONS'
        ? String(req.headers['access-control-request-method'] || 'GET')
        : req.method;
    if (
      req.headers['access-control-request-private-network'] === 'true' &&
      isAllowedOrigin(req.headers.origin, req.path, targetMethod)
    ) {
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
  });

  app.use(
    cors((req, callback) => {
      const origin = req.headers.origin;
      const targetMethod =
        req.method === 'OPTIONS'
          ? String(req.headers['access-control-request-method'] || 'GET')
          : req.method;
      if (isAllowedOrigin(origin, req.path, targetMethod)) {
        callback(null, {
          origin: true,
          credentials: false,
          methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
          allowedHeaders: ['Content-Type', 'Authorization'],
        });
      } else {
        callback(new Error(`Origin not allowed by GCC allowlist: ${origin}`));
      }
    }),
  );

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
    const db = getDatabase();
    const today = getTodayLocal(db.settings.timezoneOffset);
    const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(db, today, 14);
    if (changed) saveDatabase(db);
    const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
    const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
    const countdown = computeCountdown(db, today);
    const goalSummary = computeGoalSummary(db, today);
    const subjById = new Map(db.subjects.map((s) => [s.id, s]));
    const revisions = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention).map((row) => {
      const subj = subjById.get(row.subjectId);
      const prereqCodes = subj
        ? resolvePrerequisiteIds(subj, db.subjects)
            .map((id) => subjById.get(id)?.code)
            .filter((c): c is string => Boolean(c))
        : [];
      return { ...row, prereqCodes };
    });
    const focus = buildTickTickFocusResponse(db, today, 'cache');
    const hasToken = Boolean(readTickTickToken());
    const hasGateGrindKey = Boolean(readGateGrindKey());
    const hasCompletedBlock = Object.values(db.timetable).some((plan) =>
      plan.blocks.some((b) => b.status === 'completed'),
    );
    const activityHeatmap = buildActivityHeatmap(db, today, 365, db.settings.timezoneOffset);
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
      gateGrindSnapshot: db.gateGrindSnapshot,
      activityHeatmap,
      doneListToday,
      nextNearestWins,
      ticktickStatus: {
        configured: hasToken,
        envPath: getEnvFilePath(),
        lastSyncedAt: db.ticktickCache.lastSyncedAt ?? db.meta.lastTickTickSyncAt,
        cachedSessionCount: db.ticktickCache.sessions.filter((s) => s.type === 1).length,
        unassignedCount: db.ticktickCache.sessions.filter((s) => s.type === 1 && !s.subjectId).length,
        timezoneOffset: normalizeOffset(db.settings.timezoneOffset),
      },
      effortSummary: {
        dailyTotalMinutes: focus.dailyTotalMinutes,
        weeklyTotalMinutes: focus.weeklyTotalMinutes,
        stopwatchMinutes: focus.stopwatchMinutes,
        unassignedMinutes: focus.unassignedMinutes,
        unassignedCount: focus.unassignedCount,
      },
      setupChecklist: {
        hasSubjects: db.subjects.length > 0,
        hasActiveSubjects: (db.settings.activeSubjectIds?.length ?? 0) > 0,
        hasPyqData: db.subjects.some((s) => s.pyqSolved > 0),
        hasTickTickToken: hasToken,
        hasGateGrindKey,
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
  app.use('/api/ticktick', ticktickRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/analysis', analysisRouter);
  app.use('/api/highlights', highlightsRouter);

  // Unknown API route handler
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Error handler (including CORS rejection)
  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err.message?.includes('Origin not allowed')) {
      res.status(403).json({ error: err.message });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request body.' });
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
