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

export function saveDemoDatabase(db: AppDatabase): void {
  memoryDb = db;
  writeStringPref(DEMO_STORAGE_KEY, JSON.stringify(db));
}

export function getDemoDatabase(): AppDatabase {
  if (memoryDb) return memoryDb;
  try {
    const raw = readStringPref(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppDatabase;
      if (
        parsed &&
        Array.isArray(parsed.subjects) &&
        Array.isArray(parsed.revisions) &&
        parsed.timetable &&
        typeof parsed.timetable === 'object' &&
        parsed.ticktickCache &&
        Array.isArray(parsed.ticktickCache.sessions) &&
        parsed.settings &&
        parsed.meta &&
        Array.isArray(parsed.meta.paceHistory)
      ) {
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

export function wipeDemoDatabase(): AppDatabase {
  const tz = memoryDb?.settings.timezoneOffset ?? '+0530';
  const fresh = createDemoEmptyDatabase(tz);
  fresh.meta.isDemo = false;
  saveDemoDatabase(fresh);
  return fresh;
}
