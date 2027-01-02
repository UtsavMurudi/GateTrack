import type { AppDatabase, Subject } from '@shared/types';
import { toLocalDateString } from '@shared/services/dateUtils';
import {
  buildEffortSummary,
  createDefaultSettings as createDemoDefaultSettings,
  createEmptyDatabase,
} from '@shared/services/dbDefaults';
import { buildDemoWorkspace } from '@shared/fixtures/demoWorkspace';
import subjectsTemplateJson from '@shared/fixtures/subjectsTemplate.json';
import { readStringPref, tryWriteStringPref } from '@/utils/theme';
import { DEFAULT_MASTERY_WEIGHTS } from '@shared/services/mastery';
import { isValidIsoDate } from '@shared/services/validation';

export { buildEffortSummary, createDemoDefaultSettings };

export const DEMO_STORAGE_KEY = 'gcc-demo-db:v1';

const templateSubjects = (subjectsTemplateJson as unknown as { subjects: Subject[] }).subjects;

let memoryDb: AppDatabase | null = null;
let lastSaveError: string | null = null;
const saveErrorListeners = new Set<(error: string | null) => void>();

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function notifySaveError(error: string | null): void {
  for (const listener of saveErrorListeners) {
    try {
      listener(error);
    } catch {
      // Listener errors must not break demo storage flow
    }
  }
}

export function getLastDemoSaveError(): string | null {
  return lastSaveError;
}

export function clearLastDemoSaveError(): void {
  if (lastSaveError !== null) {
    lastSaveError = null;
    notifySaveError(null);
  }
}

export function onDemoSaveError(listener: (error: string | null) => void): () => void {
  saveErrorListeners.add(listener);
  return () => {
    saveErrorListeners.delete(listener);
  };
}

export function getDemoTemplateSubjects(): Subject[] {
  return structuredClone(templateSubjects);
}

export function getDemoTodayLocal(tzOffset = '+0530'): string {
  return toLocalDateString(new Date().toISOString(), tzOffset);
}

export function createDemoEmptyDatabase(tzOffset = '+0530'): AppDatabase {
  return createEmptyDatabase(tzOffset, { isDemo: true, setupDismissed: true });
}

function isValidSubjectArray(subjects: unknown): boolean {
  if (!Array.isArray(subjects)) return false;
  for (const rawSubj of subjects) {
    if (!isPlainRecord(rawSubj)) return false;
    if (typeof rawSubj.id !== 'string' || typeof rawSubj.name !== 'string') return false;
    if (!Array.isArray(rawSubj.chapters) || !Array.isArray(rawSubj.dpps)) return false;
    if (rawSubj.pyqLogs !== undefined) {
      if (!Array.isArray(rawSubj.pyqLogs)) return false;
      for (const log of rawSubj.pyqLogs) {
        if (!isPlainRecord(log)) return false;
      }
    }
    for (const rawDpp of rawSubj.dpps) {
      if (!isPlainRecord(rawDpp)) return false;
    }
    for (const rawCh of rawSubj.chapters) {
      if (!isPlainRecord(rawCh)) return false;
      if (typeof rawCh.id !== 'string' || !Array.isArray(rawCh.lectures)) return false;
      for (const rawLec of rawCh.lectures) {
        if (!isPlainRecord(rawLec) || typeof rawLec.id !== 'string') return false;
      }
    }
  }
  return true;
}

function isValidMasteryWeights(weights: unknown): boolean {
  if (weights === undefined) return true;
  if (!isPlainRecord(weights)) return false;
  return (
    typeof weights.lectures === 'number' &&
    Number.isFinite(weights.lectures) &&
    typeof weights.dpps === 'number' &&
    Number.isFinite(weights.dpps) &&
    typeof weights.pyqs === 'number' &&
    Number.isFinite(weights.pyqs)
  );
}

export function isValidDemoDatabase(parsed: unknown): parsed is AppDatabase {
  if (!isPlainRecord(parsed)) return false;
  if (!isValidSubjectArray(parsed.subjects)) return false;
  if (!Array.isArray(parsed.revisions)) return false;
  for (const rev of parsed.revisions) {
    if (
      !isPlainRecord(rev) ||
      typeof rev.id !== 'string' ||
      !rev.id.trim() ||
      typeof rev.chapterTitle !== 'string' ||
      !rev.chapterTitle.trim() ||
      !isValidIsoDate(rev.lastRevisedDate)
    ) {
      return false;
    }
  }
  if (parsed.studySessions !== undefined) {
    if (!Array.isArray(parsed.studySessions)) return false;
    for (const sess of parsed.studySessions) {
      if (
        !isPlainRecord(sess) ||
        typeof sess.id !== 'string' ||
        !sess.id.trim() ||
        typeof sess.startTime !== 'string' ||
        typeof sess.endTime !== 'string' ||
        !Number.isFinite(Date.parse(sess.startTime)) ||
        !Number.isFinite(Date.parse(sess.endTime))
      ) {
        return false;
      }
    }
  }
  if (!isPlainRecord(parsed.timetable)) return false;
  if (!isPlainRecord(parsed.settings)) return false;
  if (!isValidMasteryWeights(parsed.settings.masteryWeights)) return false;
  if (!isPlainRecord(parsed.meta)) return false;
  if (!Array.isArray(parsed.meta.paceHistory)) return false;
  return true;
}

function normalizeDemoDatabaseInPlace(db: AppDatabase): AppDatabase {
  if (!db.settings.masteryWeights) {
    db.settings.masteryWeights = { ...DEFAULT_MASTERY_WEIGHTS };
  }
  for (const subj of db.subjects) {
    if (!Array.isArray(subj.pyqLogs)) subj.pyqLogs = [];
  }
  if (!Array.isArray(db.studySessions)) {
    db.studySessions = [];
  }
  return db;
}

export function saveDemoDatabase(db: AppDatabase): boolean {
  memoryDb = db;
  const result = tryWriteStringPref(DEMO_STORAGE_KEY, JSON.stringify(db));
  if (!result.ok) {
    const message = result.error ?? 'Failed to save demo database to localStorage.';
    lastSaveError = message;
    console.warn(`[GateTrack demo] Failed to persist demo database: ${message}`);
    notifySaveError(message);
    return false;
  }
  clearLastDemoSaveError();
  return true;
}

export function prepareRestoredDemoDatabase(payload: unknown): AppDatabase {
  if (!isValidDemoDatabase(payload)) {
    throw new Error(
      'Invalid GateTrack JSON backup file. Expected valid subjects, revisions, timetable, settings, and meta.',
    );
  }
  const cloned = structuredClone(payload) as AppDatabase & {
    ticktickCache?: { sessions?: Array<Record<string, unknown>> };
  };
  normalizeDemoDatabaseInPlace(cloned);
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
  return cloned;
}

export function restoreDemoDatabase(payload: unknown): AppDatabase {
  const cloned = prepareRestoredDemoDatabase(payload);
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
        memoryDb = normalizeDemoDatabaseInPlace(parsed);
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
