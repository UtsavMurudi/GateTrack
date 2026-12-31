import type { AppDatabase, Subject } from '@shared/types';
import { toLocalDateString } from '@shared/services/dateUtils';
import {
  buildEffortSummary,
  createDefaultSettings as createDemoDefaultSettings,
  createEmptyDatabase,
} from '@shared/services/dbDefaults';
import { buildDemoWorkspace } from '@shared/fixtures/demoWorkspace';
import subjectsTemplateJson from '@shared/fixtures/subjectsTemplate.json';
import { readStringPref, writeStringPref } from '@/utils/theme';

export { buildEffortSummary, createDemoDefaultSettings };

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
  const cloned = structuredClone(payload) as AppDatabase & {
    ticktickCache?: { sessions?: Array<Record<string, unknown>> };
  };
  const legacySessions = Array.isArray(cloned.ticktickCache?.sessions)
    ? cloned.ticktickCache.sessions
    : [];
  const studySessions = Array.isArray(cloned.studySessions) ? [...cloned.studySessions] : [];
  if (legacySessions.length > 0) {
    const validSubjectById = new Map(cloned.subjects.map((s) => [s.id, s]));
    const tz = cloned.settings.timezoneOffset || '+0530';
    for (const s of legacySessions) {
      if (!s || typeof s !== 'object' || s.type !== 1 || typeof s.id !== 'string' || !s.id.trim()) continue;
      const startMs = Date.parse(String(s.startTime ?? ''));
      const endMs = Date.parse(String(s.endTime ?? ''));
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) continue;
      const migratedId = `tt-mig-${s.id.trim()}`;
      const isDup = studySessions.some(
        (existing) =>
          existing.id === migratedId ||
          (Math.abs(Date.parse(existing.startTime) - startMs) < 1000 &&
            Math.abs(Date.parse(existing.endTime) - endMs) < 1000),
      );
      if (isDup) continue;
      const startIso = new Date(startMs).toISOString();
      const endIso = new Date(endMs).toISOString();
      const subj = typeof s.subjectId === 'string' ? validSubjectById.get(s.subjectId) : undefined;
      const rawMins = Number(s.durationMinutes);
      studySessions.push({
        id: migratedId,
        source: 'stopwatch',
        ...(subj ? { subjectId: subj.id, subjectCode: subj.code } : {}),
        kind: 'lecture',
        title: (String(s.taskTitle || s.title || 'TickTick Stopwatch').trim() || 'TickTick Stopwatch').slice(0, 160),
        startTime: startIso,
        endTime: endIso,
        durationMinutes: Math.max(
          1,
          Math.round(Number.isFinite(rawMins) && rawMins > 0 ? rawMins : (endMs - startMs) / 60_000),
        ),
        date: typeof s.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.date)
          ? s.date
          : toLocalDateString(startIso, tz),
      });
    }
  }
  cloned.studySessions = studySessions;
  delete cloned.ticktickCache;
  delete (cloned.settings as unknown as Record<string, unknown>).ticktickTaskSync;
  delete (cloned.meta as unknown as Record<string, unknown>).lastTickTickSyncAt;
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
