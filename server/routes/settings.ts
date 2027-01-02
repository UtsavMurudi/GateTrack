import { Router } from 'express';
import {
  DATA_DIR,
  computeIntegrityDiagnostics,
  getDatabase,
  getTodayLocal,
  mutateDatabase,
  verifyBackupFile,
  verifyLatestBackup,
} from '../store.js';
import { recalculateFutureOnly } from '../services/scheduler.js';
import {
  checkForUpdates,
  dismissUpdateJobStatus,
  readEffectiveUpdateJobStatus,
  triggerSelfUpdate,
} from '../services/updateCheck.js';
import {
  applyValidatedSettingsPatch,
  validateSettingsPatch,
} from '../services/validation.js';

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
  const validated = validateSettingsPatch(req.body, getDatabase().settings);
  if (!validated.ok) {
    res.status(400).json({ error: validated.error });
    return;
  }

  const updated = mutateDatabase((db) => {
    const shouldRecalcFuture = applyValidatedSettingsPatch(db, validated.patch, getTodayLocal);
    if (shouldRecalcFuture) {
      const today = getTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 13);
    }
    return db.settings;
  });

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
