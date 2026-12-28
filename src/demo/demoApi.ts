import type {
  AppBootstrapResponse,
  AppSettings,
  BlockStatus,
  CloseDayRequest,
  ConfidenceLevel,
  GateGrindSyncPayload,
  ListPassRule,
  PendingPreviewSummary,
  StatsPosterScope,
  StudyClockRange,
  StudySession,
  SyncApplyRequest,
  SyncPreviewResult,
  TimetableGoalMode,
  WrappedPeriod,
} from '@shared/types';
import { computeOverallMastery, normalizeWeights } from '@shared/services/mastery';
import {
  addManualBlockToDate,
  closeDay,
  computeBlockEffectiveAdjustedMinutes,
  computeCountdown,
  computeGoalSummary,
  deferBlockToDate,
  ensureTimetableInitialized,
  getEffectiveGoal,
  mirrorBlockToEntity,
  rebuildTodayPlan,
  recalculateFutureOnly,
  recomputeDayTotals,
  removeBlockFromDate,
  reopenDay,
  syncBlocksForEntity,
} from '@shared/services/scheduler';
import {
  buildActivityHeatmap,
  buildDoneList,
  computeNextNearestWins,
} from '@shared/services/activity';
import {
  applyFsrsRevisionReview,
  blockMatchesRevisionRow,
  buildInterleavedDrill,
  createRevisionRow,
  intervalForStage,
  sortRevisionsByUrgency,
} from '@shared/services/spacedRepetition';
import { clampDesiredRetention } from '@shared/services/fsrs';
import { buildStudyClockResponse } from '@shared/services/studyClock';
import { buildOnThisDay, buildStatsPoster, buildWrappedSummary } from '@shared/services/highlights';
import { applyGateGrindSync, previewGateGrindSync } from '@shared/services/syncDiff';
import { parsePastedText } from '@shared/services/textParser';
import { csvCell, sanitizeSpreadsheetCell } from '@shared/services/csv';
import { addDays, normalizeOffset, toLocalDateString } from '@shared/services/dateUtils';
import { deriveSubjectCode } from '@shared/services/subjectMatch';
import { randomUUID } from './cryptoShim';
import {
  buildDemoTickTickFocusResponse,
  getDemoDatabase,
  getDemoTemplateSubjects,
  getDemoTodayLocal,
  mutateDemoDatabase,
  resetDemoDatabase,
  saveDemoDatabase,
  wipeDemoDatabase,
} from './demoStore';
import { buildSampleGateGrindPayload } from './sampleSyncPayload';

const DEMO_NOTICE_LOCAL_ONLY =
  'Demo Mode: This feature connects to local files/tokens on your computer. Clone GateTrack locally to use live integrations.';

interface StoredDemoPreview {
  preview: SyncPreviewResult;
  payload: GateGrindSyncPayload;
}

const pendingDemoPreviews = new Map<string, StoredDemoPreview>();

class DemoHttpError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'DemoHttpError';
    this.status = status;
  }
}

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
  const activityHeatmap = buildActivityHeatmap(db, today, 365, db.settings.timezoneOffset);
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

function summarizeTemplates() {
  return getDemoTemplateSubjects().map((s) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    accent: s.accent,
    chapterCount: s.chapters.length,
    lectureCount: s.chapters.reduce((sum, ch) => sum + ch.lectures.length, 0),
    dppCount: s.dpps.length,
    plannedTestCount: s.plannedTests?.length ?? 0,
  }));
}

function buildCurriculumSummary() {
  const db = getDemoDatabase();
  const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
  const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
  return { subjects, mastery };
}

function buildRevisionCsv(): string {
  const db = getDemoDatabase();
  const today = getDemoTodayLocal(db.settings.timezoneOffset);
  const rows = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  const header = [
    'Subject',
    'Chapter',
    'Stage',
    'Interval (Days)',
    'Last Revised',
    'Next Due',
    'Days Overdue',
    'Confidence',
    'Total Revisions',
    'Action Method',
  ];
  const lines = [header.map((c) => csvCell(c)).join(',')];
  for (const r of rows) {
    lines.push(
      [
        sanitizeSpreadsheetCell(r.subjectName),
        sanitizeSpreadsheetCell(r.chapterTitle),
        r.stageLabel,
        r.intervalDays,
        r.lastRevisedDate,
        r.nextDueDate,
        r.daysOverdue,
        r.confidence,
        r.totalRevisions,
        sanitizeSpreadsheetCell(r.actionMethod),
      ]
        .map((c) => csvCell(c))
        .join(','),
    );
  }
  return lines.join('\n');
}

function buildSubjectsCsv(): string {
  const db = getDemoDatabase();
  const subjects = [...db.subjects].sort((a, b) => a.order - b.order);
  const mastery = computeOverallMastery(subjects, db.settings.masteryWeights);
  const lines = [
    ['Code', 'Subject', 'Lectures Done', 'Lectures Total', 'DPPs Done', 'DPPs Total', 'PYQ Solved', 'PYQ Target', 'Mastery %']
      .map((c) => csvCell(c))
      .join(','),
  ];
  for (const s of subjects) {
    const m = mastery.subjects.find((x) => x.subjectId === s.id);
    const lecTotal = s.chapters.reduce((a, c) => a + c.lectures.length, 0);
    const lecDone = s.chapters.reduce((a, c) => a + c.lectures.filter((l) => l.completed).length, 0);
    const dppDone = s.dpps.filter((d) => d.completed).length;
    lines.push(
      [
        s.code,
        sanitizeSpreadsheetCell(s.name),
        lecDone,
        lecTotal,
        dppDone,
        s.dpps.length,
        s.pyqSolved,
        s.pyqTarget,
        m?.masteryPct ?? 0,
      ]
        .map((c) => csvCell(c))
        .join(','),
    );
  }
  return lines.join('\n');
}

