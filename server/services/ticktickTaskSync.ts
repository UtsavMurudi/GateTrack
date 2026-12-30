import { createHash } from 'node:crypto';
import type {
  AppDatabase,
  BlockType,
  ScheduledBlock,
  TickTickTaskLink,
  TickTickTaskSyncResult,
} from '../types.js';
import { getDatabase, getDbEpoch, getTodayLocal, mutateDatabase } from '../store.js';
import { addDays, diffDays } from './dateUtils.js';
import { blockIdentityKey } from './schedulerBlocks.js';
import {
  completeTickTickTask,
  createTickTickTask,
  deleteTickTickTask,
  formatTickTickTimestamp,
  normalizeOffset,
  offsetToMinutes,
  readTickTickToken,
  TickTickNotFoundError,
  type TickTickFetchDeps,
  type TickTickTaskPayload,
  updateTickTickTask,
} from './ticktick.js';

const BLOCK_TYPE_LABELS: Record<BlockType, string> = {
  lecture: 'Lecture',
  dpp: 'DPP',
  pyq: 'PYQ',
  revision: 'Revision',
  test: 'Test',
};

const COMPLETED_LINK_RETENTION_DAYS = 30;
const DEBOUNCE_MS = 1500;
const CONCURRENCY = 4;

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let syncQueue: Promise<void> = Promise.resolve();
let pendingRerun = false;
let inFlightBackground = false;
let lastTaskSyncError: string | undefined;

function cancelDebounceTimer(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

function enqueueSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = syncQueue.then(fn, fn);
  syncQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function getLastTaskSyncError(): string | undefined {
  return lastTaskSyncError;
}

export function resetTickTickTaskSyncState(): void {
  cancelDebounceTimer();
  syncQueue = Promise.resolve();
  pendingRerun = false;
  inFlightBackground = false;
  lastTaskSyncError = undefined;
}

function sanitizeTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '')
    .slice(0, 32);
}

function resolveMatchingIanaTimeZone(tzOffset: string, date?: string): string | undefined {
  try {
    const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!candidate) return undefined;
    // Compare the system IANA zone's offset at the scheduled date (noon UTC)
    // rather than "now" so horizons crossing a DST transition stay consistent.
    const sample =
      date && /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? new Date(`${date}T12:00:00Z`)
        : new Date();
    const refDate = Number.isNaN(sample.getTime()) ? new Date() : sample;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: candidate,
      timeZoneName: 'longOffset',
    }).formatToParts(refDate);
    const tzName = parts.find((p) => p.type === 'timeZoneName')?.value ?? '';
    const m = tzName.match(/GMT([+-]\d{2}):?(\d{2})?/i);
    const sysOffset =
      tzName === 'GMT' || tzName === 'UTC'
        ? '+0000'
        : m
          ? `${m[1]}${m[2] ?? '00'}`
          : '';
    if (sysOffset && offsetToMinutes(sysOffset) === offsetToMinutes(tzOffset)) {
      return candidate;
    }
  } catch {
    // Fallback to omitting timeZone so explicit numeric offset governs
  }
  return undefined;
}

