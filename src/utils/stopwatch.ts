// Persistent per-block stopwatch state backed by localStorage.
// Uses wall-clock timestamp deltas so running timers survive drawer close & page reload.

interface StoredStopwatch {
  accumulatedSeconds: number;
  startedAtMs: number | null;
  updatedAtMs?: number;
  dismissedFromBar?: boolean;
  seededFromActualMinutes?: number;
}

const PREFIX = 'gcc-stopwatch:';
export const STOPWATCH_EVENT = 'gcc-stopwatch-change';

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
    const updatedAtMs =
      typeof parsed.updatedAtMs === 'number' && Number.isFinite(parsed.updatedAtMs)
        ? parsed.updatedAtMs
        : undefined;
    const dismissedFromBar = Boolean(parsed.dismissedFromBar);
    return { accumulatedSeconds, startedAtMs, updatedAtMs, dismissedFromBar, seededFromActualMinutes };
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
  // what we last seeded, adopt it so stopwatch time and actual time stay identical.
  if (
    syncedActualMinutes !== undefined &&
    syncedActualMinutes > 0 &&
    stored?.seededFromActualMinutes !== syncedActualMinutes
  ) {
    const seconds = Math.round(syncedActualMinutes * 60);
    writeRaw(blockId, {
      accumulatedSeconds: seconds,
      startedAtMs: null,
      seededFromActualMinutes: syncedActualMinutes,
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
    seededFromActualMinutes: existing?.seededFromActualMinutes,
  });
}

export function pauseStopwatch(
  blockId: string,
  currentElapsedSeconds: number,
  seededFromActualMinutes?: number,
): void {
  const existing = readRaw(blockId);
  const isCompletedSeed = seededFromActualMinutes !== undefined;
  writeRaw(blockId, {
    accumulatedSeconds: Math.max(0, Math.floor(currentElapsedSeconds)),
    startedAtMs: null,
    updatedAtMs: Date.now(),
    dismissedFromBar: isCompletedSeed ? true : false,
    seededFromActualMinutes: seededFromActualMinutes ?? existing?.seededFromActualMinutes,
  });
}

export function resetStopwatch(blockId: string, seededFromActualMinutes?: number): void {
  writeRaw(blockId, {
    accumulatedSeconds: 0,
    startedAtMs: null,
    updatedAtMs: Date.now(),
    dismissedFromBar: true,
    seededFromActualMinutes,
  });
}
