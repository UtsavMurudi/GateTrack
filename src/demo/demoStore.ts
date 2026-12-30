import type { AppDatabase, Subject } from '@shared/types';
import { toLocalDateString } from '@shared/services/dateUtils';
import {
  buildTickTickFocusResponse as buildDemoTickTickFocusResponse,
  createDefaultSettings as createDemoDefaultSettings,
  createEmptyDatabase,
} from '@shared/services/dbDefaults';
import { buildDemoWorkspace } from '@shared/fixtures/demoWorkspace';
import subjectsTemplateJson from '@shared/fixtures/subjectsTemplate.json';
import { readStringPref, writeStringPref } from '@/utils/theme';

export { buildDemoTickTickFocusResponse, createDemoDefaultSettings };

export const DEMO_STORAGE_KEY = 'gcc-demo-db:v1';

const templateSubjects = (subjectsTemplateJson as unknown as { subjects: Subject[] }).subjects;

let memoryDb: AppDatabase | null = null;

export function getDemoTemplateSubjects(): Subject[] {
  return structuredClone(templateSubjects);
}

export function getDemoTodayLocal(tzOffset = '+0530'): string {
  return toLocalDateString(new Date().toISOString(), tzOffset);
}

export function createDemoEmptyDatabase(tzOffset = '+0530'): AppDatabase {
  return createEmptyDatabase(tzOffset, { isDemo: true, setupDismissed: true });
}

export function isValidDemoDatabase(parsed: unknown): parsed is AppDatabase {
  if (!parsed || typeof parsed !== 'object') return false;
  const candidate = parsed as Partial<AppDatabase>;
  return Boolean(
    Array.isArray(candidate.subjects) &&
      Array.isArray(candidate.revisions) &&
      candidate.timetable &&
      typeof candidate.timetable === 'object' &&
      !Array.isArray(candidate.timetable) &&
      candidate.ticktickCache &&
      Array.isArray(candidate.ticktickCache.sessions) &&
      candidate.settings &&
      typeof candidate.settings === 'object' &&
      candidate.meta &&
      typeof candidate.meta === 'object' &&
      Array.isArray(candidate.meta.paceHistory),
  );
}

export function saveDemoDatabase(db: AppDatabase): void {
  memoryDb = db;
  writeStringPref(DEMO_STORAGE_KEY, JSON.stringify(db));
}

export function restoreDemoDatabase(payload: unknown): AppDatabase {
  if (!isValidDemoDatabase(payload)) {
    throw new Error('Invalid GateTrack JSON backup file. Expected subjects, revisions, timetable, settings, and meta.');
  }
  const cloned = structuredClone(payload);
  saveDemoDatabase(cloned);
  return cloned;
}

export function getDemoDatabase(): AppDatabase {
  if (memoryDb) return memoryDb;
  try {
    const raw = readStringPref(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isValidDemoDatabase(parsed)) {
        memoryDb = parsed;
        return memoryDb;
      }
    }
  } catch {
    // Corrupt entry — fall through to fresh demo workspace
  }
  return resetDemoDatabase();
}

export function mutateDemoDatabase<T>(fn: (db: AppDatabase) => T): T {
  const db = getDemoDatabase();
  const result = fn(db);
  saveDemoDatabase(db);
  return result;
}

export function resetDemoDatabase(): AppDatabase {
  return buildDemoWorkspace(
    createDemoEmptyDatabase,
    getDemoTodayLocal,
    saveDemoDatabase,
    templateSubjects,
  );
}

export function wipeDemoDatabase(options?: { setupDismissed?: boolean }): AppDatabase {
  const tz = memoryDb?.settings.timezoneOffset ?? '+0530';
  const fresh = createDemoEmptyDatabase(tz);
  fresh.meta.isDemo = false;
  fresh.meta.setupDismissed = options?.setupDismissed ?? false;
  delete fresh.meta.onboardingCompletedAt;
  saveDemoDatabase(fresh);
  return fresh;
}
