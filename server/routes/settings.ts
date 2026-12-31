import { Router } from 'express';
import type { AppSettings } from '../types.js';
import {
  DATA_DIR,
  computeIntegrityDiagnostics,
  getDatabase,
  getTodayLocal,
  mutateDatabase,
  verifyBackupFile,
  verifyLatestBackup,
} from '../store.js';
import { normalizeWeights } from '../services/mastery.js';
import { isValidBranchCode } from '../services/branchSyllabus.js';
import { clampDailyChallengeMinutes, createDefaultPyqSettingsValue } from '../services/pyqShared.js';
import { recalculateFutureOnly } from '../services/scheduler.js';
import { isValidTimezoneOffset } from '../services/dateUtils.js';
import { normalizeOffset } from '../services/ticktick.js';
import { scheduleTickTickTaskSync } from '../services/ticktickTaskSync.js';
import {
  checkForUpdates,
  dismissUpdateJobStatus,
  readEffectiveUpdateJobStatus,
  triggerSelfUpdate,
} from '../services/updateCheck.js';
import { isValidIsoDate, parseFiniteFloat, parseFiniteInt } from '../services/validation.js';

export const settingsRouter = Router();

settingsRouter.get('/', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  res.json({
    today,
    settings: db.settings,
    meta: db.meta,
  });
});

