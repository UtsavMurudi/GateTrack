import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { TickTickStatus } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import { cleanTrimmedString } from '../services/validation.js';
import { addDays } from '../services/spacedRepetition.js';
import {
  buildTickTickFocusResponse,
  fetchTickTickFocusRecords,
  getEnvFilePath,
  mergeTickTickSessions,
  normalizeOffset,
  readTickTickToken,
  writeTickTickToken,
} from '../services/ticktick.js';

export const ticktickRouter = Router();

function buildStatus(): TickTickStatus {
  const db = getDatabase();
  const token = readTickTickToken();
  return {
    configured: Boolean(token),
    envPath: getEnvFilePath(),
    lastSyncedAt: db.ticktickCache.lastSyncedAt ?? db.meta.lastTickTickSyncAt,
    cachedSessionCount: db.ticktickCache.sessions.filter((s) => s.type === 1).length,
    unassignedCount: db.ticktickCache.sessions.filter((s) => s.type === 1 && !s.subjectId).length,
    timezoneOffset: normalizeOffset(db.settings.timezoneOffset),
  };
}

ticktickRouter.get('/status', (_req, res) => {
  res.json(buildStatus());
});

ticktickRouter.post('/token', (req, res) => {
  const { token } = req.body as { token?: string };
  if (typeof token !== 'string' || token.trim().length < 8 || /[\r\n]/.test(token.trim())) {
    res.status(400).json({ error: 'Provide a valid single-line TickTick Personal API token.' });
    return;
  }
  writeTickTickToken(token);
  // Intentionally NEVER echo back the token value
  res.json({ ok: true, status: buildStatus() });
});

ticktickRouter.get('/focus', async (req, res) => {
  const db = getDatabase();
  const date =
    typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
      ? req.query.date
      : getTodayLocal(db.settings.timezoneOffset);
  const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
  const token = readTickTickToken();

  if (!token) {
    res.json(
      buildTickTickFocusResponse(
        db,
        date,
        'cache',
        'TickTick token not configured. Showing locally cached sessions.',
      ),
    );
    return;
  }

  // Only call live API on explicit refresh or when cache is empty/stale (> 5 min)
  const lastMs = db.ticktickCache.lastSyncedAt ? Date.parse(db.ticktickCache.lastSyncedAt) : 0;
  const shouldFetch = refresh || Date.now() - lastMs > 5 * 60_000;

  if (!shouldFetch) {
    res.json(buildTickTickFocusResponse(db, date, 'cache'));
    return;
  }

  try {
    const fromDate = addDays(date, -6);
    const live = await fetchTickTickFocusRecords(
      token,
      fromDate,
      date,
      db.settings.timezoneOffset,
      db.ticktickCache.taskTitles,
    );
    const payload = mutateDatabase((mut) => {
      mut.ticktickCache.taskTitles = live.taskTitles;
      mut.ticktickCache.sessions = mergeTickTickSessions(
        mut.ticktickCache.sessions,
        live.sessions,
        mut.subjects,
        mut.aliases,
      );
      const nowIso = new Date().toISOString();
      mut.ticktickCache.lastSyncedAt = nowIso;
      mut.meta.lastTickTickSyncAt = nowIso;
      return buildTickTickFocusResponse(mut, date, 'live');
    });
    res.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach TickTick Open API.';
    res.json(
      buildTickTickFocusResponse(
        db,
        date,
        'cache_fallback',
        `${message} Serving cached sessions.`,
      ),
    );
  }
});

ticktickRouter.post('/assign', (req, res) => {
  const { sessionId, subjectId, saveAliasPattern, date } = req.body as {
    sessionId?: string;
    subjectId?: string | null;
    saveAliasPattern?: string;
    date?: string;
  };
  if (!sessionId) {
    res.status(400).json({ error: 'sessionId is required.' });
    return;
  }

  const updated = mutateDatabase((db) => {
    const session = db.ticktickCache.sessions.find((s) => s.id === sessionId);
    if (!session) return null;

    if (!subjectId) {
      session.subjectId = undefined;
      session.manualAssignment = false;
      session.autoMatchedBy = undefined;
    } else {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) return { notFoundSubject: true as const };
      session.subjectId = subj.id;
      session.manualAssignment = true;
      session.autoMatchedBy = 'manual';

      const cleanAlias = cleanTrimmedString(saveAliasPattern);
      if (cleanAlias) {
        const clean = cleanAlias;
        const exists = db.aliases.some(
          (a) => a.pattern.toLowerCase() === clean.toLowerCase() && a.subjectId === subj.id,
        );
        if (!exists) {
          db.aliases.push({
            id: `alias-${randomUUID().slice(0, 8)}`,
            pattern: clean,
            matchType: 'contains',
            source: 'ticktick',
            subjectId: subj.id,
            createdAt: new Date().toISOString(),
          });
        }
      }
    }

    const focusDate = date || session.date || getTodayLocal(db.settings.timezoneOffset);
    return buildTickTickFocusResponse(db, focusDate, 'cache');
  });

  if (!updated) {
    res.status(404).json({ error: 'TickTick session not found in local cache.' });
    return;
  }
  if ('notFoundSubject' in updated) {
    res.status(404).json({ error: 'Target subject not found.' });
    return;
  }
  res.json(updated);
});
