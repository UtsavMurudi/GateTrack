import type { BlockType, ScheduledBlock, StudySession } from '@shared/types';
import { api } from './api';

// Persistent per-block stopwatch state backed by localStorage.
// Uses wall-clock timestamp deltas so running timers survive drawer close & page reload.

export interface StopwatchSegment {
  startTime: string;
  endTime: string;
  durationSeconds: number;
}

interface StoredStopwatch {
  accumulatedSeconds: number;
  startedAtMs: number | null;
  updatedAtMs?: number;
  dismissedFromBar?: boolean;
  seededFromActualMinutes?: number;
  lastSyncedActualMinutes?: number;
}

const PREFIX = 'gcc-stopwatch:';
const PENDING_SESSIONS_KEY = 'gcc-pending-study-sessions';
const MAX_PENDING_SESSIONS = 100;
export const STOPWATCH_EVENT = 'gcc-stopwatch-change';
export const STUDY_SESSION_EVENT = 'gcc-study-session-recorded';
const MIN_RECORD_SECONDS = 60;

interface PendingStudySessionPayload {
  blockId?: string;
  subjectId?: string;
  subjectCode?: string;
  kind: BlockType;
  title: string;
  startTime: string;
  endTime: string;
}

function readPendingSessions(): PendingStudySessionPayload[] {
  try {
    const raw = window.localStorage.getItem(PENDING_SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingStudySessionPayload[]) : [];
  } catch {
    return [];
  }
}

function writePendingSessions(items: PendingStudySessionPayload[]): void {
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(PENDING_SESSIONS_KEY);
    } else {
      window.localStorage.setItem(
        PENDING_SESSIONS_KEY,
        JSON.stringify(items.slice(-MAX_PENDING_SESSIONS)),
      );
    }
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function enqueuePendingSession(payload: PendingStudySessionPayload): void {
  const items = readPendingSessions();
  const isDup = items.some(
    (item) =>
      item.startTime === payload.startTime &&
      item.endTime === payload.endTime &&
      item.blockId === payload.blockId &&
      item.title === payload.title,
  );
  if (!isDup) {
    items.push(payload);
    writePendingSessions(items);
  }
}

function emitStudySessionRecorded(session: StudySession, exceedsSixHours: boolean): void {
  try {
    window.dispatchEvent(
      new CustomEvent(STUDY_SESSION_EVENT, {
        detail: { session, exceedsSixHours },
      }),
    );
  } catch {
    // Ignore in non-DOM environments
  }
}

let flushInFlight = false;

function pendingSessionKey(payload: PendingStudySessionPayload): string {
  return JSON.stringify([payload.blockId ?? '', payload.title, payload.startTime, payload.endTime]);
}

export async function flushPendingStudySessions(): Promise<number> {
  if (flushInFlight) return 0;
  const pending = readPendingSessions();
  if (pending.length === 0) return 0;

  flushInFlight = true;
  let flushed = 0;
  try {
    const removeKeys = new Set<string>();
    for (let i = 0; i < pending.length; i += 1) {
      const payload = pending[i];
      const key = pendingSessionKey(payload);
      try {
        const res = await api.post<{ session: StudySession; exceedsSixHours: boolean }>(
          '/ticktick/study-sessions',
          payload,
        );
        flushed += 1;
        removeKeys.add(key);
        emitStudySessionRecorded(res.session, res.exceedsSixHours);
      } catch (err) {
        const status =
          err && typeof err === 'object' && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : 0;
        // Drop permanent 4xx payloads (except 408 timeout) so they cannot block the queue; retry network/408/5xx later.
        if (status >= 400 && status < 500 && status !== 408) {
          removeKeys.add(key);
          continue;
        }
        break;
      }
    }
    if (removeKeys.size > 0) {
      const current = readPendingSessions();
      writePendingSessions(current.filter((item) => !removeKeys.has(pendingSessionKey(item))));
    }
    return flushed;
  } finally {
    flushInFlight = false;
  }
}

function notifyStopwatchChange(): void {
  try {
    window.dispatchEvent(new CustomEvent(STOPWATCH_EVENT));
  } catch {
    // Ignore in non-DOM environments
  }
}

function storageKey(blockId: string): string {
  return `${PREFIX}${blockId}`;
}

