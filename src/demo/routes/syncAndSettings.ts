import type { AppSettings } from '@shared/types';
import { normalizeWeights } from '@shared/services/mastery';
import { ensureTimetableInitialized, recalculateFutureOnly } from '@shared/services/scheduler';
import {
  MIN_STUDY_DAY_DURATION_MINUTES,
  SETTINGS_INT_BOUNDS,
  isValidIsoDate,
  parseFiniteFloat,
  parseFiniteInt,
  resolveStudyDayWindow,
} from '@shared/services/validation';
import { buildExportCsv } from '@shared/services/spacedRepetition';
import { mergeSubjectTemplate } from '@shared/services/subjectMatch';
import { isValidBranchCode } from '@shared/services/branchSyllabus';
import { clampDailyChallengeMinutes, createDefaultPyqSettingsValue } from '@shared/services/pyqShared';
import { isValidTimezoneOffset, normalizeOffset } from '@shared/services/dateUtils';
import {
  getDemoDatabase,
  getDemoTemplateSubjects,
  getDemoTodayLocal,
  mutateDemoDatabase,
  resetDemoDatabase,
  restoreDemoDatabase,
  wipeDemoDatabase,
} from '../demoStore';
import { DEMO_NOTICE_LOCAL_ONLY, DemoHttpError, type DemoRouteContext, NOT_HANDLED } from './shared';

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

