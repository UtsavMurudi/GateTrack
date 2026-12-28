import type {
  AppBootstrapResponse,
  AppSettings,
  BlockStatus,
  BlockType,
  CloseDayRequest,
  ConfidenceLevel,
  GateGrindSyncPayload,
  ListPassRule,
  PendingPreviewSummary,
  SourceKind,
  SourceSwitchMode,
  StatsPosterScope,
  StudyClockRange,
  StudySession,
  SubjectPlanSection,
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
  pruneBlocksFromUnclosedPlans,
  rebuildTodayPlan,
  recalculateFutureOnly,
  recomputeDayTotals,
  removeBlockFromDate,
  reopenDay,
  syncBlocksForEntity,
} from '@shared/services/scheduler';
import {
  getSubjectTargetMinutes,
  rebalanceSubjectDurations,
} from '@shared/services/plannerImport';
import {
  cleanTrimmedString,
  isValidIsoDate,
  parseFiniteFloat,
  parseFiniteInt,
} from '@shared/services/validation';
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
    const body = b as Partial<AppSettings>;
    const numericPatch: Partial<AppSettings> = {};
    const intFields: Array<[keyof AppSettings, number, number]> = [
      ['weekdayCapacityMinutes', 60, 720],
      ['weekendCapacityMinutes', 60, 840],
      ['dppDefaultMinutes', 15, 180],
      ['pyqBlockMinutes', 20, 180],
      ['revisionBlockMinutes', 15, 120],
      ['dailyEffortTargetMinutes', 30, 720],
      ['weeklyEffortTargetMinutes', 60, 5040],
    ];
    for (const [key, min, max] of intFields) {
      if (body[key] !== undefined) {
        const parsed = parseFiniteInt(body[key], min, max, false);
        if (parsed === null) {
          throw new DemoHttpError(`${key} must be a finite integer between ${min} and ${max}.`, 400);
        }
        (numericPatch as Record<string, number>)[key] = parsed;
      }
    }
    if (body.paceEwmaAlpha !== undefined) {
      const parsed = parseFiniteFloat(body.paceEwmaAlpha, 0.05, 0.95, false);
      if (parsed === null) {
        throw new DemoHttpError('paceEwmaAlpha must be between 0.05 and 0.95.', 400);
      }
      numericPatch.paceEwmaAlpha = parsed;
    }
    if (body.srDesiredRetention !== undefined) {
      const parsed = parseFiniteFloat(body.srDesiredRetention, 0.85, 0.94, false);
      if (parsed === null) {
        throw new DemoHttpError('srDesiredRetention must be between 0.85 and 0.94.', 400);
      }
      numericPatch.srDesiredRetention = Math.round(parsed * 100) / 100;
    }
    let validatedWeights: AppSettings['masteryWeights'] | undefined;
    if (body.masteryWeights !== undefined) {
      if (!body.masteryWeights || typeof body.masteryWeights !== 'object' || Array.isArray(body.masteryWeights)) {
        throw new DemoHttpError('masteryWeights must be an object.', 400);
      }
      const wL = parseFiniteFloat(body.masteryWeights.lectures, 0, 1000, false);
      const wD = parseFiniteFloat(body.masteryWeights.dpps, 0, 1000, false);
      const wP = parseFiniteFloat(body.masteryWeights.pyqs, 0, 1000, false);
      if (wL === null || wD === null || wP === null) {
        throw new DemoHttpError('masteryWeights values must be between 0 and 1000.', 400);
      }
      validatedWeights = normalizeWeights({ lectures: wL, dpps: wD, pyqs: wP });
    }
    if (body.examDate !== undefined && !isValidIsoDate(body.examDate)) {
      throw new DemoHttpError('examDate must be a valid YYYY-MM-DD date.', 400);
    }

    return mutateDemoDatabase((db) => {
      let shouldRecalcFuture = false;
      const recalcKeys = new Set<keyof AppSettings>([
        'weekdayCapacityMinutes',
        'weekendCapacityMinutes',
        'dppDefaultMinutes',
        'pyqBlockMinutes',
        'revisionBlockMinutes',
      ]);
      if (body.examDate !== undefined) db.settings.examDate = body.examDate;
      if (typeof body.timezoneOffset === 'string') {
        db.settings.timezoneOffset = normalizeOffset(body.timezoneOffset);
      }
      for (const [key, val] of Object.entries(numericPatch) as Array<[keyof AppSettings, number]>) {
        (db.settings as unknown as Record<string, unknown>)[key] = val;
        if (recalcKeys.has(key)) shouldRecalcFuture = true;
      }
      if (validatedWeights) db.settings.masteryWeights = validatedWeights;
      if (body.themeMode && ['auto', 'light', 'dark'].includes(body.themeMode)) {
        db.settings.themeMode = body.themeMode;
      }
      if (typeof body.autoApplyGateGrindApi === 'boolean') {
        db.settings.autoApplyGateGrindApi = body.autoApplyGateGrindApi;
      }
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (shouldRecalcFuture) recalculateFutureOnly(db, today, 13);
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
    if (rule !== undefined && !['all', '2plus', '3plus'].includes(rule)) {
      throw new DemoHttpError('showOnPass must be one of: all, 2plus, 3plus.', 400);
    }
    return mutateDemoDatabase((db) => {
      const list = db.gateGrindSnapshot?.lists.find((l) => l.id === listId);
      if (!list) throw new DemoHttpError('Saved list not found.', 404);
      if (b.subjectId === null || b.subjectId === '') {
        list.subjectId = undefined;
        list.subjectName = undefined;
      } else if (typeof b.subjectId === 'string') {
        const subj = db.subjects.find((s) => s.id === b.subjectId);
        if (!subj) throw new DemoHttpError('Target subject not found.', 404);
        list.subjectId = subj.id;
        list.subjectName = subj.name;
      }
      if (rule !== undefined) {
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
    const cleanRestoreTitle = cleanTrimmedString(b.chapterTitle);
    if (typeof b.id !== 'string' || !cleanRestoreTitle || !isValidIsoDate(b.lastRevisedDate)) {
      throw new DemoHttpError('Valid revision row with id, chapterTitle, and lastRevisedDate is required.', 400);
    }
    return mutateDemoDatabase((db) => {
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      const existing = db.revisions.find((r) => r.id === b.id);
      if (existing) {
        return { row: existing, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
      }
      const stageIndex = parseFiniteInt(b.stageIndex, 0, 7) ?? 0;
      const rawFsrs = b.fsrs as { stability?: unknown; difficulty?: unknown; reps?: unknown; lapses?: unknown; desiredRetention?: unknown } | undefined;
      const row = {
        id: b.id as string,
        subjectId: typeof b.subjectId === 'string' ? b.subjectId : 'general',
        subjectName: typeof b.subjectName === 'string' ? b.subjectName : 'General',
        chapterId: typeof b.chapterId === 'string' ? b.chapterId : undefined,
        chapterTitle: cleanRestoreTitle,
        stageIndex,
        intervalDays: parseFiniteInt(b.intervalDays, 1, 365) ?? intervalForStage(stageIndex),
        completedDate: isValidIsoDate(b.completedDate) ? b.completedDate : (b.lastRevisedDate as string),
        lastRevisedDate: b.lastRevisedDate as string,
        nextDueDate: isValidIsoDate(b.nextDueDate) ? b.nextDueDate : addDays(b.lastRevisedDate as string, 3),
        confidence: (b.confidence && ['low', 'medium', 'high'].includes(String(b.confidence)) ? b.confidence : 'medium') as ConfidenceLevel,
        totalRevisions: parseFiniteInt(b.totalRevisions, 0) ?? 0,
        autoAdded: Boolean(b.autoAdded),
        lastStepBack: Boolean(b.lastStepBack),
        actionMethod: typeof b.actionMethod === 'string' ? b.actionMethod : '',
        notes: typeof b.notes === 'string' ? b.notes : undefined,
        history: Array.isArray(b.history) ? (b.history as typeof db.revisions[number]['history']) : [],
        fsrs:
          rawFsrs &&
          typeof rawFsrs === 'object' &&
          typeof rawFsrs.stability === 'number' &&
          Number.isFinite(rawFsrs.stability) &&
          rawFsrs.stability > 0 &&
          typeof rawFsrs.difficulty === 'number' &&
          Number.isFinite(rawFsrs.difficulty) &&
          rawFsrs.difficulty > 0
            ? (rawFsrs as typeof db.revisions[number]['fsrs'])
            : undefined,
      };
      db.revisions.push(row);
      if (row.chapterId) {
        const ch = db.subjects.find((s) => s.id === row.subjectId)?.chapters.find((c) => c.id === row.chapterId);
        if (ch) ch.autoAddedToRevision = true;
      }
      return { row, rows: sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention) };
    }) as T;
  }
  params = matchPath('/revision/:id', pathname);
  if (params && method === 'PATCH') {
    const revId = params.id;
    if (b.completedDate !== undefined && !isValidIsoDate(b.completedDate)) {
      throw new DemoHttpError('completedDate must be a valid YYYY-MM-DD date.', 400);
    }
    if (b.lastRevisedDate !== undefined && !isValidIsoDate(b.lastRevisedDate)) {
      throw new DemoHttpError('lastRevisedDate must be a valid YYYY-MM-DD date.', 400);
    }
    const historyUpdate = b.historyDateUpdate as { index?: unknown; date?: unknown } | undefined;
    if (historyUpdate !== undefined) {
      if (
        !historyUpdate ||
        typeof historyUpdate !== 'object' ||
        !Number.isInteger(historyUpdate.index) ||
        (historyUpdate.index as number) < 0 ||
        !isValidIsoDate(historyUpdate.date)
      ) {
        throw new DemoHttpError('historyDateUpdate must include a non-negative integer index and valid YYYY-MM-DD date.', 400);
      }
    }
    return mutateDemoDatabase((db) => {
      const row = db.revisions.find((r) => r.id === revId);
      if (!row) throw new DemoHttpError('Revision row not found.', 404);
      if (historyUpdate !== undefined) {
        const idx = historyUpdate.index as number;
        if (idx >= (row.history?.length ?? 0)) {
          throw new DemoHttpError('historyDateUpdate.index is out of range.', 400);
        }
        row.history[idx].date = historyUpdate.date as string;
      }
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (typeof b.chapterTitle === 'string' && b.chapterTitle.trim()) row.chapterTitle = b.chapterTitle.trim();
      if (typeof b.subjectName === 'string' && b.subjectName.trim()) row.subjectName = b.subjectName.trim();
      if (typeof b.notes === 'string') row.notes = b.notes;
      let recalcDue = false;
      if (typeof b.completedDate === 'string') {
        row.completedDate = b.completedDate;
        if ((row.totalRevisions || 0) === 0 && b.lastRevisedDate === undefined) {
          row.lastRevisedDate = b.completedDate;
          recalcDue = true;
        }
      }
      if (typeof b.lastRevisedDate === 'string') {
        row.lastRevisedDate = b.lastRevisedDate;
        recalcDue = true;
      }
      if (typeof b.stageIndex === 'number') {
        row.stageIndex = Math.max(0, Math.min(7, Math.round(b.stageIndex)));
        row.intervalDays = intervalForStage(row.stageIndex);
        recalcDue = true;
      }
      if (recalcDue) {
        row.nextDueDate = addDays(row.lastRevisedDate, Math.max(1, row.intervalDays || intervalForStage(row.stageIndex)));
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
      const targetDate = typeof b.toDate === 'string' && isValidIsoDate(b.toDate)
        ? b.toDate
        : addDays(params!.date, 1);
      const deferred = deferBlockToDate(db, params!.date, params!.blockId, targetDate);
      recalculateFutureOnly(db, today, 13);
      return { ...deferred, today };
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
    const removedId = params.subjectId;
    return mutateDemoDatabase((db) => {
      db.subjects = db.subjects.filter((s) => s.id !== removedId);
      db.revisions = db.revisions.filter((r) => r.subjectId !== removedId);
      for (const sess of db.ticktickCache.sessions) {
        if (sess.subjectId === removedId) {
          sess.subjectId = undefined;
          sess.manualAssignment = false;
          sess.autoMatchedBy = undefined;
        }
      }
      if (db.gateGrindSnapshot) {
        for (const l of db.gateGrindSnapshot.lists ?? []) {
          if (l.subjectId === removedId) {
            l.subjectId = undefined;
            l.subjectName = undefined;
          }
        }
        for (const t of db.gateGrindSnapshot.tests ?? []) {
          if (t.subjectId === removedId) {
            t.subjectId = undefined;
            t.subjectName = undefined;
          }
        }
      }
      if (Array.isArray(db.settings.activeSubjectIds)) {
        db.settings.activeSubjectIds = db.settings.activeSubjectIds.filter((x) => x !== removedId);
      }
      if (db.settings.subjectTargetDates && removedId in db.settings.subjectTargetDates) {
        delete db.settings.subjectTargetDates[removedId];
      }
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.subjectId === removedId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/source', pathname);
  if (params && method === 'PATCH') {
    const subjectId = params.subjectId;
    if (b.kind !== undefined && b.kind !== 'batch' && b.kind !== 'khazana') {
      throw new DemoHttpError('kind must be either "batch" or "khazana".', 400);
    }
    if (
      b.switchMode !== undefined &&
      !['merge_keep_progress', 'switch_archive_old', 'supplementary'].includes(String(b.switchMode))
    ) {
      throw new DemoHttpError('Invalid switchMode.', 400);
    }
    let validatedSourceUrl: string | undefined;
    if (b.sourceUrl !== undefined) {
      const cleaned = cleanTrimmedString(b.sourceUrl);
      if (cleaned) {
        try {
          const parsed = new URL(cleaned);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new DemoHttpError('sourceUrl must be a valid http:// or https:// URL.', 400);
          }
          validatedSourceUrl = parsed.toString();
        } catch {
          throw new DemoHttpError('sourceUrl must be a valid http:// or https:// URL.', 400);
        }
      }
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const prev = subj.sourceBinding ?? {
        kind: 'batch' as SourceKind,
        switchMode: 'merge_keep_progress' as SourceSwitchMode,
      };
      const next = { ...prev };
      if (b.kind !== undefined) next.kind = b.kind as SourceKind;
      if (b.facultyName !== undefined) next.facultyName = cleanTrimmedString(b.facultyName);
      if (b.programLabel !== undefined) next.programLabel = cleanTrimmedString(b.programLabel);
      if (b.sourceUrl !== undefined) next.sourceUrl = validatedSourceUrl;
      if (b.switchMode !== undefined) next.switchMode = b.switchMode as SourceSwitchMode;
      subj.sourceBinding = next;
      return { subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/plan', pathname);
  if (params && method === 'PATCH') {
    const subjectId = params.subjectId;
    if (!Array.isArray(b.sections)) {
      throw new DemoHttpError('sections array is required.', 400);
    }
    const incomingSections = b.sections as Array<{
      id?: string;
      label?: string;
      targetHours?: number;
      sourceFile?: string | null;
      chapterIds?: string[];
    }>;
    const parsedHoursByIndex: Array<number | undefined> = [];
    for (const incoming of incomingSections) {
      if (incoming.targetHours !== undefined) {
        const parsed = parseFiniteFloat(incoming.targetHours, 0, 2000, false);
        if (parsed === null) {
          throw new DemoHttpError('targetHours must be a number between 0 and 2000.', 400);
        }
        parsedHoursByIndex.push(parsed);
      } else {
        parsedHoursByIndex.push(undefined);
      }
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const sections: SubjectPlanSection[] = Array.isArray(subj.planSections) ? [...subj.planSections] : [];
      for (let i = 0; i < incomingSections.length; i += 1) {
        const incoming = incomingSections[i];
        const parsedHours = parsedHoursByIndex[i];
        const existing = incoming.id ? sections.find((s) => s.id === incoming.id) : undefined;
        if (existing) {
          const cleanLabel = cleanTrimmedString(incoming.label);
          if (cleanLabel) existing.label = cleanLabel;
          if (parsedHours !== undefined) existing.targetHours = Math.round(parsedHours * 100) / 100;
          if (incoming.sourceFile !== undefined) existing.sourceFile = cleanTrimmedString(incoming.sourceFile);
          if (Array.isArray(incoming.chapterIds)) {
            existing.chapterIds = incoming.chapterIds.filter(
              (cid): cid is string => typeof cid === 'string' && subj.chapters.some((c) => c.id === cid),
            );
          }
        } else if (incoming.id && cleanTrimmedString(incoming.label) && parsedHours !== undefined) {
          const chapterIds = Array.isArray(incoming.chapterIds)
            ? incoming.chapterIds.filter(
                (cid): cid is string => typeof cid === 'string' && subj.chapters.some((c) => c.id === cid),
              )
            : [];
          sections.push({
            id: incoming.id,
            label: cleanTrimmedString(incoming.label)!,
            targetHours: Math.round(parsedHours * 100) / 100,
            sourceFile: cleanTrimmedString(incoming.sourceFile),
            chapterIds,
          });
        }
      }
      subj.planSections = sections;
      subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
      return { subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/rebalance', pathname);
  if (params && method === 'POST') {
    const subjectId = params.subjectId;
    const dbRead = getDemoDatabase();
    const existing = dbRead.subjects.find((s) => s.id === subjectId);
    if (!existing) throw new DemoHttpError('Subject not found.', 404);
    if (!b.confirm) {
      throw new DemoHttpError('Rebalancing will overwrite planned durations for incomplete lectures. Confirm to continue.', 409);
    }
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId)!;
      subj.targetLectureMinutes = getSubjectTargetMinutes(subj);
      const outcome = rebalanceSubjectDurations(subj, { markOverride: true, updateTimestamp: true });
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { subject: subj, ...outcome };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/chapters', pathname);
  if (params && method === 'POST') {
    const subjectId = params.subjectId;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const chapter = {
        id: `ch-${randomUUID().slice(0, 8)}`,
        subjectId: subj.id,
        title: String(b.title ?? 'New Chapter').trim(),
        order: subj.chapters.length + 1,
        lectures: [],
      };
      subj.chapters.push(chapter);
      if (Array.isArray(subj.planSections) && subj.planSections.length > 0) {
        const firstSection = subj.planSections[0];
        if (!Array.isArray(firstSection.chapterIds)) firstSection.chapterIds = [];
        if (!firstSection.chapterIds.includes(chapter.id)) firstSection.chapterIds.push(chapter.id);
      }
      return { chapter, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  params = matchPath('/curriculum/subjects/:subjectId/chapters/:chapterId', pathname);
  if (params && method === 'PATCH') {
    const { subjectId, chapterId } = params;
    const order = b.order !== undefined ? parseFiniteInt(b.order) : undefined;
    if (order === null) throw new DemoHttpError('order must be a valid finite number.', 400);
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      const ch = subj?.chapters.find((c) => c.id === chapterId);
      if (!ch) throw new DemoHttpError('Chapter not found.', 404);
      const cleanTitle = cleanTrimmedString(b.title);
      if (cleanTitle) ch.title = cleanTitle;
      if (b.notes !== undefined) ch.notes = String(b.notes);
      if (order !== undefined) ch.order = order;
      return { chapter: ch, subject: subj, ...buildCurriculumSummary() };
    }) as T;
  }
  if (params && method === 'DELETE') {
    const { subjectId, chapterId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      const before = subj.chapters.length;
      subj.chapters = subj.chapters.filter((c) => c.id !== chapterId);
      if (subj.chapters.length === before) throw new DemoHttpError('Chapter not found.', 404);
      db.revisions = db.revisions.filter((r) => r.chapterId !== chapterId);
      for (const section of subj.planSections ?? []) {
        if (Array.isArray(section.chapterIds)) {
          section.chapterIds = section.chapterIds.filter((cid) => cid !== chapterId);
        }
      }
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.chapterId === chapterId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
      return { deleted: true, subject: subj, ...buildCurriculumSummary() };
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
    const { subjectId, chapterId, lectureId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      const ch = subj?.chapters.find((c) => c.id === chapterId);
      if (!subj || !ch) throw new DemoHttpError('Chapter not found.', 404);
      ch.lectures = ch.lectures.filter((l) => l.id !== lectureId);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.lectureId === lectureId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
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
    const { subjectId, dppId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      subj.dpps = subj.dpps.filter((d) => d.id !== dppId);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.dppId === dppId);
      recalculateFutureOnly(db, getDemoTodayLocal(db.settings.timezoneOffset), 13);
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
    const { subjectId, testId } = params;
    return mutateDemoDatabase((db) => {
      const subj = db.subjects.find((s) => s.id === subjectId);
      if (!subj) throw new DemoHttpError('Subject not found.', 404);
      subj.plannedTests = (subj.plannedTests ?? []).filter((t) => t.id !== testId);
      pruneBlocksFromUnclosedPlans(db, (blk) => blk.testId === testId);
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
