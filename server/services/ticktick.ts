import fs from 'node:fs';
import path from 'node:path';
import type {
  AppDatabase,
  Subject,
  TickTickFocusResponse,
  TickTickSession,
} from '../types.js';
import { resolveSubjectFromTagsOrTitle } from './subjectMatch.js';
import { addDays } from './spacedRepetition.js';
import { normalizeOffset, offsetToMinutes, toLocalDateString } from './dateUtils.js';
import { writeFileDurable } from './fsUtils.js';

export { normalizeOffset, offsetToMinutes, toLocalDateString };

export const TICKTICK_API_BASE = 'https://api.ticktick.com/open/v1';

export function getEnvFilePath(rootDir?: string): string {
  if (!rootDir && process.env.GCC_ENV_FILE) {
    return path.resolve(process.env.GCC_ENV_FILE);
  }
  return path.join(rootDir ?? process.cwd(), 'server', '.env');
}

export function readEnvValue(key: string, rootDir?: string): string | null {
  const fromEnv = process.env[key];
  if (fromEnv && fromEnv.trim()) return fromEnv.trim();
  const envPath = getEnvFilePath(rootDir);
  if (!fs.existsSync(envPath)) return null;
  const content = fs.readFileSync(envPath, 'utf-8');
  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=\\s*(.*)\\s*$`);
  for (const line of content.split(/\r?\n/)) {
    const m = line.match(re);
    if (m) {
      const value = m[1].replace(/^['"]|['"]$/g, '').trim();
      if (value) return value;
    }
  }
  return null;
}

export function readTickTickToken(rootDir?: string): string | null {
  return readEnvValue('TICKTICK_TOKEN', rootDir);
}

/**
 * Safely writes/updates a single-line key in server/.env without touching other entries.
 * Never returns the value.
 */
export function writeEnvValue(key: string, value: string, rootDir?: string): string {
  const clean = value.trim();
  if (/[\r\n]/.test(clean)) {
    throw new Error(`${key} must be a single line with no newline characters.`);
  }
  const envPath = getEnvFilePath(rootDir);
  fs.mkdirSync(path.dirname(envPath), { recursive: true });
  const existingLines = fs.existsSync(envPath)
    ? fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)
    : [];

  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`);
  let updated = false;
  const out = existingLines
    .filter((line) => line.length > 0)
    .map((line) => {
      if (re.test(line)) {
        updated = true;
        return `${key}=${clean}`;
      }
      return line;
    });

  if (!updated) {
    out.push(`${key}=${clean}`);
  }
  writeFileDurable(envPath, `${out.join('\n')}\n`, { mode: 0o600 });
  process.env[key] = clean;
  return envPath;
}

/**
 * Safely removes a key from server/.env and process.env without touching other entries.
 */