export function mapBlockToTickTickPayload(
  block: ScheduledBlock,
  date: string,
  tzOffset: string,
  projectId?: string,
): { payload: TickTickTaskPayload; contentFingerprint: string } {
  const offset = normalizeOffset(tzOffset);
  const title = `${block.subjectCode} · ${block.title}`.slice(0, 200);
  const typeLabel = BLOCK_TYPE_LABELS[block.type] ?? block.type;
  const lines = [
    block.adjustedMinutes !== block.plannedMinutes
      ? `Type: ${typeLabel} · Planned: ${block.plannedMinutes}m (pace-adj: ${block.adjustedMinutes}m)`
      : `Type: ${typeLabel} · Planned: ${block.plannedMinutes}m`,
  ];
  if (block.meta && block.meta.trim()) {
    lines.push(`Context: ${block.meta.trim()}`);
  }
  lines.push('Managed by GateTrack — edit schedule inside GateTrack.');
  const content = lines.join('\n');

  const tagSet = new Set<string>();
  for (const rawTag of [block.subjectCode, block.type, 'gatetrack']) {
    const cleaned = sanitizeTag(rawTag);
    if (cleaned) tagSet.add(cleaned);
  }
  const tags = [...tagSet];

  const startDate = formatTickTickTimestamp(date, '00:00:00', offset);
  const dueDate = formatTickTickTimestamp(date, '00:00:00', offset);
  const timeZone = resolveMatchingIanaTimeZone(offset, date);

  const payload: TickTickTaskPayload = {
    ...(projectId ? { projectId } : {}),
    title,
    content,
    startDate,
    dueDate,
    isAllDay: true,
    ...(timeZone ? { timeZone } : {}),
    tags,
    priority: 0, // Locked decision: priority None (0) for all synced tasks
  };

  const targetScope = projectId ?? 'inbox';
  const digest = createHash('sha256')
    .update(
      [
        targetScope,
        date,
        title,
        content,
        block.status,
        '0',
        tags.join(','),
      ].join('|'),
    )
    .digest('hex')
    .slice(0, 20);

  return { payload, contentFingerprint: digest };
}

interface DesiredBlockEntry {
  identityKey: string;
  date: string;
  block: ScheduledBlock;
  payload: TickTickTaskPayload;
  fingerprint: string;
}

export function collectDesiredBlocks(
  db: AppDatabase,
  today: string,
  horizonDays: 1 | 7 | 14,
  includeSkipped: boolean,
  targetProjectId?: string,
): Map<string, DesiredBlockEntry> {
  const desired = new Map<string, DesiredBlockEntry>();
  const tzOffset = normalizeOffset(db.settings.timezoneOffset);

  for (let i = 0; i < horizonDays; i += 1) {
    const date = addDays(today, i);
    const plan = Object.hasOwn(db.timetable, date) ? db.timetable[date] : undefined;
    if (!plan || !Array.isArray(plan.blocks)) continue;

    for (const block of plan.blocks) {
      if (block.status === 'skipped' && !includeSkipped) continue;
      const identityKey = blockIdentityKey(block);
      const existing = desired.get(identityKey);
      if (existing) {
        // Prefer completed state over pending when the same entity appears twice.
        if (existing.block.status === 'completed' || block.status !== 'completed') {
          continue;
        }
      }
      const { payload, contentFingerprint } = mapBlockToTickTickPayload(
        block,
        date,
        tzOffset,
        targetProjectId,
      );
      desired.set(identityKey, {
        identityKey,
        date,
        block,
        payload,
        fingerprint: contentFingerprint,
      });
    }
  }

  return desired;
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    await Promise.all(batch.map(worker));
  }
}

export interface SyncTaskOptions {
  manual?: boolean;
  deps?: TickTickFetchDeps;
  nowIso?: string;
}

function emptyResult(reason: string, horizonDays: number, syncedAt: string, skipped = true): TickTickTaskSyncResult {
  return {
    ok: skipped,
    skipped,
    reason,
    created: 0,
    updated: 0,
    completed: 0,
    reopened: 0,
    deleted: 0,
    unchanged: 0,
    failed: 0,
    errors: [],
    syncedAt,
    horizonDays,
  };
}

export async function syncTimetableTasksToTickTick(
  opts: SyncTaskOptions = {},
): Promise<TickTickTaskSyncResult> {
  if (opts.manual) {
    // Manual sync supersedes any pending debounced background pass.
    cancelDebounceTimer();
    pendingRerun = false;
  }
  return enqueueSerialized(() => runSyncTimetableTasksToTickTick(opts));
}

