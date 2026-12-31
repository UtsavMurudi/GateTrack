import type { AppBootstrapResponse } from '@shared/types';
import { computeOverallMastery } from '@shared/services/mastery';
import { computeCountdown, computeGoalSummary, ensureTimetableInitialized } from '@shared/services/scheduler';
import { buildYearActivityHeatmap, buildDoneList, computeNextNearestWins } from '@shared/services/activity';
import { buildPyqOverview } from '@shared/services/pyqMapper';
import { sortRevisionsByUrgency } from '@shared/services/spacedRepetition';
import { normalizeOffset } from '@shared/services/dateUtils';
import { buildDemoTickTickFocusResponse, getDemoDatabase, getDemoTodayLocal, saveDemoDatabase } from './demoStore';
import { DemoHttpError, type DemoRouteContext, NOT_HANDLED } from './routes/shared';
import { handleCurriculumRoute } from './routes/curriculum';
import { handleTimetableRoute } from './routes/timetable';
import { handleRevisionRoute } from './routes/revision';
import { handleHighlightsAndTickTickRoute } from './routes/highlightsAndTicktick';
import { handleSyncAndSettingsRoute } from './routes/syncAndSettings';
import { handlePyqRoute } from './routes/pyq';
import { getDemoPyqIndex } from './samplePyqBank';

function splitPathAndQuery(rawPath: string): { pathname: string; query: URLSearchParams } {
  const withoutOrigin = rawPath.replace(/^https?:\/\/[^/]+/i, '');
  const withApiStripped = withoutOrigin.replace(/^\/api(?=\/|$)/, '') || '/';
  const [pathnameRaw, qs = ''] = withApiStripped.split('?');
  const pathname = pathnameRaw.length > 1 && pathnameRaw.endsWith('/') ? pathnameRaw.slice(0, -1) : pathnameRaw || '/';
  return { pathname, query: new URLSearchParams(qs) };
}

function buildBootstrapPayload(): AppBootstrapResponse {
  const db = getDemoDatabase();
  const today = getDemoTodayLocal(db.settings.timezoneOffset);
  const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(db, today, 14);
  if (changed) saveDemoDatabase(db);
  const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
  const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
  const countdown = computeCountdown(db, today);
  const goalSummary = computeGoalSummary(db, today);
  const revisions = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  const focus = buildDemoTickTickFocusResponse(db, today, 'cache');
  const hasCompletedBlock = Object.values(db.timetable).some((plan) =>
    plan.blocks.some((b) => b.status === 'completed'),
  );
  const activityHeatmap = buildYearActivityHeatmap(db, today, db.settings.timezoneOffset);
  const doneListToday = buildDoneList(db, today, db.settings.timezoneOffset);
  const nextNearestWins = computeNextNearestWins(db, today, 3);

  return {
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
    pyqOverview: buildPyqOverview(getDemoPyqIndex(), db, today),
    activityHeatmap,
    doneListToday,
    nextNearestWins,
    ticktickStatus: {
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
      hasTickTickToken: false,
      hasGateGrindKey: false,
      hasCompletedBlock,
      examDateSet: Boolean(db.settings.examDate),
      hasRevisions: db.revisions.length > 0,
    },
  };
}

const DOMAIN_HANDLERS: Array<(ctx: DemoRouteContext) => unknown> = [
  handlePyqRoute,
  handleHighlightsAndTickTickRoute,
  handleSyncAndSettingsRoute,
  handleRevisionRoute,
  handleTimetableRoute,
  handleCurriculumRoute,
];

export async function handleDemoRequest<T = unknown>(
  methodRaw: string,
  rawPath: string,
  body?: unknown,
): Promise<T> {
  const method = methodRaw.toUpperCase();
  const { pathname, query } = splitPathAndQuery(rawPath);
  const b = (body ?? {}) as Record<string, unknown>;

  if (method === 'GET' && pathname === '/health') {
    const db = getDemoDatabase();
    return {
      ok: true,
      service: 'gate-command-center-demo',
      host: 'browser',
      port: 0,
      today: getDemoTodayLocal(db.settings.timezoneOffset),
      isDemo: true,
      subjectsCount: db.subjects.length,
      startedAt: new Date().toISOString(),
      version: 'demo',
      distServerMtime: null,
      gitSha: 'demo',
      timestamp: new Date().toISOString(),
    } as T;
  }

  if (method === 'GET' && pathname === '/bootstrap') {
    return buildBootstrapPayload() as T;
  }

  const ctx: DemoRouteContext = { method, pathname, query, b };
  for (const handler of DOMAIN_HANDLERS) {
    const result = handler(ctx);
    if (result !== NOT_HANDLED) return result as T;
  }

  throw new DemoHttpError(`Demo endpoint not implemented: ${method} ${pathname}`, 404);
}