export function handleSyncAndSettingsRoute({ method, pathname, query, b }: DemoRouteContext): unknown {
  // --- Settings & Local-only Updater/Diagnostics ---
  if (method === 'GET' && pathname === '/settings') {
    const db = getDemoDatabase();
    return { today: getDemoTodayLocal(db.settings.timezoneOffset), settings: db.settings, meta: db.meta };
  }
  if (method === 'PATCH' && pathname === '/settings') {
    const body = b as Partial<AppSettings>;
    const numericPatch: Partial<AppSettings> = {};
    for (const [key, min, max] of SETTINGS_INT_BOUNDS) {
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
    if (body.timezoneOffset !== undefined && !isValidTimezoneOffset(body.timezoneOffset)) {
      throw new DemoHttpError(
        'timezoneOffset must be a valid UTC offset between -12:00 and +14:00.',
        400,
      );
    }

    if (numericPatch.studyDayEndMinute === 0) {
      numericPatch.studyDayEndMinute = 1440;
    }
    if (
      numericPatch.studyDayStartMinute !== undefined ||
      numericPatch.studyDayEndMinute !== undefined
    ) {
      const currentSettings = getDemoDatabase().settings;
      const candidateStart =
        numericPatch.studyDayStartMinute ?? currentSettings.studyDayStartMinute;
      const candidateEnd =
        numericPatch.studyDayEndMinute ?? currentSettings.studyDayEndMinute;
      const resolved = resolveStudyDayWindow(candidateStart, candidateEnd);
      if (resolved.configuredDurationMinutes < MIN_STUDY_DAY_DURATION_MINUTES) {
        throw new DemoHttpError(
          `Study day window must be at least ${MIN_STUDY_DAY_DURATION_MINUTES} minutes (or equal Start and End for a 24h cycle).`,
          400,
        );
      }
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
      const rawBranchBody = b as Record<string, unknown>;
      if (rawBranchBody.examBranch !== undefined && isValidBranchCode(rawBranchBody.examBranch)) {
        db.settings.examBranch = rawBranchBody.examBranch;
        if (db.settings.secondaryBranch === db.settings.examBranch) {
          delete db.settings.secondaryBranch;
        }
      }
      if (rawBranchBody.secondaryBranch !== undefined) {
        if (rawBranchBody.secondaryBranch === null || rawBranchBody.secondaryBranch === '') {
          delete db.settings.secondaryBranch;
        } else if (
          isValidBranchCode(rawBranchBody.secondaryBranch) &&
          rawBranchBody.secondaryBranch !== db.settings.examBranch
        ) {
          db.settings.secondaryBranch = rawBranchBody.secondaryBranch;
        }
      }
      if (body.pyqSettings && typeof body.pyqSettings === 'object' && !Array.isArray(body.pyqSettings)) {
        const prevPyq = db.settings.pyqSettings ?? createDefaultPyqSettingsValue();
        const ps = body.pyqSettings;
        db.settings.pyqSettings = {
          ...prevPyq,
          ...(typeof ps.includeSolutionsPdfs === 'boolean' ? { includeSolutionsPdfs: ps.includeSolutionsPdfs } : {}),
          ...(typeof ps.showQuarantinedGa === 'boolean' ? { showQuarantinedGa: ps.showQuarantinedGa } : {}),
          ...(typeof ps.dailyChallengeEnabled === 'boolean' ? { dailyChallengeEnabled: ps.dailyChallengeEnabled } : {}),
          ...(typeof ps.dailyChallengeAutoPin === 'boolean' ? { dailyChallengeAutoPin: ps.dailyChallengeAutoPin } : {}),
          ...(ps.dailyChallengeMinutes !== undefined
            ? { dailyChallengeMinutes: clampDailyChallengeMinutes(ps.dailyChallengeMinutes) }
            : {}),
          ...(typeof ps.dailyChallengeUntimed === 'boolean' ? { dailyChallengeUntimed: ps.dailyChallengeUntimed } : {}),
          ...(typeof ps.includePartialPapers === 'boolean' ? { includePartialPapers: ps.includePartialPapers } : {}),
          ...(Array.isArray(ps.customPresets) ? { customPresets: ps.customPresets } : {}),
        };
      }
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      if (shouldRecalcFuture) recalculateFutureOnly(db, today, 13);
      return { today, settings: db.settings, meta: db.meta };
    });
  }
  if (method === 'PATCH' && pathname === '/settings/onboarding') {
    if (b.setupDismissed !== undefined && typeof b.setupDismissed !== 'boolean') {
      throw new DemoHttpError('setupDismissed must be a boolean.', 400);
    }
    if (b.completed !== undefined && typeof b.completed !== 'boolean') {
      throw new DemoHttpError('completed must be a boolean.', 400);
    }
    if (b.reset !== undefined && typeof b.reset !== 'boolean') {
      throw new DemoHttpError('reset must be a boolean.', 400);
    }
    return mutateDemoDatabase((db) => {
      if (b.reset === true) {
        db.meta.setupDismissed = false;
        db.meta.onboardingCompletedAt = undefined;
        return { settings: db.settings, meta: db.meta };
      }
      if (b.completed === true) {
        db.meta.setupDismissed = true;
        db.meta.onboardingCompletedAt = new Date().toISOString();
        db.meta.onboardingVersion = 1;
        return { settings: db.settings, meta: db.meta };
      }
      if (typeof b.setupDismissed === 'boolean') db.meta.setupDismissed = b.setupDismissed;
      return { settings: db.settings, meta: db.meta };
    });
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
        studySessions: (db.studySessions ?? []).length,
      },
      orphans: { revisions: 0, timetableBlocks: 0, studySessions: 0 },
      syncFreshness: {},
      logTails: { autostart: [], server: [], serverErr: [] },
    };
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
      };
    }
    if (pathname === '/settings/update/status') {
      return { state: 'idle', message: 'Updates are disabled in the browser demo.' };
    }
    return { ok: true, state: 'idle', message: DEMO_NOTICE_LOCAL_ONLY };
  }
  if (method === 'POST' && pathname === '/settings/backups/verify') {
    throw new DemoHttpError('Server backups are unavailable in the browser demo. Use Export JSON to save a copy.', 400);
  }

  // --- Sync, Demo & Export ---
  if (method === 'POST' && pathname === '/sync/demo/load') {
    const db = resetDemoDatabase();
    return { loaded: true, isDemo: db.meta.isDemo, subjectCount: db.subjects.length };
  }
  if (method === 'POST' && pathname === '/sync/demo/wipe') {
    const db = wipeDemoDatabase({ setupDismissed: false });
    return { wiped: true, isDemo: db.meta.isDemo, subjectCount: db.subjects.length };
  }
  if (method === 'GET' && pathname === '/sync/subjects-template') {
    return { schemaVersion: 1, subjects: summarizeTemplates() };
  }
  if (method === 'POST' && pathname === '/sync/seed-subjects') {
    return mutateDemoDatabase((db) => {
      const onlyIds = Array.isArray(b.subjectIds)
        ? b.subjectIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : undefined;
      const merged = mergeSubjectTemplate(db.subjects, getDemoTemplateSubjects(), onlyIds);
      const today = getDemoTodayLocal(db.settings.timezoneOffset);
      ensureTimetableInitialized(db, today, 14);
      recalculateFutureOnly(db, today, 13);
      return {
        addedSubjects: merged.addedSubjects,
        skippedSubjects: merged.skippedSubjects,
        totalSubjects: db.subjects.length,
      };
    });
  }

  if (method === 'GET' && pathname === '/sync/backups') {
    return { backups: [] };
  }
  if (method === 'POST' && pathname === '/sync/backup') {
    throw new DemoHttpError('Disk backups are only available in local installs. Use Export JSON instead.', 400);
  }
  if (method === 'POST' && pathname === '/sync/restore') {
    if (!b.data || typeof b.data !== 'object' || Array.isArray(b.data)) {
      throw new DemoHttpError(
        'Disk backup restore is only available in local installs. Select a .json backup file to import.',
        400,
      );
    }
    try {
      const next = restoreDemoDatabase(b.data);
      const today = getDemoTodayLocal(next.settings.timezoneOffset);
      const { changed } = ensureTimetableInitialized(next, today, 14);
      if (changed) {
        restoreDemoDatabase(next);
      }
      return {
        restored: true,
        isDemo: next.meta.isDemo,
        subjectsCount: next.subjects.length,
        revisionsCount: next.revisions.length,
      };
    } catch (err) {
      throw new DemoHttpError(err instanceof Error ? err.message : 'Restore failed.', 400);
    }
  }
  if (method === 'GET' && pathname === '/sync/export-json') {
    return JSON.stringify(getDemoDatabase(), null, 2);
  }
  if ((method === 'GET' || method === 'POST') && pathname === '/sync/export-csv') {
    const db = getDemoDatabase();
    const today = getDemoTodayLocal(db.settings.timezoneOffset);
    const scope = String(
      (method === 'POST' ? b.scope : query.get('scope')) || 'all',
    );
    return buildExportCsv(db, scope, today).content;
  }

  return NOT_HANDLED;
}
