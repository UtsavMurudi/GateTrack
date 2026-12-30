import type { BlockType, StatsPosterScope, StudyClockRange, StudySession, WrappedPeriod } from '@shared/types';
import { buildStudyClockResponse } from '@shared/services/studyClock';
import { buildOnThisDay, buildStatsPoster, buildWrappedSummary } from '@shared/services/highlights';
import { normalizeOffset, toLocalDateString } from '@shared/services/dateUtils';
import { isValidIsoDate } from '@shared/services/validation';
import { randomUUID } from '../cryptoShim';
import { buildDemoTickTickFocusResponse, getDemoDatabase, getDemoTodayLocal, mutateDemoDatabase } from '../demoStore';
import { DEMO_NOTICE_LOCAL_ONLY, DemoHttpError, type DemoRouteContext, matchPath, NOT_HANDLED } from './shared';

export function handleHighlightsAndTickTickRoute({ method, pathname, query, b }: DemoRouteContext): unknown {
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

  // --- TickTick & Study Clock / Stopwatch ---
  if (method === 'GET' && pathname === '/ticktick/status') {
    const db = getDemoDatabase();
    return {
      configured: false,
      envPath: 'Browser Demo Sandbox (localStorage)',
      lastSyncedAt: db.ticktickCache.lastSyncedAt ?? db.meta.lastTickTickSyncAt,
      cachedSessionCount: db.ticktickCache.sessions.filter((s) => s.type === 1).length,
      unassignedCount: db.ticktickCache.sessions.filter((s) => s.type === 1 && !s.subjectId).length,
      timezoneOffset: normalizeOffset(db.settings.timezoneOffset),
      taskSyncEnabled: false,
      taskSyncAuto: true,
      taskSyncHorizonDays: 7,
      taskSyncIncludeSkipped: false,
      linkedTaskCount: 0,
    };
  }
  if (method === 'POST' && pathname === '/ticktick/token') {
    throw new DemoHttpError(DEMO_NOTICE_LOCAL_ONLY, 400);
  }
  if (
    (method === 'GET' || method === 'POST') &&
    (pathname === '/ticktick/projects' ||
      pathname === '/ticktick/sync-tasks' ||
      pathname === '/ticktick/sync-tasks/clear')
  ) {
    throw new DemoHttpError(DEMO_NOTICE_LOCAL_ONLY, 400);
  }
  if (method === 'GET' && pathname === '/ticktick/focus') {
    const db = getDemoDatabase();
    const rawDate = query.get('date');
    const date = isValidIsoDate(rawDate) ? rawDate : getDemoTodayLocal(db.settings.timezoneOffset);
    return buildDemoTickTickFocusResponse(
      db,
      date,
      'cache',
      'Demo Mode: Showing sample cached TickTick stopwatch sessions.',
    );
  }
  if (method === 'POST' && pathname === '/ticktick/assign') {
    const sessionId = typeof b.sessionId === 'string' ? b.sessionId : '';
    const subjectId = (b.subjectId as string | null | undefined) ?? null;
    const reqDate = typeof b.date === 'string' ? b.date : undefined;
    if (reqDate !== undefined && reqDate !== '' && !isValidIsoDate(reqDate)) {
      throw new DemoHttpError('date must be a valid YYYY-MM-DD date.', 400);
    }
    return mutateDemoDatabase((db) => {
      const sess = db.ticktickCache.sessions.find((s) => s.id === sessionId);
      if (!sess) throw new DemoHttpError('Session not found.', 404);
      if (!subjectId) {
        sess.subjectId = undefined;
        sess.manualAssignment = false;
        sess.autoMatchedBy = undefined;
      } else {
        const subj = db.subjects.find((s) => s.id === subjectId);
        if (!subj) throw new DemoHttpError('Subject not found.', 404);
        sess.subjectId = subj.id;
        sess.manualAssignment = true;
        sess.autoMatchedBy = 'manual';
      }
      const focusDate = reqDate || sess.date || getDemoTodayLocal(db.settings.timezoneOffset);
      return buildDemoTickTickFocusResponse(db, focusDate, 'cache');
    });
  }
  if (method === 'GET' && pathname === '/ticktick/clock') {
    const db = getDemoDatabase();
    const rawDate = query.get('date');
    const date = isValidIsoDate(rawDate) ? rawDate : getDemoTodayLocal(db.settings.timezoneOffset);
    const rawRange = query.get('clockRange') || 'week';
    const clockRange: StudyClockRange =
      rawRange === '30d' || rawRange === 'all' ? rawRange : 'week';
    return buildStudyClockResponse(db, date, clockRange);
  }
  if (method === 'POST' && pathname === '/ticktick/study-sessions') {
    const validKinds: BlockType[] = ['lecture', 'dpp', 'pyq', 'revision', 'test'];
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
      throw new DemoHttpError('Stopwatch segments under 60 seconds are not recorded.', 400);
    }
    const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
    const kind: BlockType =
      typeof b.kind === 'string' && validKinds.includes(b.kind as BlockType)
        ? (b.kind as BlockType)
        : 'lecture';
    const blockId = typeof b.blockId === 'string' && b.blockId.trim() ? b.blockId.trim() : undefined;
    const subjectId = typeof b.subjectId === 'string' && b.subjectId.trim() ? b.subjectId.trim() : undefined;
    const subjectCode = typeof b.subjectCode === 'string' && b.subjectCode.trim() ? b.subjectCode.trim() : undefined;
    const title = typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 160) : 'Study Session';
    const startIso = new Date(startMs).toISOString();
    const endIso = new Date(endMs).toISOString();

    return mutateDemoDatabase((db) => {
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
      return { session, exceedsSixHours: session.durationMinutes > 360 };
    });
  }

  const params = matchPath('/ticktick/study-sessions/:id', pathname);
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      const before = db.studySessions?.length ?? 0;
      db.studySessions = (db.studySessions ?? []).filter((s) => s.id !== params.id);
      if (db.studySessions.length === before) throw new DemoHttpError('Study session not found.', 404);
      return { deleted: true, id: params.id };
    });
  }

  return NOT_HANDLED;
}
