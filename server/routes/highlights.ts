import { Router } from 'express';
import type { StatsPosterScope, WrappedPeriod } from '../types.js';
import { getDatabase, getTodayLocal } from '../store.js';
import {
  buildOnThisDay,
  buildStatsPoster,
  buildWrappedSummary,
} from '../services/highlights.js';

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

highlightsRouter.get('/on-this-day', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);

  res.json(buildOnThisDay(db, today));
});
