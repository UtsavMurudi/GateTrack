import { ensureTimetableInitialized, recalculateFutureOnly } from '@shared/services/scheduler';
import {
  applyValidatedSettingsPatch,
  validateSettingsPatch,
} from '@shared/services/validation';
import { buildExportCsv } from '@shared/services/spacedRepetition';
import { mergeSubjectTemplate } from '@shared/services/subjectMatch';
import {
  getDemoDatabase,
  getDemoTemplateSubjects,
  getDemoTodayLocal,
  mutateDemoDatabase,
  prepareRestoredDemoDatabase,
  resetDemoDatabase,
  saveDemoDatabase,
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
    const validated = validateSettingsPatch(b, getDemoDatabase().settings);
    if (!validated.ok) {
      throw new DemoHttpError(validated.error, 400);
    }

    return mutateDemoDatabase((db) => {
      const shouldRecalcFuture = applyValidatedSettingsPatch(db, validated.patch, getDemoTodayLocal);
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
    const onlyIds = Array.isArray(b.subjectIds)
      ? b.subjectIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : undefined;
    if (onlyIds !== undefined && onlyIds.length === 0) {
      const db = getDemoDatabase();
      return {
        addedSubjects: 0,
        skippedSubjects: 0,
        totalSubjects: db.subjects.length,
      };
    }
    return mutateDemoDatabase((db) => {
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
      const next = prepareRestoredDemoDatabase(b.data);
      const today = getDemoTodayLocal(next.settings.timezoneOffset);
      ensureTimetableInitialized(next, today, 14);
      saveDemoDatabase(next);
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