export function deleteEnvValue(key: string, rootDir?: string): void {
  delete process.env[key];
  const envPath = getEnvFilePath(rootDir);
  if (!fs.existsSync(envPath)) return;
  const re = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*=`);
  const lines = fs
    .readFileSync(envPath, 'utf-8')
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0 && !re.test(line));
  writeFileDurable(envPath, lines.length > 0 ? `${lines.join('\n')}\n` : '', {
    mode: 0o600,
  });
}

/**
 * Safely writes/updates TICKTICK_TOKEN in server/.env without touching other entries.
 * Never returns the token value.
 */
export function writeTickTickToken(token: string, rootDir?: string): string {
  return writeEnvValue('TICKTICK_TOKEN', token, rootDir);
}

/**
 * Formats an explicit local date + time string with timezone offset for TickTick Open API,
 * e.g. 2026-12-23T00:00:00+0530.
 */
export function formatTickTickTimestamp(
  dateStr: string,
  timePart: string,
  tzOffset = '+0530',
): string {
  return `${dateStr}T${timePart}${normalizeOffset(tzOffset)}`;
}

interface RawTickTickFocusTask {
  taskId?: string;
  title?: string;
  projectName?: string;
  tags?: string[];
  startTime?: string;
  endTime?: string;
}

interface RawTickTickFocusItem {
  id?: string;
  taskId?: string;
  title?: string;
  note?: string;
  startTime?: string;
  endTime?: string;
  duration?: number; // Open API docs specify seconds; live type=1 payload returns milliseconds
  pauseDuration?: number; // seconds
  type?: number; // 0 = pomodoro (legacy/ignored), 1 = stopwatch
  tags?: string[];
  tasks?: RawTickTickFocusTask[];
}

export interface TickTickFetchDeps {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function durationToMinutes(raw: RawTickTickFocusItem): number {
  const start = raw.startTime ? Date.parse(raw.startTime) : Number.NaN;
  const end = raw.endTime ? Date.parse(raw.endTime) : Number.NaN;
  const wallSeconds =
    Number.isFinite(start) && Number.isFinite(end) && end > start
      ? (end - start) / 1000
      : null;
  const hasDuration =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0;
  const hasPause =
    typeof raw.pauseDuration === 'number' && Number.isFinite(raw.pauseDuration) && raw.pauseDuration >= 0;

  let activeSeconds: number | null = null;
  if (hasDuration && wallSeconds !== null && hasPause) {
    // Disambiguate duration units (ms in live type=1 responses vs seconds in Open API docs)
    // by comparing against (wallSeconds - pauseSeconds).
    const pauseSeconds =
      raw.pauseDuration! > wallSeconds + 1 ? raw.pauseDuration! / 1000 : raw.pauseDuration!;
    const expectedSeconds = Math.max(0, wallSeconds - pauseSeconds);
    const diffAsSeconds = Math.abs(raw.duration! - expectedSeconds);
    const diffAsMillis = Math.abs(raw.duration! / 1000 - expectedSeconds);
    activeSeconds = diffAsMillis < diffAsSeconds ? raw.duration! / 1000 : raw.duration!;
  } else if (hasDuration) {
    const isMillis = wallSeconds !== null && raw.duration! > wallSeconds + 1;
    activeSeconds = isMillis ? raw.duration! / 1000 : raw.duration!;
  } else if (wallSeconds !== null) {
    const pauseSeconds = hasPause
      ? raw.pauseDuration! > wallSeconds + 1
        ? raw.pauseDuration! / 1000
        : raw.pauseDuration!
      : 0;
    activeSeconds = Math.max(0, wallSeconds - pauseSeconds);
  }

  if (activeSeconds === null) return 25;
  // TickTick floors each focus session's active seconds to whole minutes.
  return Math.max(1, Math.floor(activeSeconds / 60));
}

const MISSING_TASK_TTL_MS = 24 * 60 * 60_000;
const missingTaskLookupCache = new Map<string, number>();

async function resolveTaskTitles(
  token: string,
  taskIds: string[],
  existingCache: Record<string, string>,
  fetchFn: typeof fetch,
): Promise<Record<string, string>> {
  const cache = { ...existingCache };
  const now = Date.now();
  for (const [id, failedAt] of missingTaskLookupCache) {
    if (now - failedAt > MISSING_TASK_TTL_MS) {
      missingTaskLookupCache.delete(id);
    }
  }
  const missing = taskIds.filter((id) => {
    if (!id || cache[id]) return false;
    return !missingTaskLookupCache.has(id);
  });
  if (missing.length === 0) return cache;

  // Fetch project list once and map tasks in small batches until all missing taskIds are found.
  let fetchedAllProjects = true;
  try {
    const projRes = await fetchFn(`${TICKTICK_API_BASE}/project`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!projRes.ok) return cache;
    const projects = (await projRes.json()) as Array<{ id: string }>;
    const batchSize = 4;
    for (let i = 0; i < projects.length; i += batchSize) {
      if (missing.every((id) => Boolean(cache[id]))) {
        fetchedAllProjects = false;
        break;
      }
      const batch = projects.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (proj) => {
          try {
            const dataRes = await fetchFn(`${TICKTICK_API_BASE}/project/${encodeURIComponent(proj.id)}/data`, {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!dataRes.ok) {
              fetchedAllProjects = false;
              return;
            }
            const data = (await dataRes.json()) as {
              tasks?: Array<{ id: string; title?: string }>;
            };
            for (const task of data.tasks ?? []) {
              if (task.id && task.title) {
                cache[task.id] = task.title;
                missingTaskLookupCache.delete(task.id);
              }
            }
          } catch {
            fetchedAllProjects = false;
          }
        }),
      );
    }
    if (fetchedAllProjects) {
      for (const id of missing) {
        if (!cache[id]) missingTaskLookupCache.set(id, now);
      }
    }
  } catch {
    // ignore task title lookup failures
  }
  return cache;
}

export async function fetchTickTickFocusRecords(
  token: string,
  fromDate: string,
  toDate: string,
  tzOffset: string,
  existingTaskTitles: Record<string, string> = {},
  deps: TickTickFetchDeps = {},
): Promise<{ sessions: Array<Omit<TickTickSession, 'subjectId' | 'autoMatchedBy' | 'manualAssignment' | 'cachedAt'>>; taskTitles: Record<string, string> }> {
  const baseFetch = deps.fetchFn ?? fetch;
  const timeoutMs = deps.timeoutMs ?? 15_000;
  const fetchFn: typeof fetch = (input, init) => {
    const signal =
      init?.signal ??
      (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined);
    return baseFetch(input, { ...init, signal });
  };
  const from = formatTickTickTimestamp(fromDate, '00:00:00', tzOffset);
  const to = formatTickTickTimestamp(toDate, '23:59:59', tzOffset);

  const fetchByType = async (type: 1): Promise<RawTickTickFocusItem[]> => {
    const url = new URL(`${TICKTICK_API_BASE}/focus`);
    url.searchParams.set('from', from);
    url.searchParams.set('to', to);
    url.searchParams.set('type', String(type));

    const res = await fetchFn(url.toString(), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`TickTick API (type=${type}) responded with HTTP ${res.status}`);
    }
    const rawBody = (await res.json()) as
      | RawTickTickFocusItem[]
      | { focusList?: RawTickTickFocusItem[]; data?: RawTickTickFocusItem[] };
    const list = Array.isArray(rawBody)
      ? rawBody
      : rawBody.focusList ?? rawBody.data ?? [];
    return list
      .map((item) => ({ ...item, type: item.type === 0 || item.type === 1 ? item.type : type }))
      .filter((item) => item.type === 1);
  };

  // Query Stopwatch (type=1) only per TickTick Open API spec.
  const stopwatchItems = await fetchByType(1);
  const seenIds = new Set<string>();
  const items: RawTickTickFocusItem[] = [];
  for (const item of stopwatchItems) {
    if (item.type !== 1) continue;
    const key = item.id ? `${item.type}:${item.id}` : `${item.type}:${item.startTime ?? ''}:${item.endTime ?? ''}:${item.taskId ?? ''}`;
    if (seenIds.has(key)) continue;
    seenIds.add(key);
    items.push(item);
  }

  const getItemTaskIds = (item: RawTickTickFocusItem): string[] => {
    const ids: string[] = [];
    if (item.taskId) ids.push(item.taskId);
    if (Array.isArray(item.tasks)) {
      for (const task of item.tasks) {
        if (task?.taskId) ids.push(task.taskId);
      }
    }
    return ids;
  };

  const uniqueTaskIds = [...new Set(items.flatMap(getItemTaskIds))];
  const taskTitles = await resolveTaskTitles(token, uniqueTaskIds, existingTaskTitles, fetchFn);

  const sessions = items.map((item, idx) => {
    const startTime = item.startTime || from;
    const endTime = item.endTime || startTime;
    const rawTasks = Array.isArray(item.tasks) ? item.tasks : [];

    // Live TickTick type=1 records nest taskId, title, and tags inside tasks[].
    const taskId = item.taskId || rawTasks.find((t) => Boolean(t?.taskId))?.taskId;

    const seenTitles = new Set<string>();
    const nestedTitles: string[] = [];
    for (const task of rawTasks) {
      const candidate = task?.title?.trim() || (task?.taskId ? taskTitles[task.taskId]?.trim() : '');
      if (!candidate) continue;
      const key = candidate.toLowerCase();
      if (seenTitles.has(key)) continue;
      seenTitles.add(key);
      nestedTitles.push(candidate);
    }

    const resolvedTopTaskTitle = item.taskId ? taskTitles[item.taskId]?.trim() : undefined;
    const taskTitle =
      resolvedTopTaskTitle ||
      (nestedTitles.length > 0 ? nestedTitles.join(' · ') : undefined);
    const title = item.title?.trim() || taskTitle || item.note?.trim() || 'Stopwatch Session';

    const seenTags = new Set<string>();
    const tags: string[] = [];
    const pushTag = (rawTag: unknown) => {
      const cleaned = String(rawTag).trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seenTags.has(key)) return;
      seenTags.add(key);
      tags.push(cleaned);
    };
    if (Array.isArray(item.tags)) {
      for (const t of item.tags) pushTag(t);
    }
    for (const task of rawTasks) {
      if (Array.isArray(task?.tags)) {
        for (const t of task.tags) pushTag(t);
      }
    }

    const id = item.id || `tt-${startTime}-${idx}`;
    return {
      id,
      type: 1 as const,
      title,
      taskId,
      taskTitle,
      tags,
      startTime,
      endTime,
      durationMinutes: durationToMinutes(item),
      date: toLocalDateString(startTime, tzOffset),
    };
  });

  return { sessions, taskTitles };
}

/**
 * Merges incoming sessions into db.ticktickCache while preserving existing
 * manual subject assignments and auto-matching unassigned items by subject name/code.
 * When fetchedRange is provided, cached sessions inside that range that are absent
 * from incoming (deleted in TickTick) are pruned.
 */
export function mergeTickTickSessions(
  existing: TickTickSession[],
  incoming: Array<Omit<TickTickSession, 'subjectId' | 'autoMatchedBy' | 'manualAssignment' | 'cachedAt'>>,
  subjects: Subject[],
  fetchedRange?: { fromDate: string; toDate: string },
): TickTickSession[] {
  const incomingIds = new Set(incoming.filter((s) => s.type === 1).map((s) => s.id));
  const byId = new Map<string, TickTickSession>(
    existing
      .filter((s) => {
        if (s.type !== 1) return false;
        if (!fetchedRange) return true;
        const inRange = s.date >= fetchedRange.fromDate && s.date <= fetchedRange.toDate;
        return !inRange || incomingIds.has(s.id);
      })
      .map((s) => [s.id, s]),
  );
  const nowIso = new Date().toISOString();

  for (const item of incoming) {
    if (item.type !== 1) continue;
    const prev = byId.get(item.id);
    if (prev && prev.manualAssignment && prev.subjectId) {
      // Preserve manual assignment even when re-syncing
      byId.set(item.id, {
        ...prev,
        ...item,
        subjectId: prev.subjectId,
        manualAssignment: true,
        autoMatchedBy: prev.autoMatchedBy,
        cachedAt: nowIso,
      });
      continue;
    }

    const match = resolveSubjectFromTagsOrTitle(
      item.tags,
      `${item.title} ${item.taskTitle ?? ''}`,
      subjects,
    );

    byId.set(item.id, {
      ...item,
      subjectId: match?.subject.id ?? prev?.subjectId,
      autoMatchedBy: match?.matchedBy ?? prev?.autoMatchedBy,
      manualAssignment: prev?.manualAssignment ?? false,
      cachedAt: nowIso,
    });
  }

  return [...byId.values()].sort((a, b) => b.startTime.localeCompare(a.startTime));
}

export function buildTickTickFocusResponse(
  db: AppDatabase,
  date: string,
  source: TickTickFocusResponse['source'],
  warning?: string,
): TickTickFocusResponse {
  const rangeStart = addDays(date, -6);
  const rangeEnd = date;

  const weeklyFiltered = db.ticktickCache.sessions.filter(
    (s) => s.date >= rangeStart && s.date <= rangeEnd && s.type === 1,
  );
  const dailyFiltered = weeklyFiltered.filter((s) => s.date === date);

  let dailyTotalMinutes = 0;
  let stopwatchMinutes = 0;
  let unassignedMinutes = 0;
  let unassignedCount = 0;

  const subjectTotals = new Map<
    string,
    { minutes: number; stopwatchMinutes: number }
  >();

  for (const s of dailyFiltered) {
    dailyTotalMinutes += s.durationMinutes;
    stopwatchMinutes += s.durationMinutes;

    if (!s.subjectId) {
      unassignedMinutes += s.durationMinutes;
      unassignedCount += 1;
    } else {
      const cur = subjectTotals.get(s.subjectId) ?? {
        minutes: 0,
        stopwatchMinutes: 0,
      };
      cur.minutes += s.durationMinutes;
      cur.stopwatchMinutes += s.durationMinutes;
      subjectTotals.set(s.subjectId, cur);
    }
  }

  const weeklyTotalMinutes = weeklyFiltered.reduce((sum, s) => sum + s.durationMinutes, 0);

  const bySubject = [...subjectTotals.entries()].map(([subjectId, t]) => {
    const subj = db.subjects.find((s) => s.id === subjectId);
    return {
      subjectId,
      subjectCode: subj?.code ?? 'SUB',
      subjectName: subj?.name ?? 'Unknown Subject',
      minutes: t.minutes,
      stopwatchMinutes: t.stopwatchMinutes,
    };
  });

  return {
    date,
    rangeStart,
    rangeEnd,
    timezoneOffset: normalizeOffset(db.settings.timezoneOffset),
    source,
    warning,
    dailyTotalMinutes,
    weeklyTotalMinutes,
    stopwatchMinutes,
    unassignedMinutes,
    unassignedCount,
    bySubject,
    sessions: dailyFiltered,
    allCachedSessions: db.ticktickCache.sessions
      .filter((s) => s.type === 1 && s.date >= rangeStart && s.date <= rangeEnd)
      .sort((a, b) => b.startTime.localeCompare(a.startTime)),
  };
}
