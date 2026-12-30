import { createHash, randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { BlockType, StudyClockRange, StudySession, TickTickStatus } from '../types.js';
import { getDatabase, getDbEpoch, getTodayLocal, mutateDatabase } from '../store.js';
import { addDays } from '../services/spacedRepetition.js';
import { isValidIsoDate } from '../services/validation.js';
import { buildStudyClockResponse } from '../services/studyClock.js';
import {
  buildTickTickFocusResponse,
  buildTickTickStatus,
  createTickTickProject,
  fetchTickTickFocusRecords,
  fetchTickTickProjects,
  mergeTickTickSessions,
  normalizeOffset,
  readTickTickToken,
  toLocalDateString,
  writeTickTickToken,
} from '../services/ticktick.js';
import {
  clearManagedTickTickTasks,
  getLastTaskSyncError,
  scheduleTickTickTaskSync,
  syncTimetableTasksToTickTick,
} from '../services/ticktickTaskSync.js';

const VALID_CLOCK_RANGES: StudyClockRange[] = ['week', '30d', 'all'];
const VALID_BLOCK_TYPES: BlockType[] = ['lecture', 'dpp', 'pyq', 'revision', 'test'];
const WINDOW_CACHE_TTL_MS = 5 * 60_000;
const syncedWindowAt = new Map<string, number>();
let syncedWindowEpoch = -1;

function pruneSyncedWindowCache(nowMs = Date.now()): void {
  const cutoff = nowMs - WINDOW_CACHE_TTL_MS;
  for (const [key, ts] of syncedWindowAt) {
    if (ts < cutoff) syncedWindowAt.delete(key);
  }
}

export const ticktickRouter = Router();

function buildStatus(): TickTickStatus {
  return buildTickTickStatus(getDatabase(), {
    lastTaskSyncError: getLastTaskSyncError(),
  });
}

ticktickRouter.get('/status', (_req, res) => {
  res.json(buildStatus());
});

ticktickRouter.get('/projects', async (_req, res) => {
  const token = readTickTickToken();
  if (!token) {
    res.status(400).json({ error: 'TickTick Personal API token is not configured.' });
    return;
  }
  try {
    const projects = await fetchTickTickProjects(token);
    res.json({ projects });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to fetch TickTick projects.',
    });
  }
});

ticktickRouter.post('/projects', async (req, res) => {
  const token = readTickTickToken();
  if (!token) {
    res.status(400).json({ error: 'TickTick Personal API token is not configured.' });
    return;
  }
  const rawName = (req.body as { name?: unknown } | undefined)?.name;
  const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim().slice(0, 80) : 'GateTrack';
  const startEpoch = getDbEpoch();
  try {
    const project = await createTickTickProject(token, name);
    if (getDbEpoch() !== startEpoch) {
      res.status(409).json({
        error: 'Workspace changed during TickTick project creation; project was not bound to the new workspace.',
        project,
        status: buildStatus(),
      });
      return;
    }
    mutateDatabase((db) => {
      const prev = db.settings.ticktickTaskSync ?? {
        enabled: false,
        autoSync: true,
        horizonDays: 7 as const,
        includeSkipped: false,
      };
      db.settings.ticktickTaskSync = {
        ...prev,
        projectId: project.id,
        projectName: project.name,
      };
    });
    scheduleTickTickTaskSync('project_created');
    res.status(201).json({ project, status: buildStatus() });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to create TickTick project.',
    });
  }
});

ticktickRouter.post('/sync-tasks', async (_req, res) => {
  const token = readTickTickToken();
  if (!token) {
    res.status(400).json({ error: 'TickTick Personal API token is not configured.' });
    return;
  }
  try {
    const result = await syncTimetableTasksToTickTick({ manual: true });
    res.json({ result, status: buildStatus() });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to sync timetable tasks to TickTick.',
    });
  }
});

ticktickRouter.post('/sync-tasks/clear', async (_req, res) => {
  const token = readTickTickToken();
  if (!token) {
    res.status(400).json({ error: 'TickTick Personal API token is not configured.' });
    return;
  }
  try {
    const result = await clearManagedTickTickTasks();
    res.json({ result, status: buildStatus() });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to clear synced TickTick tasks.',
    });
  }
});

ticktickRouter.post('/token', (req, res) => {
  const { token } = req.body as { token?: string };
  if (typeof token !== 'string' || token.trim().length < 8 || /[\r\n]/.test(token.trim())) {
    res.status(400).json({ error: 'Provide a valid single-line TickTick Personal API token.' });
    return;
  }
  writeTickTickToken(token);
  syncedWindowAt.clear();
  // Intentionally NEVER echo back the token value
  res.json({ ok: true, status: buildStatus() });
});