settingsRouter.patch('/', (req, res) => {
  const body = req.body as Partial<AppSettings>;
  const numericPatch: Partial<AppSettings> = {};
  const intFields: Array<[keyof AppSettings, number, number]> = [
    ['weekdayCapacityMinutes', 60, 720],
    ['weekendCapacityMinutes', 60, 840],
    ['dppDefaultMinutes', 15, 180],
    ['pyqBlockMinutes', 20, 180],
    ['revisionBlockMinutes', 15, 120],
    ['dailyEffortTargetMinutes', 30, 720],
    ['weeklyEffortTargetMinutes', 60, 5040],
  ];
  for (const [key, min, max] of intFields) {
    if (body[key] !== undefined) {
      const parsed = parseFiniteInt(body[key], min, max, false);
      if (parsed === null) {
        res.status(400).json({ error: `${key} must be a finite integer between ${min} and ${max}.` });
        return;
      }
      (numericPatch as Record<string, number>)[key] = parsed;
    }
  }
  if (body.paceEwmaAlpha !== undefined) {
    const parsed = parseFiniteFloat(body.paceEwmaAlpha, 0.05, 0.95, false);
    if (parsed === null) {
      res.status(400).json({ error: 'paceEwmaAlpha must be between 0.05 and 0.95.' });
      return;
    }
    numericPatch.paceEwmaAlpha = parsed;
  }
  if (body.srDesiredRetention !== undefined) {
    const parsed = parseFiniteFloat(body.srDesiredRetention, 0.85, 0.94, false);
    if (parsed === null) {
      res.status(400).json({ error: 'srDesiredRetention must be between 0.85 and 0.94.' });
      return;
    }
    numericPatch.srDesiredRetention = Math.round(parsed * 100) / 100;
  }

  let validatedWeights: AppSettings['masteryWeights'] | undefined;
  if (body.masteryWeights !== undefined) {
    if (!body.masteryWeights || typeof body.masteryWeights !== 'object' || Array.isArray(body.masteryWeights)) {
      res.status(400).json({ error: 'masteryWeights must be an object.' });
      return;
    }
    const wLectures = parseFiniteFloat(body.masteryWeights.lectures, 0, 1000, false);
    const wDpps = parseFiniteFloat(body.masteryWeights.dpps, 0, 1000, false);
    const wPyqs = parseFiniteFloat(body.masteryWeights.pyqs, 0, 1000, false);
    if (wLectures === null || wDpps === null || wPyqs === null) {
      res.status(400).json({ error: 'masteryWeights values must be between 0 and 1000.' });
      return;
    }
    validatedWeights = normalizeWeights({ lectures: wLectures, dpps: wDpps, pyqs: wPyqs });
  }

  if (body.examDate !== undefined && !isValidIsoDate(body.examDate)) {
    res.status(400).json({ error: 'examDate must be a valid YYYY-MM-DD date.' });
    return;
  }
  if (body.timezoneOffset !== undefined && !isValidTimezoneOffset(body.timezoneOffset)) {
    res.status(400).json({
      error: 'timezoneOffset must be a valid UTC offset between -12:00 and +14:00.',
    });
    return;
  }

  if (body.ticktickTaskSync !== undefined) {
    if (
      !body.ticktickTaskSync ||
      typeof body.ticktickTaskSync !== 'object' ||
      Array.isArray(body.ticktickTaskSync)
    ) {
      res.status(400).json({ error: 'ticktickTaskSync must be an object.' });
      return;
    }
    const ts = body.ticktickTaskSync;
    if (
      ts.horizonDays !== undefined &&
      ts.horizonDays !== 1 &&
      ts.horizonDays !== 7 &&
      ts.horizonDays !== 14
    ) {
      res.status(400).json({ error: 'ticktickTaskSync.horizonDays must be 1, 7, or 14.' });
      return;
    }
  }

  let shouldSyncTickTickTasks = false;
  const updated = mutateDatabase((db) => {
    let shouldRecalcFuture = false;

    if (body.examDate !== undefined) {
      db.settings.examDate = body.examDate;
    }
    if (typeof body.timezoneOffset === 'string') {
      const prevToday = getTodayLocal(db.settings.timezoneOffset);
      const nextOffset = normalizeOffset(body.timezoneOffset);
      if (nextOffset !== db.settings.timezoneOffset) {
        db.settings.timezoneOffset = nextOffset;
        shouldSyncTickTickTasks = true;
        if (getTodayLocal(nextOffset) !== prevToday) {
          shouldRecalcFuture = true;
        }
      }
    }
    const recalcKeys = new Set<keyof AppSettings>([
      'weekdayCapacityMinutes',
      'weekendCapacityMinutes',
      'dppDefaultMinutes',
      'pyqBlockMinutes',
      'revisionBlockMinutes',
    ]);
    for (const [key, val] of Object.entries(numericPatch) as Array<[keyof AppSettings, number]>) {
      (db.settings as unknown as Record<string, unknown>)[key] = val;
      if (recalcKeys.has(key)) shouldRecalcFuture = true;
    }
    if (validatedWeights) {
      db.settings.masteryWeights = validatedWeights;
    }
    if (body.themeMode && ['auto', 'light', 'dark'].includes(body.themeMode)) {
      db.settings.themeMode = body.themeMode;
    }
    if (typeof body.autoApplyGateGrindApi === 'boolean') {
      db.settings.autoApplyGateGrindApi = body.autoApplyGateGrindApi;
    }
    const rawBranchBody = body as Record<string, unknown>;
    if (rawBranchBody.examBranch !== undefined && isValidBranchCode(rawBranchBody.examBranch)) {
      db.settings.examBranch = rawBranchBody.examBranch;
      if (db.settings.secondaryBranch === db.settings.examBranch) {
        delete db.settings.secondaryBranch;
      }
    }
    if (rawBranchBody.secondaryBranch !== undefined) {
      if (rawBranchBody.secondaryBranch === null || rawBranchBody.secondaryBranch === '') {
        delete db.settings.secondaryBranch;
      } else if (
        isValidBranchCode(rawBranchBody.secondaryBranch) &&
        rawBranchBody.secondaryBranch !== db.settings.examBranch
      ) {
        db.settings.secondaryBranch = rawBranchBody.secondaryBranch;
      }
    }
    if (body.pyqSettings && typeof body.pyqSettings === 'object' && !Array.isArray(body.pyqSettings)) {
      const prevPyq = db.settings.pyqSettings ?? createDefaultPyqSettingsValue();
      const ps = body.pyqSettings;
      db.settings.pyqSettings = {
        ...prevPyq,
        ...(typeof ps.includeSolutionsPdfs === 'boolean' ? { includeSolutionsPdfs: ps.includeSolutionsPdfs } : {}),
        ...(typeof ps.showQuarantinedGa === 'boolean' ? { showQuarantinedGa: ps.showQuarantinedGa } : {}),
        ...(typeof ps.dailyChallengeEnabled === 'boolean' ? { dailyChallengeEnabled: ps.dailyChallengeEnabled } : {}),
        ...(typeof ps.dailyChallengeAutoPin === 'boolean' ? { dailyChallengeAutoPin: ps.dailyChallengeAutoPin } : {}),
        ...(ps.dailyChallengeMinutes !== undefined
          ? { dailyChallengeMinutes: clampDailyChallengeMinutes(ps.dailyChallengeMinutes) }
          : {}),
        ...(typeof ps.dailyChallengeUntimed === 'boolean' ? { dailyChallengeUntimed: ps.dailyChallengeUntimed } : {}),
        ...(typeof ps.includePartialPapers === 'boolean' ? { includePartialPapers: ps.includePartialPapers } : {}),
        ...(Array.isArray(ps.customPresets) ? { customPresets: ps.customPresets } : {}),
      };
    }
    if (body.ticktickTaskSync) {
      const prev = db.settings.ticktickTaskSync ?? {
        enabled: false,
        autoSync: true,
        horizonDays: 7 as const,
        includeSkipped: false,
      };
      const ts = body.ticktickTaskSync as Omit<typeof prev, 'projectId' | 'projectName'> & {
        projectId?: string | null;
        projectName?: string | null;
      };
      const next = {
        ...prev,
        ...(typeof ts.enabled === 'boolean' ? { enabled: ts.enabled } : {}),
        ...(typeof ts.autoSync === 'boolean' ? { autoSync: ts.autoSync } : {}),
        ...(ts.horizonDays === 1 || ts.horizonDays === 7 || ts.horizonDays === 14
          ? { horizonDays: ts.horizonDays }
          : {}),
        ...(typeof ts.includeSkipped === 'boolean'
          ? { includeSkipped: ts.includeSkipped }
          : {}),
        ...(ts.projectId !== undefined
          ? { projectId: typeof ts.projectId === 'string' && ts.projectId.trim() ? ts.projectId.trim() : undefined }
          : {}),
        ...(ts.projectName !== undefined
          ? { projectName: typeof ts.projectName === 'string' && ts.projectName.trim() ? ts.projectName.trim() : undefined }
          : {}),
      };
      const changedSyncTrigger =
        next.enabled !== prev.enabled ||
        next.horizonDays !== prev.horizonDays ||
        next.projectId !== prev.projectId ||
        next.includeSkipped !== prev.includeSkipped;
      db.settings.ticktickTaskSync = next;
      if (next.enabled && changedSyncTrigger) {
        shouldSyncTickTickTasks = true;
      }
    }

    if (shouldRecalcFuture) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
      shouldSyncTickTickTasks = true;
    }

    return db.settings;
  });

  if (shouldSyncTickTickTasks) {
    scheduleTickTickTaskSync('settings');
  }
  res.json({ settings: updated });
});

