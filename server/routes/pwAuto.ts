import { Router } from 'express';
import type { PwAutoScanRequest, PwPinSourceRequest } from '../types.js';
import {
  cancelAutoJob,
  getAutoJobState,
  launchSyncBrowser,
  pinCurrentSourceToSubject,
  runAutoScan,
} from '../services/pwSyncWorker.js';

export const pwAutoRouter = Router();

pwAutoRouter.get('/status', (_req, res) => {
  res.json(getAutoJobState());
});

pwAutoRouter.post('/launch', async (req, res) => {
  const target = req.body?.target === 'gategrind' ? 'gategrind' : 'pw';
  const url = typeof req.body?.url === 'string' ? req.body.url : undefined;
  const state = await launchSyncBrowser(target, url);
  res.json(state);
});

pwAutoRouter.post('/scan', (req, res) => {
  const body = req.body as PwAutoScanRequest;
  const validModes = new Set(['batch', 'current_page', 'pinned_subject', 'all_sources', 'gategrind']);
  if (!body || !validModes.has(body.mode)) {
    res.status(400).json({ error: 'Invalid scan mode.' });
    return;
  }
  if (body.mode === 'gategrind') {
    res.status(410).json({
      error:
        'Automated GATE Grind scanning is disabled. Run the GATE Grind bookmarklet or extension inside your logged-in browser tab.',
    });
    return;
  }

  const current = getAutoJobState();
  if (current.status === 'scanning') {
    res.status(409).json({ error: 'A scan is already in progress.', state: current });
    return;
  }

  const branch = typeof req.body?.branch === 'string' && req.body.branch.trim()
    ? req.body.branch.trim()
    : undefined;
  const routes = Array.isArray(req.body?.routes)
    ? req.body.routes
        .filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0)
        .map((r: string) => r.trim())
    : undefined;

  // Run async so UI can poll live telemetry logs immediately
  void runAutoScan({ ...body, branch, routes }).catch((err) => {
    console.error('[GCC] PW auto-scan rejected:', err instanceof Error ? err.message : err);
  });
  res.status(202).json({ accepted: true, state: getAutoJobState() });
});

pwAutoRouter.post('/pin', async (req, res) => {
  try {
    const body = req.body as PwPinSourceRequest;
    if (!body?.subjectId) {
      res.status(400).json({ error: 'subjectId is required.' });
      return;
    }
    const result = await pinCurrentSourceToSubject(body);
    res.json(result);
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to pin source.',
    });
  }
});

pwAutoRouter.post('/cancel', async (_req, res) => {
  const state = await cancelAutoJob();
  res.json(state);
});