async function runSyncTimetableTasksToTickTick(
  opts: SyncTaskOptions = {},
): Promise<TickTickTaskSyncResult> {
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const db = getDatabase();
  const config = db.settings.ticktickTaskSync;
  const horizonDays: 1 | 7 | 14 =
    config?.horizonDays === 1 || config?.horizonDays === 14 ? config.horizonDays : 7;
  const includeSkipped = Boolean(config?.includeSkipped);
  const configuredProjectId = config?.projectId?.trim() || undefined;
  const configuredProjectName = config?.projectName?.trim() || undefined;

  const token = readTickTickToken();
  if (!token) {
    return emptyResult('TickTick Personal API token is not configured.', horizonDays, nowIso, true);
  }
  if (!config?.enabled && !opts.manual) {
    return emptyResult('Task sync is disabled.', horizonDays, nowIso, true);
  }
  if (!opts.manual && config?.autoSync === false) {
    return emptyResult('Auto-sync is disabled.', horizonDays, nowIso, true);
  }

  const startEpoch = getDbEpoch();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const existingLinks: Record<string, TickTickTaskLink> = { ...(db.ticktickCache.taskLinks ?? {}) };
  const desired = collectDesiredBlocks(db, today, horizonDays, includeSkipped, configuredProjectId);

  const nextLinks: Record<string, TickTickTaskLink> = { ...existingLinks };
  const result: TickTickTaskSyncResult = {
    ok: true,
    created: 0,
    updated: 0,
    completed: 0,
    reopened: 0,
    deleted: 0,
    unchanged: 0,
    failed: 0,
    errors: [],
    syncedAt: nowIso,
    horizonDays,
    projectId: configuredProjectId,
    projectName: configuredProjectName,
  };

  const deps = opts.deps ?? {};

  const recordError = (label: string, err: unknown) => {
    result.failed += 1;
    const msg = err instanceof Error ? err.message : String(err);
    result.errors.push(`${label}: ${msg}`);
  };

  const createAndLink = async (entry: DesiredBlockEntry) => {
    const created = await createTickTickTask(token, entry.payload, deps);
    nextLinks[entry.identityKey] = {
      identityKey: entry.identityKey,
      taskId: created.id,
      projectId: created.projectId || configuredProjectId || '',
      date: entry.date,
      status: entry.block.status,
      fingerprint: entry.fingerprint,
      lastPushedAt: nowIso,
      lastBlockId: entry.block.id,
    };
    result.created += 1;
  };

  const entries = [...desired.values()];
  await runWithConcurrency(entries, CONCURRENCY, async (entry) => {
    const prev = existingLinks[entry.identityKey];
    const desiredIsCompleted = entry.block.status === 'completed';

    try {
      // 1. No existing link -> create only if not already completed (never spam historical done tasks).
      if (!prev) {
        if (desiredIsCompleted) {
          result.unchanged += 1;
          return;
        }
        await createAndLink(entry);
        return;
      }

      // 2. Target project switched in Settings.
      if (configuredProjectId && prev.projectId && prev.projectId !== configuredProjectId) {
        if (prev.status === 'completed') {
          // Locked decision: leave completed tasks in the old list untouched.
          result.unchanged += 1;
          return;
        }
        try {
          await deleteTickTickTask(token, prev.projectId, prev.taskId, deps);
          result.deleted += 1;
        } catch (err) {
          if (!(err instanceof TickTickNotFoundError)) {
            throw err;
          }
        }
        delete nextLinks[entry.identityKey];
        if (!desiredIsCompleted) {
          await createAndLink(entry);
        }
        return;
      }

      // 3. No changes since last successful push.
      if (prev.fingerprint === entry.fingerprint && prev.status === entry.block.status) {
        if (prev.lastBlockId !== entry.block.id) {
          nextLinks[entry.identityKey] = { ...prev, lastBlockId: entry.block.id };
        }
        result.unchanged += 1;
        return;
      }

      // 4. Existing link needs update and/or status transition.
      const prevWasCompleted = prev.status === 'completed';
      const targetProjectId = prev.projectId || configuredProjectId || '';

      try {
        const isReopening = prevWasCompleted && !desiredIsCompleted;
        // Update task metadata if anything changed besides completion state.
        // Skip when reopening because the reopen call below already sends all updated fields.
        const fieldChanged = prev.date !== entry.date || prev.fingerprint !== entry.fingerprint;
        if (fieldChanged && !(prevWasCompleted && desiredIsCompleted) && !isReopening) {
          await updateTickTickTask(token, prev.taskId, {
            ...entry.payload,
            projectId: targetProjectId || undefined,
          }, deps);
          if (prevWasCompleted === desiredIsCompleted) {
            result.updated += 1;
          }
        }

        let effectiveStatus = entry.block.status;
        if (!prevWasCompleted && desiredIsCompleted) {
          await completeTickTickTask(token, targetProjectId, prev.taskId, deps);
          result.completed += 1;
        } else if (isReopening) {
          // Locked decision: attempt reopen with status: 0; on error or ignored reopen, warn only.
          try {
            const reopened = await updateTickTickTask(
              token,
              prev.taskId,
              {
                id: prev.taskId,
                projectId: targetProjectId || undefined,
                title: entry.payload.title,
                content: entry.payload.content,
                startDate: entry.payload.startDate,
                dueDate: entry.payload.dueDate,
                isAllDay: true,
                ...(entry.payload.timeZone ? { timeZone: entry.payload.timeZone } : {}),
                tags: entry.payload.tags,
                priority: 0,
                status: 0,
              },
              deps,
            );
            if (reopened.status === 2) {
              result.errors.push(
                `Reopen ignored for "${entry.payload.title}": TickTick kept task completed.`,
              );
              effectiveStatus = 'completed';
            } else {
              result.reopened += 1;
            }
          } catch (reopenErr) {
            if (reopenErr instanceof TickTickNotFoundError) {
              throw reopenErr;
            }
            const msg = reopenErr instanceof Error ? reopenErr.message : String(reopenErr);
            result.errors.push(`Could not reopen "${entry.payload.title}" in TickTick: ${msg}`);
            effectiveStatus = 'completed';
          }
        }

        nextLinks[entry.identityKey] = {
          identityKey: entry.identityKey,
          taskId: prev.taskId,
          projectId: targetProjectId,
          date: entry.date,
          status: effectiveStatus,
          fingerprint: effectiveStatus === entry.block.status ? entry.fingerprint : prev.fingerprint,
          lastPushedAt: nowIso,
          lastBlockId: entry.block.id,
        };
      } catch (err) {
        if (err instanceof TickTickNotFoundError) {
          // Stale taskId in TickTick -> drop link and recreate once if pending.
          delete nextLinks[entry.identityKey];
          if (!desiredIsCompleted) {
            await createAndLink(entry);
          }
          return;
        }
        throw err;
      }
    } catch (err) {
      recordError(entry.payload.title ?? entry.identityKey, err);
    }
  });

  // 5. Orphan cleanup: delete uncompleted tasks that left the sync window; keep completed tasks in TickTick history.
  const orphanEntries = Object.values(existingLinks).filter((link) => !desired.has(link.identityKey));
  await runWithConcurrency(orphanEntries, CONCURRENCY, async (link) => {
    if (link.status === 'completed') {
      // Keep the task in TickTick history; only prune local tracking after retention window.
      if (diffDays(link.date, today) > COMPLETED_LINK_RETENTION_DAYS) {
        delete nextLinks[link.identityKey];
      }
      return;
    }
    try {
      await deleteTickTickTask(token, link.projectId, link.taskId, deps);
      delete nextLinks[link.identityKey];
      result.deleted += 1;
    } catch (err) {
      if (err instanceof TickTickNotFoundError) {
        delete nextLinks[link.identityKey];
        return;
      }
      recordError(link.identityKey, err);
    }
  });

  result.ok = result.failed === 0;
  lastTaskSyncError = result.errors.length > 0 ? result.errors[0] : undefined;

  if (getDbEpoch() === startEpoch) {
    mutateDatabase((mut) => {
      mut.ticktickCache.taskLinks = nextLinks;
      mut.ticktickCache.lastTaskSyncAt = nowIso;
    });
  } else {
    result.errors.push('Workspace changed during TickTick task sync; discarded link updates.');
    result.ok = false;
  }

  return result;
}