ticktickRouter.get('/focus', async (req, res) => {
  const db = getDatabase();
  const date =
    typeof req.query.date === 'string' && isValidIsoDate(req.query.date)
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

  // Only call live API on explicit refresh or when this date window is empty/stale (> 5 min)
  const fromDate = addDays(date, -6);
  const tzOffset = normalizeOffset(db.settings.timezoneOffset);
  const tokenFingerprint = createHash('sha256').update(token).digest('hex').slice(0, 12);
  const windowKey = `${tokenFingerprint}:${tzOffset}:${fromDate}:${date}`;
  const lastMs = db.ticktickCache.lastSyncedAt ? Date.parse(db.ticktickCache.lastSyncedAt) : 0;
  const nowMs = Date.now();
  const startEpoch = getDbEpoch();
  if (lastMs === 0 || syncedWindowEpoch !== startEpoch) {
    syncedWindowAt.clear();
    syncedWindowEpoch = startEpoch;
  } else {
    pruneSyncedWindowCache(nowMs);
  }
  const windowMs = lastMs > 0 ? (syncedWindowAt.get(windowKey) ?? 0) : 0;
  const shouldFetch = refresh || nowMs - windowMs > WINDOW_CACHE_TTL_MS;

  if (!shouldFetch) {
    res.json(buildTickTickFocusResponse(db, date, 'cache'));
    return;
  }

  try {
    const live = await fetchTickTickFocusRecords(
      token,
      fromDate,
      date,
      db.settings.timezoneOffset,
      db.ticktickCache.taskTitles,
    );
    if (getDbEpoch() !== startEpoch) {
      res.json(
        buildTickTickFocusResponse(
          getDatabase(),
          date,
          'cache',
          'Workspace changed during TickTick sync. Showing current workspace sessions.',
        ),
      );
      return;
    }
    const payload = mutateDatabase((mut) => {
      mut.ticktickCache.taskTitles = { ...mut.ticktickCache.taskTitles, ...live.taskTitles };
      mut.ticktickCache.sessions = mergeTickTickSessions(
        mut.ticktickCache.sessions,
        live.sessions,
        mut.subjects,
        { fromDate, toDate: date },
      );
      const nowIso = new Date().toISOString();
      mut.ticktickCache.lastSyncedAt = nowIso;
      mut.meta.lastTickTickSyncAt = nowIso;
      syncedWindowEpoch = startEpoch;
      syncedWindowAt.set(windowKey, Date.now());
      return buildTickTickFocusResponse(mut, date, 'live');
    });
    res.json(payload);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unable to reach TickTick Open API.';
    res.json(
      buildTickTickFocusResponse(
        getDatabase(),
        date,
        'cache_fallback',
        `${message} Serving cached sessions.`,
      ),
    );
  }
});

ticktickRouter.post('/assign', (req, res) => {
  const { sessionId, subjectId, date } = req.body as {
    sessionId?: string;
    subjectId?: string | null;
    date?: string;
  };
  if (!sessionId) {
    res.status(400).json({ error: 'sessionId is required.' });
    return;
  }
  if (date !== undefined && date !== '' && !isValidIsoDate(date)) {
    res.status(400).json({ error: 'date must be a valid YYYY-MM-DD date.' });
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

ticktickRouter.get('/clock', (req, res) => {
  const db = getDatabase();
  const date =
    typeof req.query.date === 'string' && isValidIsoDate(req.query.date)
      ? req.query.date
      : getTodayLocal(db.settings.timezoneOffset);
  const rawRange = typeof req.query.clockRange === 'string' ? req.query.clockRange : 'week';
  const clockRange: StudyClockRange = VALID_CLOCK_RANGES.includes(rawRange as StudyClockRange)
    ? (rawRange as StudyClockRange)
    : 'week';
  res.json(buildStudyClockResponse(db, date, clockRange));
});

ticktickRouter.post('/study-sessions', (req, res) => {
  const body = (req.body ?? {}) as {
    startTime?: unknown;
    endTime?: unknown;
    blockId?: unknown;
    subjectId?: unknown;
    subjectCode?: unknown;
    kind?: unknown;
    title?: unknown;
  };
  if (typeof body.startTime !== 'string' || typeof body.endTime !== 'string') {
    res.status(400).json({ error: 'startTime and endTime ISO strings are required.' });
    return;
  }
  const startMs = Date.parse(body.startTime);
  const endMs = Date.parse(body.endTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    res.status(400).json({ error: 'endTime must be a valid timestamp after startTime.' });
    return;
  }
  const durationSeconds = Math.floor((endMs - startMs) / 1000);
  if (durationSeconds < 60) {
    res.status(400).json({ error: 'Stopwatch segments under 60 seconds are not recorded.' });
    return;
  }
  const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
  const kind: BlockType =
    typeof body.kind === 'string' && VALID_BLOCK_TYPES.includes(body.kind as BlockType)
      ? (body.kind as BlockType)
      : 'lecture';
  const blockId =
    typeof body.blockId === 'string' && body.blockId.trim() ? body.blockId.trim() : undefined;
  const subjectId =
    typeof body.subjectId === 'string' && body.subjectId.trim() ? body.subjectId.trim() : undefined;
  const subjectCode =
    typeof body.subjectCode === 'string' && body.subjectCode.trim()
      ? body.subjectCode.trim()
      : undefined;
  const title =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 160)
      : 'Study Session';
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  const saved = mutateDatabase((db) => {
    const list = db.studySessions ?? (db.studySessions = []);
    const duplicate = list.find((s) => {
      if (Math.abs(Date.parse(s.startTime) - startMs) >= 1000) return false;
      if (blockId) return s.blockId === blockId;
      return !s.blockId && s.title === title && s.subjectId === subjectId;
    });
    if (duplicate) return duplicate;
    const session: StudySession = {
      id: `sw-${randomUUID().slice(0, 12)}`,
      source: 'stopwatch',
      blockId,
      subjectId,
      subjectCode,
      kind,
      title,
      startTime: startIso,
      endTime: endIso,
      durationMinutes,
      date: toLocalDateString(startIso, db.settings.timezoneOffset),
    };
    list.push(session);
    return session;
  });

  res.status(201).json({ session: saved, exceedsSixHours: saved.durationMinutes > 360 });
});

ticktickRouter.delete('/study-sessions/:id', (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ error: 'Session id is required.' });
    return;
  }
  const removed = mutateDatabase((db) => {
    const list = db.studySessions ?? [];
    const idx = list.findIndex((s) => s.id === id);
    if (idx === -1) return false;
    list.splice(idx, 1);
    return true;
  });
  if (!removed) {
    res.status(404).json({ error: 'Study session not found.' });
    return;
  }
  res.json({ ok: true, id });
});
