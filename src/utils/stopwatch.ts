import type { BlockType, ScheduledBlock, StudySession } from '@shared/types';
import { api } from './api';

// Persistent per-block & freeform stopwatch state backed by localStorage.
// Uses wall-clock timestamp deltas so running timers survive drawer close & page reload.

export interface StopwatchSegment {
  startTime: string;
  endTime: string;
  durationSeconds: number;
}

export interface StopwatchMeta {
  title: string;
  subjectId?: string;
  subjectCode?: string;
  kind: BlockType;
  isFreeform?: boolean;
}

interface StoredStopwatch {
  accumulatedSeconds: number;
  startedAtMs: number | null;
  updatedAtMs?: number;
  dismissedFromBar?: boolean;
  seededFromActualMinutes?: number;
  lastSyncedActualMinutes?: number;
  meta?: StopwatchMeta;
}

const PREFIX = 'gcc-stopwatch:';
const FREEFORM_PREFIX = 'freeform-';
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

export interface AutoPausedStopwatch {
  blockId: string;
  meta?: StopwatchMeta;
  segment: StopwatchSegment | null;
}

export function isFreeformStopwatchId(blockId: string): boolean {
  return blockId.startsWith(FREEFORM_PREFIX);
}

export function createFreeformStopwatchId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${FREEFORM_PREFIX}${crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // Fallback below
  }
  return `${FREEFORM_PREFIX}${Date.now().toString(36)}`;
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

export type StudySegmentSaveResult =
  | { status: 'saved'; session: StudySession; exceedsSixHours: boolean; droppedSubject?: boolean }
  | { status: 'queued' }
  | { status: 'skipped' }
  | { status: 'failed'; httpStatus: number; message: string };

function getHttpStatus(err: unknown): number {
  return err && typeof err === 'object' && 'status' in err
    ? Number((err as { status?: unknown }).status)
    : 0;
}

async function postStudySessionWithSubjectFallback(
  payload: PendingStudySessionPayload,
): Promise<{ session: StudySession; exceedsSixHours: boolean; droppedSubject?: boolean }> {
  try {
    const res = await api.post<{ session: StudySession; exceedsSixHours: boolean }>(
      '/study/sessions',
      payload,
    );
    return { ...res, droppedSubject: false };
  } catch (err) {
    // If the tagged subject was deleted or replaced, retry once without subject metadata so study time is preserved.
    if (getHttpStatus(err) === 404 && payload.subjectId) {
      const { subjectId: _subjectId, subjectCode: _subjectCode, ...withoutSubject } = payload;
      const res = await api.post<{ session: StudySession; exceedsSixHours: boolean }>(
        '/study/sessions',
        withoutSubject,
      );
      return { ...res, droppedSubject: true };
    }
    throw err;
  }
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
        const res = await postStudySessionWithSubjectFallback(payload);
        flushed += 1;
        removeKeys.add(key);
        emitStudySessionRecorded(res.session, res.exceedsSixHours);
      } catch (err) {
        const status = getHttpStatus(err);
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

function sanitizeMeta(raw: unknown): StopwatchMeta | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const m = raw as Partial<StopwatchMeta>;
  const validKinds: BlockType[] = ['lecture', 'dpp', 'pyq', 'revision', 'test'];
  const title = typeof m.title === 'string' && m.title.trim() ? m.title.trim().slice(0, 160) : '';
  if (!title) return undefined;
  return {
    title,
    subjectId: typeof m.subjectId === 'string' && m.subjectId.trim() ? m.subjectId.trim() : undefined,
    subjectCode: typeof m.subjectCode === 'string' && m.subjectCode.trim() ? m.subjectCode.trim() : undefined,
    kind: m.kind && validKinds.includes(m.kind) ? m.kind : 'lecture',
    isFreeform: Boolean(m.isFreeform),
  };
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
    const meta = sanitizeMeta(parsed.meta);
    return {
      accumulatedSeconds,
      startedAtMs,
      updatedAtMs,
      dismissedFromBar,
      seededFromActualMinutes,
      lastSyncedActualMinutes,
      meta,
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
  meta?: StopwatchMeta;
  isFreeform: boolean;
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
      const isFreeform = isFreeformStopwatchId(blockId) || Boolean(raw.meta?.isFreeform);
      if (raw.startedAtMs !== null && raw.startedAtMs !== undefined) {
        const delta = Math.max(0, Math.floor((Date.now() - raw.startedAtMs) / 1000));
        running.push({
          blockId,
          elapsedSeconds: raw.accumulatedSeconds + delta,
          running: true,
          meta: raw.meta,
          isFreeform,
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
          meta: raw.meta,
          isFreeform,
          sortKey: raw.updatedAtMs ?? 0,
        });
      }
    }
  } catch {
    // Ignore storage access errors
  }
  running.sort((a, b) => b.sortKey - a.sortKey);
  paused.sort((a, b) => b.sortKey - a.sortKey);
  return [...running, ...paused].map(
    ({ blockId, elapsedSeconds, running: isRunning, meta, isFreeform }) => ({
      blockId,
      elapsedSeconds,
      running: isRunning,
      meta,
      isFreeform,
    }),
  );
}

