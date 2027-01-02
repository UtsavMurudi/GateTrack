import type { BlockType, StatsPosterScope, StudyClockRange, StudySession, WrappedPeriod } from '@shared/types';
import { buildStudyClockResponse } from '@shared/services/studyClock';
import { buildOnThisDay, buildStatsPoster, buildWrappedSummary } from '@shared/services/highlights';
import { toLocalDateString } from '@shared/services/dateUtils';
import { isValidIsoDate } from '@shared/services/validation';
import { randomUUID } from '../cryptoShim';
import { getDemoDatabase, getDemoTodayLocal, mutateDemoDatabase } from '../demoStore';
import { DemoHttpError, type DemoRouteContext, matchPath, NOT_HANDLED } from './shared';

const VALID_KINDS: BlockType[] = ['lecture', 'dpp', 'pyq', 'revision', 'test'];
const MAX_SESSION_DURATION_SECONDS = 24 * 60 * 60; // 24 hours

export function handleHighlightsAndStudyRoute({ method, pathname, query, b }: DemoRouteContext): unknown {
  // --- Highlights ---
  if (method === 'GET' && pathname === '/highlights/wrapped') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const rawPeriod = query.get('period') ?? 'month';
    const period: WrappedPeriod = rawPeriod === 'quarter' || rawPeriod === 'year' ? rawPeriod : 'month';
    const key = query.get('key')?.trim() || undefined;
    return buildWrappedSummary(db, today, period, key);
  }
  if (method === 'GET' && pathname === '/highlights/poster') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const rawScope = query.get('scope') ?? 'year';
    const scope: StatsPosterScope = rawScope === 'month' || rawScope === 'all' ? rawScope : 'year';
    return buildStatsPoster(db, today, scope);
  }
  if (method === 'GET' && pathname === '/highlights/on-this-day') {
    const db = getDemoDatabase();
    return buildOnThisDay(db, getDemoTodayLocal(db.settings.timezoneOffset));
  }

  // --- Study Clock & Stopwatch Sessions ---
  if (method === 'GET' && pathname === '/study/clock') {
    const db = getDemoDatabase();
    const rawDate = query.get('date');
    const date = isValidIsoDate(rawDate) ? rawDate : getDemoTodayLocal(db.settings.timezoneOffset);
    const rawRange = query.get('clockRange') || 'week';
    const clockRange: StudyClockRange =
      rawRange === '30d' || rawRange === 'all' ? rawRange : 'week';
    const resolveActiveDay =
      query.get('resolveActiveDay') === '1' || query.get('resolveActiveDay') === 'true';
    return buildStudyClockResponse(db, date, clockRange, undefined, { resolveActiveDay });
  }
  if (method === 'POST' && pathname === '/study/sessions') {
    if (typeof b.startTime !== 'string' || typeof b.endTime !== 'string') {
      throw new DemoHttpError('startTime and endTime ISO strings are required.', 400);
    }
    const startMs = Date.parse(b.startTime);
    const endMs = Date.parse(b.endTime);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      throw new DemoHttpError('endTime must be a valid timestamp after startTime.', 400);
    }
    const durationSeconds = Math.floor((endMs - startMs) / 1000);
    if (durationSeconds < 60) {
      throw new DemoHttpError('Sessions under 60 seconds are not recorded.', 400);
    }
    if (durationSeconds > MAX_SESSION_DURATION_SECONDS) {
      throw new DemoHttpError('Sessions cannot exceed 24 hours (1440 minutes).', 400);
    }
    const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
    const kind: BlockType =
      typeof b.kind === 'string' && VALID_KINDS.includes(b.kind as BlockType)
        ? (b.kind as BlockType)
        : 'lecture';
    const blockId = typeof b.blockId === 'string' && b.blockId.trim() ? b.blockId.trim() : undefined;
    const rawSubjectId = typeof b.subjectId === 'string' && b.subjectId.trim() ? b.subjectId.trim() : undefined;
    const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 160) : 'Study Session';
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();

    return mutateDemoDatabase((db) => {
      let subjectId: string | undefined;
      let subjectCode: string | undefined;
      if (rawSubjectId) {
        const subj = db.subjects.find((s) => s.id === rawSubjectId);
        if (!subj) throw new DemoHttpError('Target subject not found.', 404);
        subjectId = subj.id;
        subjectCode = subj.code;
      }

      const list = db.studySessions ?? (db.studySessions = []);
      const duplicate = list.find((s) => {
        if (Math.abs(Date.parse(s.startTime) - startMs) >= 1000) return false;
        if (blockId) return s.blockId === blockId;
        return !s.blockId && s.title === title && s.subjectId === subjectId;
      });
      if (duplicate) {
        return { session: duplicate, exceedsSixHours: duplicate.durationMinutes > 360 };
      }
      const session: StudySession = {
        id: `ss-${randomUUID().slice(0, 8)}`,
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
      return { session, exceedsSixHours: session.durationMinutes > 360 };
    });
  }

  const params = matchPath('/study/sessions/:id', pathname);
  if (params && method === 'PATCH') {
    if (b.kind !== undefined && (typeof b.kind !== 'string' || !VALID_KINDS.includes(b.kind as BlockType))) {
      throw new DemoHttpError('kind must be lecture, dpp, pyq, revision, or test.', 400);
    }
    if (b.title !== undefined && (typeof b.title !== 'string' || !b.title.trim())) {
      throw new DemoHttpError('title must be a non-empty string.', 400);
    }
    if (b.startTime !== undefined && typeof b.startTime !== 'string') {
      throw new DemoHttpError('startTime must be an ISO timestamp string.', 400);
    }
    if (b.endTime !== undefined && typeof b.endTime !== 'string') {
      throw new DemoHttpError('endTime must be an ISO timestamp string.', 400);
    }

    return mutateDemoDatabase((db) => {
      const session = (db.studySessions ?? []).find((s) => s.id === params.id);
      if (!session) throw new DemoHttpError('Study session not found.', 404);

      if (b.subjectId !== undefined) {
        if (b.subjectId === null || b.subjectId === '') {
          delete session.subjectId;
          delete session.subjectCode;
        } else if (typeof b.subjectId === 'string') {
          const subj = db.subjects.find((s) => s.id === b.subjectId);
          if (!subj) throw new DemoHttpError('Target subject not found.', 404);
          session.subjectId = subj.id;
          session.subjectCode = subj.code;
        } else {
          throw new DemoHttpError('subjectId must be a string or null.', 400);
        }
      }

      if (b.startTime !== undefined || b.endTime !== undefined) {
        const nextStartStr = typeof b.startTime === 'string' ? b.startTime : session.startTime;
        const nextEndStr = typeof b.endTime === 'string' ? b.endTime : session.endTime;
        const startMs = Date.parse(nextStartStr);
        const endMs = Date.parse(nextEndStr);
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
          throw new DemoHttpError('endTime must be a valid timestamp after startTime.', 400);
        }
        const durationSeconds = Math.floor((endMs - startMs) / 1000);
        if (durationSeconds < 60) {
          throw new DemoHttpError('Sessions under 60 seconds are not allowed.', 400);
        }
        if (durationSeconds > MAX_SESSION_DURATION_SECONDS) {
          throw new DemoHttpError('Sessions cannot exceed 24 hours (1440 minutes).', 400);
        }
        session.startTime = new Date(startMs).toISOString();
        session.endTime = new Date(endMs).toISOString();
        session.durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
        session.date = toLocalDateString(session.startTime, db.settings.timezoneOffset);
      }

      if (typeof b.title === 'string') session.title = b.title.trim().slice(0, 160);
      if (typeof b.kind === 'string') session.kind = b.kind as BlockType;

      return { session, exceedsSixHours: session.durationMinutes > 360 };
    });
  }

  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      const before = db.studySessions?.length ?? 0;
      db.studySessions = (db.studySessions ?? []).filter((s) => s.id !== params.id);
      if (db.studySessions.length === before) throw new DemoHttpError('Study session not found.', 404);
      return { ok: true, id: params.id };
    });
  }

  return NOT_HANDLED;
}