export async function clearManagedTickTickTasks(
  deps: TickTickFetchDeps = {},
): Promise<{ deleted: number; keptCompleted: number; failed: number; errors: string[] }> {
  cancelDebounceTimer();
  pendingRerun = false;
  return enqueueSerialized(() => runClearManagedTickTickTasks(deps));
}

async function runClearManagedTickTickTasks(
  deps: TickTickFetchDeps = {},
): Promise<{ deleted: number; keptCompleted: number; failed: number; errors: string[] }> {
  const token = readTickTickToken();
  const startEpoch = getDbEpoch();
  const db = getDatabase();
  const links = Object.values(db.ticktickCache.taskLinks ?? {});
  let deleted = 0;
  let keptCompleted = 0;
  let failed = 0;
  const errors: string[] = [];

  const failedKeys = new Set<string>();
  await runWithConcurrency(links, CONCURRENCY, async (link) => {
    if (link.status === 'completed') {
      keptCompleted += 1;
      return;
    }
    if (!token || !link.projectId) {
      failed += 1;
      failedKeys.add(link.identityKey);
      errors.push(
        !token
          ? `${link.identityKey}: TickTick token is not configured.`
          : `${link.identityKey}: Missing TickTick projectId.`,
      );
      return;
    }
    try {
      await deleteTickTickTask(token, link.projectId, link.taskId, deps);
      deleted += 1;
    } catch (err) {
      if (err instanceof TickTickNotFoundError) {
        return;
      }
      failed += 1;
      failedKeys.add(link.identityKey);
      errors.push(`${link.identityKey}: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  if (getDbEpoch() === startEpoch) {
    mutateDatabase((mut) => {
      const current = mut.ticktickCache.taskLinks ?? {};
      const remaining: Record<string, TickTickTaskLink> = {};
      for (const [k, link] of Object.entries(current)) {
        if (link.status === 'completed' || failedKeys.has(k)) {
          remaining[k] = link;
        }
      }
      mut.ticktickCache.taskLinks = remaining;
    });
  }

  lastTaskSyncError = errors.length > 0 ? errors[0] : undefined;
  return { deleted, keptCompleted, failed, errors };
}

/**
 * Fire-and-forget debounced background sync trigger.
 * Safe to call after any timetable/curriculum mutation: coalesces rapid edits,
 * serializes overlapping runs, and never throws into HTTP handlers.
 */
export function scheduleTickTickTaskSync(_reason = 'mutation'): void {
  const db = getDatabase();
  const config = db.settings.ticktickTaskSync;
  if (!config?.enabled || config.autoSync === false) return;
  if (!readTickTickToken()) return;

  cancelDebounceTimer();
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (inFlightBackground) {
      pendingRerun = true;
      return;
    }
    inFlightBackground = true;
    void (async () => {
      try {
        do {
          pendingRerun = false;
          await syncTimetableTasksToTickTick();
        } while (pendingRerun);
      } catch (err) {
        lastTaskSyncError = err instanceof Error ? err.message : 'Background TickTick task sync failed.';
      } finally {
        inFlightBackground = false;
      }
    })();
  }, DEBOUNCE_MS);
  // Allow Node processes/tests to exit cleanly if only a debounce timer is pending.
  debounceTimer.unref?.();
}