export function readStopwatchMeta(blockId: string): StopwatchMeta | undefined {
  return readRaw(blockId)?.meta;
}

export function updateStopwatchMeta(blockId: string, meta: StopwatchMeta): void {
  const existing = readRaw(blockId);
  if (!existing) {
    writeRaw(blockId, {
      accumulatedSeconds: 0,
      startedAtMs: null,
      updatedAtMs: Date.now(),
      dismissedFromBar: true,
      meta: sanitizeMeta(meta),
    });
    return;
  }
  writeRaw(blockId, {
    ...existing,
    meta: sanitizeMeta(meta),
    updatedAtMs: Date.now(),
  });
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

export function removeStopwatch(blockId: string): void {
  try {
    window.localStorage.removeItem(storageKey(blockId));
    notifyStopwatchChange();
  } catch {
    // Ignore storage errors
  }
}

export function elapsedToActualMinutes(elapsedSeconds: number): number | undefined {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  if (safe <= 0) return undefined;
  return Math.max(1, Math.round(safe / 60));
}

export function readStopwatch(
  blockId: string,
  syncedActualMinutes?: number,
): { elapsedSeconds: number; running: boolean; meta?: StopwatchMeta } {
  const stored = readRaw(blockId);

  if (stored?.startedAtMs !== null && stored?.startedAtMs !== undefined) {
    const delta = Math.max(0, Math.floor((Date.now() - stored.startedAtMs) / 1000));
    return {
      elapsedSeconds: stored.accumulatedSeconds + delta,
      running: true,
      meta: stored.meta,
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
      meta: stored?.meta,
    });
    return { elapsedSeconds: seconds, running: false, meta: stored?.meta };
  }

  return {
    elapsedSeconds: stored?.accumulatedSeconds ?? 0,
    running: false,
    meta: stored?.meta,
  };
}

/**
 * Starts a stopwatch and enforces the single-active-timer rule by automatically
 * pausing any other currently running timer and returning its recordable segment.
 */
export function startStopwatch(
  blockId: string,
  currentElapsedSeconds: number,
  meta?: StopwatchMeta,
): { autoPaused: AutoPausedStopwatch[] } {
  const autoPaused: AutoPausedStopwatch[] = [];
  const otherRunning = listActiveStopwatches().filter(
    (sw) => sw.running && sw.blockId !== blockId,
  );
  for (const sw of otherRunning) {
    const seg = pauseStopwatch(sw.blockId, sw.elapsedSeconds);
    autoPaused.push({
      blockId: sw.blockId,
      meta: sw.meta,
      segment: seg,
    });
  }

  const existing = readRaw(blockId);
  // If this blockId is already running in localStorage (e.g. started from another tab), preserve the live timer.
  if (existing?.startedAtMs !== null && existing?.startedAtMs !== undefined) {
    return { autoPaused };
  }

  const now = Date.now();
  const safeAccumulated = Math.max(
    existing?.accumulatedSeconds ?? 0,
    Math.max(0, Math.floor(currentElapsedSeconds)),
  );
  writeRaw(blockId, {
    accumulatedSeconds: safeAccumulated,
    startedAtMs: now,
    updatedAtMs: now,
    dismissedFromBar: false,
    seededFromActualMinutes: undefined,
    lastSyncedActualMinutes:
      existing?.lastSyncedActualMinutes ?? existing?.seededFromActualMinutes,
    meta: meta ? sanitizeMeta(meta) : existing?.meta,
  });

  return { autoPaused };
}

/**
 * Convenience helper for UI callers: starts a stopwatch exclusively and
 * immediately persists any auto-paused timer segments >= 60s.
 */