function readRaw(blockId: string): StoredStopwatch | null {
  try {
    const raw = window.localStorage.getItem(storageKey(blockId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredStopwatch>;
    const accumulatedSeconds =
      typeof parsed.accumulatedSeconds === 'number' && Number.isFinite(parsed.accumulatedSeconds)
        ? Math.max(0, Math.floor(parsed.accumulatedSeconds))
        : 0;
    const startedAtMs =
      typeof parsed.startedAtMs === 'number' && Number.isFinite(parsed.startedAtMs)
        ? parsed.startedAtMs
        : null;
    const seededFromActualMinutes =
      typeof parsed.seededFromActualMinutes === 'number' &&
      Number.isFinite(parsed.seededFromActualMinutes)
        ? parsed.seededFromActualMinutes
        : undefined;
    const lastSyncedActualMinutes =
      typeof parsed.lastSyncedActualMinutes === 'number' &&
      Number.isFinite(parsed.lastSyncedActualMinutes)
        ? parsed.lastSyncedActualMinutes
        : undefined;
    const updatedAtMs =
      typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
        ? parsed.updatedAtMs
        : undefined;
    const dismissedFromBar = Boolean(parsed.dismissedFromBar);
    return {
      accumulatedSeconds,
      startedAtMs,
      updatedAtMs,
      dismissedFromBar,
      seededFromActualMinutes,
      lastSyncedActualMinutes,
    };
  } catch {
    return null;
  }
}

function writeRaw(blockId: string, state: StoredStopwatch): void {
  try {
    window.localStorage.setItem(storageKey(blockId), JSON.stringify(state));
    notifyStopwatchChange();
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export interface ActiveStopwatch {
  blockId: string;
  elapsedSeconds: number;
  running: boolean;
}

export function listActiveStopwatches(): ActiveStopwatch[] {
  const running: Array<ActiveStopwatch & { sortKey: number }> = [];
  const paused: Array<ActiveStopwatch & { sortKey: number }> = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(PREFIX)) continue;
      const blockId = key.slice(PREFIX.length);
      const raw = readRaw(blockId);
      if (!raw) continue;
      if (raw.startedAtMs !== null && raw.startedAtMs !== undefined) {
        const delta = Math.max(0, Math.floor((Date.now() - raw.startedAtMs) / 1000));
        running.push({
          blockId,
          elapsedSeconds: raw.accumulatedSeconds + delta,
          running: true,
          sortKey: raw.startedAtMs,
        });
      } else if (
        raw.accumulatedSeconds > 0 &&
        !raw.dismissedFromBar &&
        raw.seededFromActualMinutes === undefined
      ) {
        paused.push({
          blockId,
          elapsedSeconds: raw.accumulatedSeconds,
          running: false,
          sortKey: raw.updatedAtMs ?? 0,
        });
      }
    }
  } catch {
    // Ignore storage access errors
  }
  running.sort((a, b) => b.sortKey - a.sortKey);
  paused.sort((a, b) => b.sortKey - a.sortKey);
  return [...running, ...paused].map(({ blockId, elapsedSeconds, running: isRunning }) => ({
    blockId,
    elapsedSeconds,
    running: isRunning,
  }));
}

export function dismissStopwatchFromBar(blockId: string): void {
  const existing = readRaw(blockId);
  if (!existing) return;
  writeRaw(blockId, {
    ...existing,
    startedAtMs: null,
    dismissedFromBar: true,
    updatedAtMs: Date.now(),
  });
}

export function elapsedToActualMinutes(elapsedSeconds: number): number | undefined {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  if (safe <= 0) return undefined;
  return Math.max(1, Math.round(safe / 60));
}

export function readStopwatch(
  blockId: string,
  syncedActualMinutes?: number,
): { elapsedSeconds: number; running: boolean } {
  const stored = readRaw(blockId);

  if (stored?.startedAtMs !== null && stored?.startedAtMs !== undefined) {
    const delta = Math.max(0, Math.floor((Date.now() - stored.startedAtMs) / 1000));
    return {
      elapsedSeconds: stored.accumulatedSeconds + delta,
      running: true,
    };
  }

  // If the block is completed with a server actualMinutes value that differs from
  // what we last adopted (without overwriting manual post-seed timer runs), adopt it
  // so stopwatch time and actual time stay identical.
  if (
    syncedActualMinutes !== undefined &&
    syncedActualMinutes > 0 &&
    stored?.seededFromActualMinutes !== syncedActualMinutes &&
    stored?.lastSyncedActualMinutes !== syncedActualMinutes
  ) {
    const seconds = Math.round(syncedActualMinutes * 60);
    writeRaw(blockId, {
      accumulatedSeconds: seconds,
      startedAtMs: null,
      updatedAtMs: Date.now(),
      dismissedFromBar: true,
      seededFromActualMinutes: syncedActualMinutes,
      lastSyncedActualMinutes: syncedActualMinutes,
    });
    return { elapsedSeconds: seconds, running: false };
  }

  return {
    elapsedSeconds: stored?.accumulatedSeconds ?? 0,
    running: false,
  };
}

export function startStopwatch(blockId: string, currentElapsedSeconds: number): void {
  const existing = readRaw(blockId);
  const now = Date.now();
  writeRaw(blockId, {
    accumulatedSeconds: Math.max(0, Math.floor(currentElapsedSeconds)),
    startedAtMs: now,
    updatedAtMs: now,
    dismissedFromBar: false,
    seededFromActualMinutes: undefined,
    lastSyncedActualMinutes:
      existing?.lastSyncedActualMinutes ?? existing?.seededFromActualMinutes,
  });
}

export function pauseStopwatch(
  blockId: string,
  currentElapsedSeconds: number,
  seededFromActualMinutes?: number,
): StopwatchSegment | null {
  const existing = readRaw(blockId);
  const now = Date.now();
  let segment: StopwatchSegment | null = null;
  if (existing?.startedAtMs !== null && existing?.startedAtMs !== undefined) {
    const durationSeconds = Math.floor((now - existing.startedAtMs) / 1000);
    if (durationSeconds >= MIN_RECORD_SECONDS) {
      segment = {
        startTime: new Date(existing.startedAtMs).toISOString(),
        endTime: new Date(now).toISOString(),
        durationSeconds,
      };
    }
  }
  const isCompletedSeed = seededFromActualMinutes !== undefined;
  writeRaw(blockId, {
    accumulatedSeconds: Math.max(0, Math.floor(currentElapsedSeconds)),
    startedAtMs: null,
    updatedAtMs: now,
    dismissedFromBar: isCompletedSeed,
    seededFromActualMinutes: isCompletedSeed ? seededFromActualMinutes : undefined,
    lastSyncedActualMinutes: isCompletedSeed
      ? seededFromActualMinutes
      : existing?.lastSyncedActualMinutes ?? existing?.seededFromActualMinutes,
  });
  return segment;
}

export async function recordStudySegment(
  block: Pick<ScheduledBlock, 'id' | 'subjectId' | 'subjectCode' | 'type' | 'title'> | { id: string; subjectId?: string; subjectCode?: string; type?: BlockType; title?: string },
  segment: StopwatchSegment,
): Promise<void> {
  if (segment.durationSeconds < MIN_RECORD_SECONDS) return;
  const payload: PendingStudySessionPayload = {
    blockId: block.id,
    subjectId: block.subjectId,
    subjectCode: block.subjectCode,
    kind: block.type ?? 'lecture',
    title: block.title ?? 'Study Session',
    startTime: segment.startTime,
    endTime: segment.endTime,
  };
  try {
    const res = await api.post<{ session: StudySession; exceedsSixHours: boolean }>(
      '/ticktick/study-sessions',
      payload,
    );
    emitStudySessionRecorded(res.session, res.exceedsSixHours);
    void flushPendingStudySessions();
  } catch (err) {
    const status =
      err && typeof err === 'object' && 'status' in err
        ? Number((err as { status?: unknown }).status)
        : 0;
    // Queue network/408/5xx failures so offline, timed-out, or restarting-server pauses are never lost.
    if (status === 0 || status === 408 || status >= 500) {
      enqueuePendingSession(payload);
    }
  }
}

export function resetStopwatch(blockId: string, seededFromActualMinutes?: number): void {
  writeRaw(blockId, {
    accumulatedSeconds: 0,
    startedAtMs: null,
    updatedAtMs: Date.now(),
    dismissedFromBar: true,
    seededFromActualMinutes,
    lastSyncedActualMinutes: seededFromActualMinutes,
  });
}