settingsRouter.get('/diagnostics', (_req, res) => {
  const report = computeIntegrityDiagnostics(getDatabase());
  res.json(report);
});

settingsRouter.get('/update-check', async (req, res) => {
  const force = req.query.force === '1' || req.query.force === 'true';
  const status = await checkForUpdates({ force });
  res.json(status);
});

settingsRouter.get('/update/status', (_req, res) => {
  res.json(readEffectiveUpdateJobStatus(DATA_DIR));
});

settingsRouter.post('/update/dismiss', (_req, res) => {
  const result = dismissUpdateJobStatus(DATA_DIR);
  res.status(result.httpStatus).json(result.ok ? result.status : { error: result.error, status: result.status });
});

settingsRouter.post('/update/apply', async (_req, res, next) => {
  try {
    const port = Number(process.env.PORT || 3001);
    const result = await triggerSelfUpdate({
      dataDir: DATA_DIR,
      port,
    });
    res.status(result.httpStatus).json(result.body);
    if (result.shouldExitServer) {
      // Allow HTTP 202 response to flush, then exit cleanly (code 0 stops the
      // run-server-hidden.ps1 supervisor so it won't restart the old version).
      setTimeout(() => {
        process.exit(0);
      }, 300);
    }
  } catch (err) {
    next(err);
  }
});

settingsRouter.patch('/onboarding', (req, res) => {
  const body = (req.body ?? {}) as {
    setupDismissed?: boolean;
    completed?: boolean;
    reset?: boolean;
  };
  if (
    body.setupDismissed !== undefined &&
    typeof body.setupDismissed !== 'boolean'
  ) {
    res.status(400).json({ error: 'setupDismissed must be a boolean.' });
    return;
  }
  if (body.completed !== undefined && typeof body.completed !== 'boolean') {
    res.status(400).json({ error: 'completed must be a boolean.' });
    return;
  }
  if (body.reset !== undefined && typeof body.reset !== 'boolean') {
    res.status(400).json({ error: 'reset must be a boolean.' });
    return;
  }

  const meta = mutateDatabase((db) => {
    if (body.reset === true) {
      db.meta.setupDismissed = false;
      db.meta.onboardingCompletedAt = undefined;
      return db.meta;
    }
    if (body.completed === true) {
      db.meta.setupDismissed = true;
      db.meta.onboardingCompletedAt = new Date().toISOString();
      db.meta.onboardingVersion = 1;
      return db.meta;
    }
    if (typeof body.setupDismissed === 'boolean') {
      db.meta.setupDismissed = body.setupDismissed;
    }
    return db.meta;
  });
  res.json({ meta });
});

settingsRouter.post('/backups/verify', (req, res) => {
  const { filename } = (req.body ?? {}) as { filename?: unknown };
  if (filename !== undefined && typeof filename !== 'string') {
    res.status(400).json({ error: 'filename must be a string.' });
    return;
  }
  const result = filename ? verifyBackupFile(filename) : verifyLatestBackup();
  if (!result) {
    res.status(404).json({ error: 'No backups found to verify.' });
    return;
  }
  res.json({ result });
});