export function startExclusiveStopwatch(
  blockId: string,
  currentElapsedSeconds: number,
  meta?: StopwatchMeta,
): AutoPausedStopwatch[] {
  const { autoPaused } = startStopwatch(blockId, currentElapsedSeconds, meta);
  for (const prev of autoPaused) {
    if (!prev.segment) continue;
    const isFreeform = isFreeformStopwatchId(prev.blockId) || Boolean(prev.meta?.isFreeform);
    void recordStudySegment(
      {
        id: isFreeform ? undefined : prev.blockId,
        title: prev.meta?.title ?? 'Study Session',
        subjectId: prev.meta?.subjectId,
        subjectCode: prev.meta?.subjectCode,
        type: prev.meta?.kind ?? 'lecture',
      },
      prev.segment,
    );
  }
  return autoPaused;
}

export function pauseStopwatch(
  blockId: string,
  currentElapsedSeconds: number,
  seededFromActualMinutes?: number,
  meta?: StopwatchMeta,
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
    meta: meta ? sanitizeMeta(meta) : existing?.meta,
  });
  return segment;
}

export async function recordStudySegment(
  block:
    | Pick<ScheduledBlock, 'id' | 'subjectId' | 'subjectCode' | 'type' | 'title'>
    | { id?: string; subjectId?: string; subjectCode?: string; type?: BlockType; title?: string },
  segment: StopwatchSegment,
): Promise<StudySegmentSaveResult> {
  if (segment.durationSeconds < MIN_RECORD_SECONDS) return { status: 'skipped' };
  const cleanBlockId =
    block.id && !isFreeformStopwatchId(block.id) ? block.id : undefined;
  const payload: PendingStudySessionPayload = {
    ...(cleanBlockId ? { blockId: cleanBlockId } : {}),
    subjectId: block.subjectId,
    subjectCode: block.subjectCode,
    kind: block.type ?? 'lecture',
    title: block.title ?? 'Study Session',
    startTime: segment.startTime,
    endTime: segment.endTime,
  };
  try {
    const res = await postStudySessionWithSubjectFallback(payload);
    emitStudySessionRecorded(res.session, res.exceedsSixHours);
    void flushPendingStudySessions();
    return {
      status: 'saved',
      session: res.session,
      exceedsSixHours: res.exceedsSixHours,
      droppedSubject: res.droppedSubject,
    };
  } catch (err) {
    const status = getHttpStatus(err);
    // Queue network/408/5xx failures so offline, timed-out, or restarting-server pauses are never lost.
    if (status === 0 || status === 408 || status >= 500) {
      enqueuePendingSession(payload);
      return { status: 'queued' };
    }
    return {
      status: 'failed',
      httpStatus: status,
      message: err instanceof Error ? err.message : 'Study session was rejected by the server.',
    };
  }
}

export function resetStopwatch(blockId: string, seededFromActualMinutes?: number): void {
  const existing = readRaw(blockId);
  writeRaw(blockId, {
    accumulatedSeconds: 0,
    startedAtMs: null,
    updatedAtMs: Date.now(),
    dismissedFromBar: true,
    seededFromActualMinutes,
    lastSyncedActualMinutes: seededFromActualMinutes,
    meta: existing?.meta,
  });
}

/**
 * Syncs a block's stopwatch state to a manually saved custom duration.
 * If the block's stopwatch is currently running, optionally pauses and records
 * its elapsed segment (>= 60s) first so live study time is never silently dropped.
 * Keeps the pill dismissed from the top bar so later Mark Complete preserves the value.
 */
export function syncStopwatchActualMinutes(
  blockId: string,
  actualMinutes: number | null,
  meta?: StopwatchMeta,
  opts?: { preserveRunningSegment?: boolean },
): StopwatchSegment | null {
  let capturedSegment: StopwatchSegment | null = null;
  if (opts?.preserveRunningSegment !== false) {
    const current = readStopwatch(blockId);
    if (current.running) {
      capturedSegment = pauseStopwatch(blockId, current.elapsedSeconds, undefined, meta ?? current.meta);
    }
  }

  if (actualMinutes === null) {
    resetStopwatch(blockId);
    return capturedSegment;
  }
  const safeMinutes = Math.max(1, Math.round(actualMinutes));
  const existing = readRaw(blockId);
  writeRaw(blockId, {
    accumulatedSeconds: safeMinutes * 60,
    startedAtMs: null,
    updatedAtMs: Date.now(),
    dismissedFromBar: true,
    seededFromActualMinutes: safeMinutes,
    lastSyncedActualMinutes: safeMinutes,
    meta: meta ? sanitizeMeta(meta) : existing?.meta,
  });
  return capturedSegment;
}