function matchPath(pattern: string, pathname: string): Record<string, string> | null {
  const pParts = pattern.split('/');
  const aParts = pathname.split('/');
  if (pParts.length !== aParts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pParts.length; i += 1) {
    if (pParts[i].startsWith(':')) {
      params[pParts[i].slice(1)] = decodeURIComponent(aParts[i]);
    } else if (pParts[i] !== aParts[i]) {
      return null;
    }
  }
  return params;
}

export async function handleDemoRequest<T = unknown>(
  methodRaw: string,
  rawPath: string,
  body?: unknown,
): Promise<T> {
  const method = methodRaw.toUpperCase();
  const { pathname, query } = splitPathAndQuery(rawPath);
  const b = (body ?? {}) as Record<string, unknown>;

  // --- Health & Bootstrap ---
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

  // --- Highlights ---
  if (method === 'GET' && pathname === '/highlights/wrapped') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const rawPeriod = query.get('period') ?? 'month';
    const period: WrappedPeriod = rawPeriod === 'quarter' || rawPeriod === 'year' ? rawPeriod : 'month';
    const key = query.get('key')?.trim() || undefined;
    return buildWrappedSummary(db, today, period, key) as T;
  }
  if (method === 'GET' && pathname === '/highlights/poster') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const rawScope = query.get('scope') ?? 'year';
    const scope: StatsPosterScope = rawScope === 'month' || rawScope === 'all' ? rawScope : 'year';
    return buildStatsPoster(db, today, scope) as T;
  }
  if (method === 'GET' && pathname === '/highlights/on-this-day') {
    const db = getDemoDatabase();
    return buildOnThisDay(db, getDemoTodayLocal(db.settings.timezoneOffset)) as T;
  }

  // --- Settings & Local-only Updater/Diagnostics ---
  if (method === 'GET' && pathname === '/settings') {
    const db = getDemoDatabase();
    return { today: getDemoTodayLocal(db.settings.timezoneOffset), settings: db.settings, meta: db.meta } as T;
  }
  if (method === 'PATCH' && pathname === '/settings') {
    const patch = b as Partial<AppSettings>;
    return mutateDemoDatabase((db) => {
      if (patch.masteryWeights) {
        db.settings.masteryWeights = normalizeWeights(patch.masteryWeights);
      }
      const next: AppSettings = { ...db.settings, ...patch, masteryWeights: db.settings.masteryWeights };
      if (patch.srDesiredRetention !== undefined) {
        next.srDesiredRetention = clampDesiredRetention(patch.srDesiredRetention);
      }
      db.settings = next;
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      recalculateFutureOnly(db, today, 14);
      return { today, settings: db.settings, meta: db.meta };
    }) as T;
  }
  if (method === 'PATCH' && pathname === '/settings/onboarding') {
    return mutateDemoDatabase((db) => {
      if (typeof b.setupDismissed === 'boolean') db.meta.setupDismissed = b.setupDismissed;
      if (b.completed) {
        db.meta.setupDismissed = true;
        db.meta.onboardingCompletedAt = new Date().toISOString();
      }
      return { settings: db.settings, meta: db.meta };
    }) as T;
  }
  if (method === 'GET' && pathname === '/settings/diagnostics') {
    const db = getDemoDatabase();
    return {
      generatedAt: new Date().toISOString(),
      schemaVersion: db.meta.schemaVersion,
      nodeVersion: 'browser-demo',
      uptimeSeconds: 0,
      dbSizeBytes: JSON.stringify(db).length,
      backupCount: 0,
      retentionPolicy: 'Browser localStorage sandbox (no server backups)',
      latestBackup: null,
      counts: {
        subjects: db.subjects.length,
        chapters: db.subjects.reduce((a, s) => a + s.chapters.length, 0),
        lectures: db.subjects.reduce((a, s) => a + s.chapters.reduce((c, ch) => c + ch.lectures.length, 0), 0),
        dpps: db.subjects.reduce((a, s) => a + s.dpps.length, 0),
        pyqLogs: db.subjects.reduce((a, s) => a + s.pyqLogs.length, 0),
        revisions: db.revisions.length,
        plannedTests: db.subjects.reduce((a, s) => a + (s.plannedTests?.length ?? 0), 0),
        dayPlans: Object.keys(db.timetable).length,
        ticktickSessions: db.ticktickCache.sessions.filter((s) => s.type === 1).length,
        gateGrindTests: db.gateGrindSnapshot?.tests?.length ?? 0,
      },
      orphans: { revisions: 0, timetableBlocks: 0, ticktickSessions: 0 },
      syncFreshness: {
        lastGateGrindSyncAt: db.meta.lastGateGrindSyncAt,
        lastTickTickSyncAt: db.ticktickCache.lastSyncedAt ?? db.meta.lastTickTickSyncAt,
      },
      logTails: { autostart: [], server: [], serverErr: [] },
    } as T;
  }
  if (pathname.startsWith('/settings/update')) {
    if (pathname === '/settings/update-check') {
      return {
        currentVersion: 'demo',
        latestVersion: null,
        updateAvailable: false,
        checkedAt: new Date().toISOString(),
        releaseUrl: 'https://github.com/UtsavMurudi/GateTrack/releases',
        installMode: 'demo',
      } as T;
    }
    if (pathname === '/settings/update/status') {
      return { state: 'idle', message: 'Updates are disabled in the browser demo.' } as T;
    }
    return { ok: true, state: 'idle', message: DEMO_NOTICE_LOCAL_ONLY } as T;
  }
  if (method === 'POST' && pathname === '/settings/backups/verify') {
    throw new DemoHttpError('Server backups are unavailable in the browser demo. Use Export JSON to save a copy.', 400);
  }

  // --- Sync, Demo & Export ---
  if (method === 'POST' && pathname === '/sync/demo/load') {
    const db = resetDemoDatabase();
    return { loaded: true, isDemo: db.meta.isDemo, subjectCount: db.subjects.length } as T;
  }
  if (method === 'POST' && pathname === '/sync/demo/wipe') {
    const db = wipeDemoDatabase();
    return { wiped: true, isDemo: db.meta.isDemo, subjectCount: db.subjects.length } as T;
  }
  if (method === 'GET' && pathname === '/sync/subjects-template') {
    return { schemaVersion: 1, subjects: summarizeTemplates() } as T;
  }
  if (method === 'POST' && pathname === '/sync/seed-subjects') {
    return mutateDemoDatabase((db) => {
      const onlyIds = Array.isArray(b.subjectIds) ? (b.subjectIds as string[]) : undefined;
      const allow = onlyIds && onlyIds.length > 0 ? new Set(onlyIds) : null;
      const existing = new Set(db.subjects.map((s) => s.id));
      let addedSubjects = 0;
      let skippedSubjects = 0;
      for (const s of getDemoTemplateSubjects()) {
        if (allow && !allow.has(s.id)) continue;
        if (existing.has(s.id)) {
          skippedSubjects += 1;
          continue;
        }
        s.order = db.subjects.length + 1;
        db.subjects.push(s);
        existing.add(s.id);
        addedSubjects += 1;
      }
      return { addedSubjects, skippedSubjects, totalSubjects: db.subjects.length };
    }) as T;
  }
  if (method === 'GET' && pathname === '/sync/gategrind/status') {
    const db = getDemoDatabase();
    return {
      configured: false,
      envPath: 'Browser Demo Sandbox (localStorage)',
      lastSyncedAt: db.meta.lastGateGrindSyncAt,
    } as T;
  }
  if (method === 'POST' && pathname === '/sync/gategrind/key') {
    throw new DemoHttpError('API keys are only stored in local installations. Use "Run Sample Sync" to try the diff preview.', 400);
  }
  if (method === 'DELETE' && pathname === '/sync/gategrind/key') {
    return { ok: true } as T;
  }
  if (method === 'POST' && pathname === '/sync/gategrind/pull') {
    // In demo mode, run a safe simulated Sample Sync through the real diff engine!
    const result = mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const payload = buildSampleGateGrindPayload(db, today);
      const preview = previewGateGrindSync(db, payload);
      const applied = applyGateGrindSync(db, payload, today, { overwritePyqSolved: false });
      const nowIso = new Date().toISOString();
      db.meta.lastGateGrindSyncAt = nowIso;
      db.syncAuditLog = [
        {
          id: `audit-${randomUUID().slice(0, 8)}`,
          at: nowIso,
          source: 'gategrind',
          apiMode: true,
          autoApplied: false,
          added: applied.counts.added,
          updated: applied.counts.updated,
          kept: applied.counts.kept,
          warnings: ['Simulated Sample Sync (Demo Mode)'],
        },
        ...(db.syncAuditLog ?? []).slice(0, 19),
      ];
      return {
        applied: true,
        counts: applied.counts,
        warnings: preview.warnings ?? [],
        status: {
          configured: false,
          envPath: 'Browser Demo Sandbox (localStorage)',
          lastSyncedAt: nowIso,
        },
      };
    });
    return result as T;
  }
  if (method === 'GET' && pathname === '/sync/pending-previews') {
    const list: PendingPreviewSummary[] = [...pendingDemoPreviews.values()].map(({ preview, payload }) => ({
      previewId: preview.previewId,
      kind: 'gategrind',
      createdAt: preview.createdAt,
      counts: preview.counts,
      subjectNames: payload.subjects.map((s) => s.name),
    }));
    return { previews: list } as T;
  }
  let params = matchPath('/sync/pending-previews/:id', pathname);
  if (params && method === 'GET') {
    const hit = pendingDemoPreviews.get(params.id);
    if (!hit) throw new DemoHttpError('Preview not found.', 404);
    return hit.preview as T;
  }
  if (params && method === 'DELETE') {
    pendingDemoPreviews.delete(params.id);
    return { deleted: true } as T;
  }
  if (method === 'POST' && pathname === '/sync/preview/gategrind') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const payload =
      (b.payload as GateGrindSyncPayload | undefined) ??
      (Array.isArray(b.subjects) ? (b as unknown as GateGrindSyncPayload) : buildSampleGateGrindPayload(db, today));
    const preview = previewGateGrindSync(db, payload);
    pendingDemoPreviews.set(preview.previewId, { preview, payload });
    return preview as T;
  }
  if (method === 'POST' && pathname === '/sync/apply/gategrind') {
    const req = b as SyncApplyRequest;
    const stored = req.previewId ? pendingDemoPreviews.get(req.previewId) : undefined;
    const payload = req.payload ?? stored?.payload;
    if (!payload) throw new DemoHttpError('Provide a previewId or payload to apply.', 400);
    const res = mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const applied = applyGateGrindSync(db, payload, today, { overwritePyqSolved: Boolean(req.overwritePyqSolved) });
      const nowIso = new Date().toISOString();
      db.meta.lastGateGrindSyncAt = nowIso;
      db.syncAuditLog = [
        {
          id: `audit-${randomUUID().slice(0, 8)}`,
          at: nowIso,
          source: 'gategrind',
          added: applied.counts.added,
          updated: applied.counts.updated,
          kept: applied.counts.kept,
          warnings: ['Applied in browser demo sandbox'],
        },
        ...(db.syncAuditLog ?? []).slice(0, 19),
      ];
      return applied;
    });
    if (req.previewId) pendingDemoPreviews.delete(req.previewId);
    return res as T;
  }
  if (method === 'POST' && pathname === '/sync/parse-text') {
    const text = typeof b.text === 'string' ? b.text : '';
    if (!text.trim()) throw new DemoHttpError('Provide non-empty text to parse.', 400);
    return parsePastedText(text, { defaultSubjectName: b.defaultSubjectName as string | undefined }) as T;
  }
  if (method === 'GET' && pathname === '/sync/audit') {
    const db = getDemoDatabase();
    return { entries: db.syncAuditLog ?? [] } as T;
  }
  if (method === 'GET' && pathname === '/sync/gategrind/canary') {
    const db = getDemoDatabase();
    const snap = db.gateGrindSnapshot;
    const checks = [
      {
        name: 'snapshot_present',
        ok: Boolean(snap),
        detail: snap ? `Captured ${snap.capturedAt.slice(0, 10)}` : 'No GATE Grind sync yet',
      },
      {
        name: 'api_v1_schema',
        ok: Boolean(snap && snap.apiVersion === 1),
        detail: snap?.apiVersion === 1 ? 'api-v1 validated (demo)' : 'Legacy or missing apiVersion',
      },
      {
        name: 'routes_scanned',
        ok: Boolean(snap && snap.routesScanned.length >= 4),
        detail: `${snap?.routesScanned.length ?? 0} routes recorded`,
      },
      {
        name: 'pyq_totals',
        ok: Boolean(snap && (snap.overallPyqTotal ?? 0) > 0),
        detail: snap ? `${snap.overallPyqSolved ?? 0}/${snap.overallPyqTotal ?? 0} PYQs` : 'Missing totals',
      },
      {
        name: 'test_history',
        ok: Boolean(snap && Array.isArray(snap.tests)),
        detail: `${snap?.tests?.length ?? 0} test attempts`,
      },
    ];
    const healthy = checks.every((c) => c.ok);
    const driftWarnings = checks.filter((c) => !c.ok).map((c) => `${c.name}: ${c.detail}`);
    return { healthy, checks, driftWarnings, lastSyncedAt: db.meta.lastGateGrindSyncAt } as T;
  }
  params = matchPath('/sync/gategrind/lists/:id', pathname);
  if (params && method === 'PATCH') {
    const listId = params.id;
    const rule = b.showOnPass as ListPassRule | undefined;
    return mutateDemoDatabase((db) => {
      const list = db.gateGrindSnapshot?.lists.find((l) => l.id === listId);
      if (!list) throw new DemoHttpError('Saved list not found.', 404);
      if (rule === 'all' || rule === '2plus' || rule === '3plus') {
        list.showOnPass = rule;
      }
      return { list, gateGrindSnapshot: db.gateGrindSnapshot };
    }) as T;
  }
  if (method === 'GET' && pathname === '/sync/backups') {
    return { backups: [] } as T;
  }
  if (method === 'POST' && (pathname === '/sync/backup' || pathname === '/sync/restore')) {
    throw new DemoHttpError('Disk backups are only available in local installs. Use Export JSON instead.', 400);
  }
  if (method === 'GET' && pathname === '/sync/export-json') {
    return JSON.stringify(getDemoDatabase(), null, 2) as T;
  }
  if ((method === 'GET' || method === 'POST') && pathname === '/sync/export-csv') {
    return buildSubjectsCsv() as T;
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
    } as T;
  }
  if (method === 'POST' && pathname === '/ticktick/token') {
    throw new DemoHttpError(DEMO_NOTICE_LOCAL_ONLY, 400);
  }
  if (method === 'GET' && pathname === '/ticktick/focus') {
    const db = getDemoDatabase();
    const date = query.get('date') || getDemoTodayLocal(db.settings.timezoneOffset);
    return buildDemoTickTickFocusResponse(
      db,
      date,
      'cache',
      'Demo Mode: Showing sample cached TickTick stopwatch sessions.',
    ) as T;
  }
  if (method === 'POST' && pathname === '/ticktick/assign') {
    const sessionId = typeof b.sessionId === 'string' ? b.sessionId : '';
    const subjectId = (b.subjectId as string | null | undefined) ?? null;
    const reqDate = typeof b.date === 'string' ? b.date : undefined;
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
    }) as T;
  }
  if (method === 'GET' && pathname === '/ticktick/clock') {
    const db = getDemoDatabase();
    const date = query.get('date') || getDemoTodayLocal(db.settings.timezoneOffset);
    const rawRange = query.get('clockRange') || 'week';
    const clockRange: StudyClockRange =
      rawRange === '30d' || rawRange === 'all' ? rawRange : 'week';
    return buildStudyClockResponse(db, date, clockRange) as T;
  }
  if (method === 'POST' && pathname === '/ticktick/study-sessions') {
    return mutateDemoDatabase((db) => {
      const startTime = String(b.startTime ?? '');
      const endTime = String(b.endTime ?? '');
      const startMs = Date.parse(startTime);
      const endMs = Date.parse(endTime);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
        throw new DemoHttpError('endTime must be a valid timestamp after startTime.', 400);
      }
      const durationMinutes = Math.max(1, Math.round((endMs - startMs) / 60_000));
      const session: StudySession = {
        id: `ss-${randomUUID().slice(0, 8)}`,
        source: 'stopwatch',
        blockId: typeof b.blockId === 'string' ? b.blockId : undefined,
        subjectId: typeof b.subjectId === 'string' ? b.subjectId : undefined,
        subjectCode: typeof b.subjectCode === 'string' ? b.subjectCode : undefined,
        kind: (['lecture', 'dpp', 'pyq', 'revision', 'test'].includes(String(b.kind))
          ? b.kind
          : 'lecture') as StudySession['kind'],
        title: typeof b.title === 'string' && b.title.trim() ? b.title.trim() : 'Study Session',
        startTime,
        endTime,
        durationMinutes,
        date: toLocalDateString(startTime, db.settings.timezoneOffset),
      };
      db.studySessions = [...(db.studySessions ?? []), session];
      return { session };
    }) as T;
  }
  params = matchPath('/ticktick/study-sessions/:id', pathname);
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      const before = db.studySessions?.length ?? 0;
      db.studySessions = (db.studySessions ?? []).filter((s) => s.id !== params!.id);
      if (db.studySessions.length === before) throw new DemoHttpError('Study session not found.', 404);
      return { deleted: true, id: params!.id };
    }) as T;
  }

  // --- Revision Queue (FSRS-6) ---
  if (method === 'GET' && pathname === '/revision') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const rows = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
    return { today, rows, dueCount: rows.filter((r) => r.isDue).length, totalCount: rows.length } as T;
  }
  if (method === 'GET' && pathname === '/revision/interleaved-drill') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const count = Number(query.get('count') ?? 15);
    const items = buildInterleavedDrill(db, today, Number.isFinite(count) ? count : 15);
    return { today, totalQuestions: items.reduce((a, x) => a + x.questionQuota, 0), items } as T;
  }
  if (method === 'GET' && pathname === '/revision/export-csv') {
    return buildRevisionCsv() as T;
  }
  if (method === 'POST' && pathname === '/revision') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const chapterTitle = String(b.chapterTitle ?? '').trim();
      if (!chapterTitle) throw new DemoHttpError('Chapter title is required.', 400);
      const subj = typeof b.subjectId === 'string' ? db.subjects.find((s) => s.id === b.subjectId) : undefined;
      const effectiveDate = (b.date as string) || (b.completedDate as string) || today;
      const row = createRevisionRow({
        id: `rev-${randomUUID().slice(0, 8)}`,
        subjectId: subj?.id ?? (b.subjectId as string) ?? 'general',
        subjectName: subj?.name ?? (b.subjectName as string) ?? 'General',
        chapterId: b.chapterId as string | undefined,
        chapterTitle,
        date: effectiveDate,
        completedDate: (b.completedDate as string) || effectiveDate,
        stageIndex: Number(b.stageIndex ?? 0),
        confidence: (b.confidence as ConfidenceLevel) ?? 'medium',
        autoAdded: false,
        notes: b.notes as string | undefined,
      });
      db.revisions.push(row);
      return { row, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    }) as T;
  }
  params = matchPath('/revision/:id/review', pathname);
  if (params && method === 'POST') {
    const revId = params.id;
    return mutateDemoDatabase((db) => {
      const idx = db.revisions.findIndex((r) => r.id === revId);
      if (idx === -1) throw new DemoHttpError('Revision row not found.', 404);
      const prev = db.revisions[idx];
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const reviewDate = (b.date as string) || today;
      const dr = clampDesiredRetention(db.settings.srDesiredRetention);
      const confidence = b.confidence as ConfidenceLevel;
      const updated = applyFsrsRevisionReview(
        prev,
        confidence,
        reviewDate,
        b.note as string | undefined,
        dr,
        typeof b.overrideStageIndex === 'number' ? b.overrideStageIndex : undefined,
      );
      db.revisions[idx] = updated;
      const nowIso = new Date().toISOString();
      for (const d of new Set([reviewDate, today])) {
        const plan = db.timetable[d];
        if (!plan || plan.closed) continue;
        let changed = false;
        for (const blk of plan.blocks) {
          if (blockMatchesRevisionRow(blk, updated)) {
            blk.revisionId = updated.id;
            blk.meta = `S${updated.stageIndex + 1} · ${updated.intervalDays}d`;
            blk.confidence = updated.confidence;
            if (blk.status !== 'completed') {
              blk.status = 'completed';
              blk.completedAt = nowIso;
              blk.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(blk, db.meta.currentPaceFactor || 1.0);
            }
            changed = true;
          }
        }
        if (changed) recomputeDayTotals(plan);
      }
      return {
        row: updated,
        transitionSummary: `FSRS updated: ${prev.intervalDays}d -> ${updated.intervalDays}d`,
        rows: sortRevisionsByUrgency(db.revisions, today, dr),
      };
    }) as T;
  }
  if (method === 'POST' && pathname === '/revision/restore') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const row = b.row as typeof db.revisions[number] | undefined;
      if (!row?.id) throw new DemoHttpError('Revision snapshot required.', 400);
      if (!db.revisions.some((r) => r.id === row.id)) {
        db.revisions.push(row);
      }
      return { row, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    }) as T;
  }
  params = matchPath('/revision/:id', pathname);
  if (params && method === 'PATCH') {
    const revId = params.id;
    return mutateDemoDatabase((db) => {
      const row = db.revisions.find((r) => r.id === revId);
      if (!row) throw new DemoHttpError('Revision row not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.chapterTitle === 'string') row.chapterTitle = b.chapterTitle.trim();
      if (typeof b.subjectName === 'string') row.subjectName = b.subjectName.trim();
      if (typeof b.notes === 'string') row.notes = b.notes;
      if (typeof b.completedDate === 'string') row.completedDate = b.completedDate;
      if (typeof b.lastRevisedDate === 'string') {
        row.lastRevisedDate = b.lastRevisedDate;
        row.nextDueDate = addDays(row.lastRevisedDate, row.intervalDays);
      }
      if (typeof b.stageIndex === 'number') {
        row.stageIndex = Math.max(0, Math.min(7, Math.round(b.stageIndex)));
        row.intervalDays = intervalForStage(row.stageIndex);
        row.nextDueDate = addDays(row.lastRevisedDate, row.intervalDays);
      }
      if (Array.isArray(b.history)) row.history = b.history as typeof row.history;
      return { row, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    }) as T;
  }
  if (params && method === 'DELETE') {
    const revId = params.id;
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const before = db.revisions.length;
      db.revisions = db.revisions.filter((r) => r.id !== revId);
      if (db.revisions.length === before) throw new DemoHttpError('Revision row not found.', 404);
      return { deleted: true, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    }) as T;
  }

  // --- Timetable ---
  if (method === 'GET' && pathname === '/timetable') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const { todayPlan, futurePlans, changed } = ensureTimetableInitialized(db, today, 14);
    if (changed) saveDemoDatabase(db);
    return {
      today,
      currentPaceFactor: db.meta.currentPaceFactor,
      paceHistory: db.meta.paceHistory,
      todayPlan,
      futurePlans,
      countdown: computeCountdown(db, today),
      goalSummary: computeGoalSummary(db, today),
    } as T;
  }
  if (method === 'PATCH' && pathname === '/timetable/goal') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const goal = getEffectiveGoal(db.settings);
      if (b.mode) goal.mode = b.mode as TimetableGoalMode;
      if (typeof b.targetDays === 'number') goal.targetDate = addDays(today, Math.round(b.targetDays));
      else if (b.targetDate === null || b.targetDate === '') goal.targetDate = undefined;
      else if (typeof b.targetDate === 'string') goal.targetDate = b.targetDate;
      if (b.includeDpps !== undefined) goal.includeDpps = Boolean(b.includeDpps);
      if (b.includePyqs !== undefined) goal.includePyqs = Boolean(b.includePyqs);
      if (b.includeRevisions !== undefined) goal.includeRevisions = Boolean(b.includeRevisions);
      if (b.includeTests !== undefined) goal.includeTests = Boolean(b.includeTests);
      db.settings.timetableGoal = goal;
      if (Array.isArray(b.activeSubjectIds)) {
        const valid = new Set(db.subjects.map((s) => s.id));
        db.settings.activeSubjectIds = [...new Set((b.activeSubjectIds as string[]).filter((id) => valid.has(id)))];
      }
      if (b.subjectTargetDates && typeof b.subjectTargetDates === 'object') {
        const nextDates = { ...(db.settings.subjectTargetDates ?? {}) };
        for (const [sid, val] of Object.entries(b.subjectTargetDates as Record<string, string | null>)) {
          if (!val) delete nextDates[sid];
          else nextDates[sid] = val;
        }
        db.settings.subjectTargetDates = nextDates;
      }
      const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
      return { today, settings: db.settings, todayPlan, futurePlans, goalSummary: computeGoalSummary(db, today), countdown: computeCountdown(db, today) };
    }) as T;
  }
  if (method === 'POST' && pathname === '/timetable/rebuild-today') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const { todayPlan, futurePlans } = rebuildTodayPlan(db, today, 14);
      return { today, todayPlan, futurePlans, goalSummary: computeGoalSummary(db, today), countdown: computeCountdown(db, today) };
    }) as T;
  }
  if (method === 'POST' && pathname === '/timetable/recalculate') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const futurePlans = recalculateFutureOnly(db, today, 14);
      const todayPlan = db.timetable[today];
      return { today, frozenToday: todayPlan?.frozen ?? false, currentPaceFactor: db.meta.currentPaceFactor, todayPlan, futurePlans };
    }) as T;
  }
  if (method === 'POST' && pathname === '/timetable/close-day') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      return closeDay(db, b as CloseDayRequest, today);
    }) as T;
  }
  params = matchPath('/timetable/days/:date/reopen', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => reopenDay(db, params!.date)) as T;
  }
  params = matchPath('/timetable/days/:date/blocks', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const res = addManualBlockToDate(db, params!.date, b as unknown as Parameters<typeof addManualBlockToDate>[2]);
      return {
        ...res,
        today,
        todayPlan: db.timetable[today],
        goalSummary: computeGoalSummary(db, today),
      };
    }) as T;
  }
  params = matchPath('/timetable/days/:date/blocks/:blockId/defer', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const targetDate = typeof b.targetDate === 'string' ? b.targetDate : addDays(params!.date, 1);
      return { ...deferBlockToDate(db, params!.date, params!.blockId, targetDate), today };
    }) as T;
  }
  params = matchPath('/timetable/days/:date/blocks/:blockId', pathname);
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => removeBlockFromDate(db, params!.date, params!.blockId)) as T;
  }
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const plan = db.timetable[params!.date];
      if (!plan) throw new DemoHttpError('Day plan not found.', 404);
      const block = plan.blocks.find((x) => x.id === params!.blockId);
      if (!block) throw new DemoHttpError('Block not found.', 404);
      let timingChanged = false;
      if (b.locked !== undefined) block.locked = Boolean(b.locked);
      if (b.actualMinutes !== undefined) {
        block.actualMinutes = b.actualMinutes === null ? undefined : Math.max(1, Math.round(Number(b.actualMinutes)));
        timingChanged = true;
      }
      if (typeof b.status === 'string' && ['pending', 'completed', 'skipped'].includes(b.status)) {
        block.status = b.status as BlockStatus;
        block.completedAt = block.status === 'completed' ? new Date().toISOString() : undefined;
        timingChanged = true;
      }
      if (timingChanged) {
        block.adjustedMinutes = computeBlockEffectiveAdjustedMinutes(block, db.meta.currentPaceFactor || 1.0);
        recomputeDayTotals(plan);
      }
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (b.status || b.actualMinutes !== undefined) {
        mirrorBlockToEntity(db, block, params!.date, {
          status: block.status,
          updateActualMinutes: b.actualMinutes !== undefined,
          confidence: b.confidence as ConfidenceLevel | undefined,
        });
        if (block.lectureId || block.dppId || block.testId) {
          syncBlocksForEntity(
            db,
            { lectureId: block.lectureId, dppId: block.dppId, testId: block.testId },
            {
              status: block.status,
              completedAt: block.completedAt,
              actualMinutes: block.actualMinutes,
            },
          );
        }
      }
      return { block, plan, goalSummary: computeGoalSummary(db, today), countdown: computeCountdown(db, today) };
    }) as T;
  }

  // --- Curriculum ---
  if (method === 'GET' && pathname === '/curriculum') {
    return buildCurriculumSummary() as T;
  }
  if (method === 'POST' && pathname === '/curriculum/subjects') {
    return mutateDemoDatabase((db) => {
      const name = String(b.name ?? '').trim();
      if (!name) throw new DemoHttpError('Subject name is required.', 400);
      const subject = {
        id: `subj-${randomUUID().slice(0, 8)}`,
        code: typeof b.code === 'string' && b.code.trim() ? b.code.trim().toUpperCase() : deriveSubjectCode(name),
        name,
        accent: (b.accent as 'amber' | 'olive' | 'cobalt' | 'red') ?? 'amber',
        order: db.subjects.length + 1,
        chapters: [],
        dpps: [],
        pyqTarget: Math.max(0, Math.round(Number(b.pyqTarget ?? 100))),
        pyqSolved: 0,
        pyqLogs: [],
        source: 'manual' as const,
      };
      db.subjects.push(subject);
      return { subject, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      if (typeof b.name === 'string' && b.name.trim()) subj.name = b.name.trim();
      if (typeof b.code === 'string' && b.code.trim()) subj.code = b.code.trim().toUpperCase();
      if (b.accent) subj.accent = b.accent as typeof subj.accent;
      if (b.pyqTarget !== undefined) subj.pyqTarget = Math.max(0, Math.round(Number(b.pyqTarget)));
      if (b.pyqSolved !== undefined) subj.pyqSolved = Math.max(0, Math.round(Number(b.pyqSolved)));
      if (b.pyqAccuracyPct !== undefined) subj.pyqAccuracyPct = Number(b.pyqAccuracyPct);
      return { subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      db.subjects = db.subjects.filter((s) => s.id !== params!.subjectId);
      db.revisions = db.revisions.filter((r) => r.subjectId !== params!.subjectId);
      return { deleted: true, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/chapters', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const chapter = {
        id: `ch-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New Chapter').trim(),
        order: subj.chapters.length + 1,
        lectures: [],
      };
      subj.chapters.push(chapter);
      return { chapter, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId/lectures', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      const lecture = {
        id: `lec-${randomUUID().slice(0, 8)}`,
        title: String(b.title ?? 'New Lecture').trim(),
        order: ch.lectures.length + 1,
        durationMinutes: Math.max(10, Math.round(Number(b.durationMinutes ?? 60))),
        completed: false,
        source: 'manual' as const,
      };
      ch.lectures.push(lecture);
      return { lecture, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId/lectures/:lectureId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      const lec = ch?.lectures.find((l) => l.id === params!.lectureId);
      if (!subj || !ch || !lec) throw new DemoHttpError('Lecture not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.title === 'string' && b.title.trim()) lec.title = b.title.trim();
      if (b.durationMinutes !== undefined) {
        lec.durationMinutes = Math.max(1, Math.round(Number(b.durationMinutes)));
        lec.durationOverride = true;
      }
      if (b.actualMinutes !== undefined) {
        lec.actualMinutes = b.actualMinutes === null ? undefined : Math.max(1, Math.round(Number(b.actualMinutes)));
      }
      if (typeof b.completed === 'boolean') {
        lec.completed = b.completed;
        lec.completedAt = b.completed ? (typeof b.completedAt === 'string' ? b.completedAt : today) : undefined;
        syncBlocksForEntity(
          db,
          { lectureId: lec.id },
          { status: b.completed ? 'completed' : 'pending', completedAt: lec.completedAt },
        );
      }
      return { lecture: lec, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const ch = subj?.chapters.find((c) => c.id === params!.chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      ch.lectures = ch.lectures.filter((l) => l.id !== params!.lectureId);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/dpps', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const dpp = {
        id: `dpp-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New DPP').trim(),
        estimatedMinutes: Math.max(10, Math.round(Number(b.estimatedMinutes ?? 45))),
        completed: false,
        source: 'manual' as const,
      };
      subj.dpps.push(dpp);
      return { dpp, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/dpps/:dppId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const dpp = subj?.dpps.find((d) => d.id === params!.dppId);
      if (!subj || !dpp) throw new DemoHttpError('DPP not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.title === 'string' && b.title.trim()) dpp.title = b.title.trim();
      if (b.estimatedMinutes !== undefined) dpp.estimatedMinutes = Math.max(5, Math.round(Number(b.estimatedMinutes)));
      if (typeof b.completed === 'boolean') {
        dpp.completed = b.completed;
        dpp.completedAt = b.completed ? today : undefined;
        syncBlocksForEntity(
          db,
          { dppId: dpp.id },
          { status: b.completed ? 'completed' : 'pending', completedAt: dpp.completedAt },
        );
      }
      return { dpp, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      subj.dpps = subj.dpps.filter((d) => d.id !== params!.dppId);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/pyqs', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const count = Math.max(1, Math.round(Number(b.count ?? 1)));
      const log = {
        id: `pyq-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        date: typeof b.date === 'string' ? b.date : today,
        count,
        correctCount: b.correctCount !== undefined ? Number(b.correctCount) : undefined,
        minutesSpent: b.minutesSpent !== undefined ? Number(b.minutesSpent) : undefined,
        source: 'manual' as const,
        note: typeof b.note === 'string' ? b.note : undefined,
      };
      subj.pyqLogs.push(log);
      subj.pyqSolved += count;
      return { log, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/planned-tests/:testId', pathname);
  if (params && method === 'PATCH') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      const test = subj?.plannedTests?.find((t) => t.id === params!.testId);
      if (!subj || !test) throw new DemoHttpError('Planned test not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.completed === 'boolean') {
        test.completed = b.completed;
        test.completedAt = b.completed ? today : undefined;
        syncBlocksForEntity(
          db,
          { testId: test.id },
          { status: b.completed ? 'completed' : 'pending', completedAt: test.completedAt },
        );
      }
      if (typeof b.notes === 'string') test.notes = b.notes;
      return { test, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  if (params && method === 'DELETE') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      subj.plannedTests = (subj.plannedTests ?? []).filter((t) => t.id !== params!.testId);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/planned-tests', pathname);
  if (params && method === 'POST') {
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === params!.subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const test = {
        id: `test-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New Planned Test').trim(),
        kind: (b.kind === 'full_syllabus' || b.kind === 'other' ? b.kind : 'weekly') as 'weekly' | 'full_syllabus' | 'other',
        plannedDate: typeof b.plannedDate === 'string' ? b.plannedDate : today,
        syllabus: typeof b.syllabus === 'string' ? b.syllabus : '',
        estimatedMinutes: Math.max(15, Math.round(Number(b.estimatedMinutes ?? 90))),
        completed: false,
        source: 'manual' as const,
      };
      subj.plannedTests = [...(subj.plannedTests ?? []), test];
      return { test, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }

  throw new DemoHttpError(`Demo endpoint not implemented: ${method} ${pathname}`, 404);
}
