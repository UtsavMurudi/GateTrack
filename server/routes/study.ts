import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { BlockType, StudyClockRange, StudySession } from '../types.js';
import { getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import { toLocalDateString } from '../services/dateUtils.js';
import { isValidIsoDate } from '../services/validation.js';
import { buildStudyClockResponse } from '../services/studyClock.js';

const VALID_CLOCK_RANGES: StudyClockRange[] = ['week', '30d', 'all'];
const VALID_BLOCK_TYPES: BlockType[] = ['lecture', 'dpp', 'pyq', 'revision', 'test'];
const MAX_SESSION_DURATION_SECONDS = 24 * 60 * 60; // 24 hours

export const studyRouter = Router();

studyRouter.get('/clock', (req, res) => {
  const db = getDatabase();
  const date =
    typeof req.query.date === 'string' && isValidIsoDate(req.query.date)
      ? req.query.date
      : getTodayLocal(db.settings.timezoneOffset);
  const rawRange = typeof req.query.clockRange === 'string' ? req.query.clockRange : 'week';
  const clockRange: StudyClockRange = VALID_CLOCK_RANGES.includes(rawRange as StudyClockRange)
    ? (rawRange as StudyClockRange)
    : 'week';
  const resolveActiveDay = req.query.resolveActiveDay === '1' || req.query.resolveActiveDay === 'true';
  res.json(buildStudyClockResponse(db, date, clockRange, undefined, { resolveActiveDay }));
});

studyRouter.post('/sessions', (req, res) => {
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
    res.status(400).json({ error: 'Sessions under 60 seconds are not recorded.' });
    return;
  }
  if (durationSeconds > MAX_SESSION_DURATION_SECONDS) {
    res.status(400).json({ error: 'Sessions cannot exceed 24 hours (1440 minutes).' });
    return;
  }
  const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
  const kind: BlockType =
    typeof body.kind === 'string' && VALID_BLOCK_TYPES.includes(body.kind as BlockType)
      ? (body.kind as BlockType)
      : 'lecture';
  const blockId =
    typeof body.blockId === 'string' && body.blockId.trim() ? body.blockId.trim() : undefined;
  const rawSubjectId =
    typeof body.subjectId === 'string' && body.subjectId.trim() ? body.subjectId.trim() : undefined;
  const title =
    typeof body.title === 'string' && body.title.trim()
      ? body.title.trim().slice(0, 160)
      : 'Study Session';
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  const result = mutateDatabase((db) => {
    let subjectId: string | undefined;
    let subjectCode: string | undefined;
    if (rawSubjectId) {
      const subj = db.subjects.find((s) => s.id === rawSubjectId);
      if (!subj) return { notFoundSubject: true as const };
      subjectId = subj.id;
      subjectCode = subj.code;
    }

    const list = db.studySessions ?? (db.studySessions = []);
    const duplicate = list.find((s) => {
      if (Math.abs(Date.parse(s.startTime) - startMs) >= 1000) return false;
      if (blockId) return s.blockId === blockId;
      return !s.blockId && s.title === title && s.subjectId === subjectId;
    });
    if (duplicate) return { session: duplicate };

    const session: StudySession = {
      id: `sw-${randomUUID().slice(0, 12)}`,
      source: 'stopwatch',
      ...(blockId ? { blockId } : {}),
      ...(subjectId ? { subjectId } : {}),
      ...(subjectCode ? { subjectCode } : {}),
      kind,
      title,
      startTime: startIso,
      endTime: endIso,
      durationMinutes,
      date: toLocalDateString(startIso, db.settings.timezoneOffset),
    };
    list.push(session);
    return { session };
  });

  if ('notFoundSubject' in result) {
    res.status(404).json({ error: 'Target subject not found.' });
    return;
  }

  res.status(201).json({
    session: result.session,
    exceedsSixHours: result.session.durationMinutes > 360,
  });
});

studyRouter.patch('/sessions/:id', (req, res) => {
  const id = req.params.id?.trim();
  if (!id) {
    res.status(400).json({ error: 'Session id is required.' });
    return;
  }
  const body = (req.body ?? {}) as {
    title?: unknown;
    subjectId?: unknown;
    kind?: unknown;
    startTime?: unknown;
    endTime?: unknown;
  };

  if (body.kind !== undefined && (typeof body.kind !== 'string' || !VALID_BLOCK_TYPES.includes(body.kind as BlockType))) {
    res.status(400).json({ error: 'kind must be lecture, dpp, pyq, revision, or test.' });
    return;
  }
  if (body.title !== undefined && (typeof body.title !== 'string' || !body.title.trim())) {
    res.status(400).json({ error: 'title must be a non-empty string.' });
    return;
  }
  if (body.startTime !== undefined && typeof body.startTime !== 'string') {
    res.status(400).json({ error: 'startTime must be an ISO timestamp string.' });
    return;
  }
  if (body.endTime !== undefined && typeof body.endTime !== 'string') {
    res.status(400).json({ error: 'endTime must be an ISO timestamp string.' });
    return;
  }

  const result = mutateDatabase((db) => {
    const session = (db.studySessions ?? []).find((s) => s.id === id);
    if (!session) return { notFound: true as const };

    if (body.subjectId !== undefined) {
      if (body.subjectId === null || body.subjectId === '') {
        delete session.subjectId;
        delete session.subjectCode;
      } else if (typeof body.subjectId === 'string') {
        const subj = db.subjects.find((s) => s.id === body.subjectId);
        if (!subj) return { notFoundSubject: true as const };
        session.subjectId = subj.id;
        session.subjectCode = subj.code;
      } else {
        return { badSubject: true as const };
      }
    }

    if (body.startTime !== undefined || body.endTime !== undefined) {
      const nextStartStr = typeof body.startTime === 'string' ? body.startTime : session.startTime;
      const nextEndStr = typeof body.endTime === 'string' ? body.endTime : session.endTime;
      const startMs = Date.parse(nextStartStr);
      const endMs = Date.parse(nextEndStr);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        return { badRange: 'endTime must be a valid timestamp after startTime.' as const };
      }
      const durationSeconds = Math.floor((endMs - startMs) / 1000);
      if (durationSeconds < 60) {
        return { badRange: 'Sessions under 60 seconds are not allowed.' as const };
      }
      if (durationSeconds > MAX_SESSION_DURATION_SECONDS) {
        return { badRange: 'Sessions cannot exceed 24 hours (1440 minutes).' as const };
      }
      session.startTime = new Date(startMs).toISOString();
      session.endTime = new Date(endMs).toISOString();
      session.durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
      session.date = toLocalDateString(session.startTime, db.settings.timezoneOffset);
    }

    if (typeof body.title === 'string') {
      session.title = body.title.trim().slice(0, 160);
    }
    if (typeof body.kind === 'string') {
      session.kind = body.kind as BlockType;
    }

    return { session };
  });

  if ('notFound' in result) {
    res.status(404).json({ error: 'Study session not found.' });
    return;
  }
  if ('notFoundSubject' in result) {
    res.status(404).json({ error: 'Target subject not found.' });
    return;
  }
  if ('badSubject' in result) {
    res.status(400).json({ error: 'subjectId must be a string or null.' });
    return;
  }
  if ('badRange' in result) {
    res.status(400).json({ error: result.badRange });
    return;
  }

  res.json({
    session: result.session,
    exceedsSixHours: result.session.durationMinutes > 360,
  });
});

studyRouter.delete('/sessions/:id', (req, res) => {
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
