import { handleDemoRequest } from '@demo-api';
import { IS_DEMO_MODE } from '@/demo/isDemoMode';

export const API_BASE = '/api';
const SNAPSHOT_PREFIX = 'gcc-snapshot:';
const DEFAULT_TIMEOUT_MS = 10000;
const RECONNECT_INTERVAL_MS = 5000;

export type ConnectionStatus = 'online' | 'offline' | 'connecting';

export interface SnapshotEnvelope<T> {
  data: T;
  savedAt: string;
}

export interface ApiRequestOptions {
  snapshotKey?: string;
  /** When true, offline GET failures return cached localStorage snapshot instead of throwing. */
  useSnapshotOnOffline?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly isOffline: boolean;
  readonly details?: unknown;

  constructor(message: string, status = 0, isOffline = false, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isOffline = isOffline;
    this.details = details;
  }
}

type StatusListener = (status: ConnectionStatus) => void;

let currentStatus: ConnectionStatus = 'connecting';
const statusListeners = new Set<StatusListener>();
let reconnectTimer: number | null = null;
let healthCheckInFlight = false;

function notifyStatus(next: ConnectionStatus): void {
  if (currentStatus === next) return;
  currentStatus = next;
  statusListeners.forEach((listener) => {
    try {
      listener(next);
    } catch {
      // Never let a listener break API status dispatch
    }
  });

  if (next === 'offline') {
    scheduleReconnect();
  } else if (next === 'online') {
    stopReconnect();
  }
}

function stopReconnect(): void {
  if (reconnectTimer !== null) {
    window.clearInterval(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null || typeof window === 'undefined') return;
  reconnectTimer = window.setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    void checkHealth();
  }, RECONNECT_INTERVAL_MS);
}

export function getConnectionStatus(): ConnectionStatus {
  return currentStatus;
}

export function subscribeConnectionStatus(listener: StatusListener): () => void {
  statusListeners.add(listener);
  listener(currentStatus);
  return () => {
    statusListeners.delete(listener);
  };
}

export function writeSnapshot<T>(key: string, data: T): void {
  try {
    const envelope: SnapshotEnvelope<T> = {
      data,
      savedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(`${SNAPSHOT_PREFIX}${key}`, JSON.stringify(envelope));
  } catch {
    // Ignore storage quota errors
  }
}

export function readSnapshot<T>(key: string): SnapshotEnvelope<T> | null {
  try {
    const raw = window.localStorage.getItem(`${SNAPSHOT_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SnapshotEnvelope<T>;
    if (parsed && typeof parsed === 'object' && 'data' in parsed && 'savedAt' in parsed) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (path.startsWith('/api')) return path;
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timeoutId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function parseErrorPayload(response: Response): Promise<{ message: string; details?: unknown }> {
  const contentType = response.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/json')) {
      const body = (await response.json()) as Record<string, unknown>;
      const msg =
        typeof body.error === 'string'
          ? body.error
          : typeof body.message === 'string'
            ? body.message
            : `Request failed (${response.status})`;
      return { message: msg, details: body };
    }
    const text = (await response.text()).trim();
    return { message: text || `Request failed (${response.status})` };
  } catch {
    return { message: `Request failed (${response.status})` };
  }
}

export async function apiRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  options: ApiRequestOptions = {}
): Promise<T> {
  if (IS_DEMO_MODE) {
    try {
      const data = await handleDemoRequest<T>(method, path, body);
      notifyStatus('online');
      return data;
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as { status: unknown }).status === 'number'
          ? (err as { status: number }).status
          : 400;
      const msg = err instanceof Error ? err.message : 'Demo request failed.';
      throw new ApiError(msg, status, false, err);
    }
  }

  const url = resolveUrl(path);
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };

  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(url, init, timeoutMs, options.signal);
  } catch (err) {
    if (options.signal?.aborted) {
      throw err;
    }
    const isClientTimeout = err instanceof Error && err.name === 'AbortError';
    if (isClientTimeout) {
      throw new ApiError(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s — the server may still be working.`,
        408,
        false,
        err
      );
    }
    const hostLabel =
      typeof window !== 'undefined' && window.location.host
        ? window.location.host
        : '127.0.0.1:3001';
    notifyStatus('offline');
    if (method === 'GET' && options.useSnapshotOnOffline && options.snapshotKey) {
      const cached = readSnapshot<T>(options.snapshotKey);
      if (cached) return cached.data;
    }
    throw new ApiError(
      `Local server unreachable (${hostLabel}). Showing offline cache if available.`,
      0,
      true,
      err
    );
  }

  // Server responded -> link is alive (even if 4xx/5xx from a route).
  notifyStatus('online');

  if (!response.ok) {
    const parsed = await parseErrorPayload(response);
    throw new ApiError(parsed.message, response.status, false, parsed.details);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const contentType = response.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? ((await response.json()) as T)
    : ((await response.text()) as unknown as T);

  if (method === 'GET' && options.snapshotKey) {
    writeSnapshot(options.snapshotKey, data);
  }

  return data;
}

export async function checkHealth(): Promise<boolean> {
  if (IS_DEMO_MODE) {
    notifyStatus('online');
    return true;
  }
  if (healthCheckInFlight) return currentStatus === 'online';
  healthCheckInFlight = true;
  try {
    const res = await fetchWithTimeout(resolveUrl('/health'), { method: 'GET' }, 3500);
    if (res.ok) {
      notifyStatus('online');
      return true;
    }
    notifyStatus('offline');
    return false;
  } catch {
    notifyStatus('offline');
    return false;
  } finally {
    healthCheckInFlight = false;
  }
}

export function apiGet<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  return apiRequest<T>('GET', path, undefined, options);
}

export function apiPost<T, B = unknown>(
  path: string,
  body?: B,
  options?: ApiRequestOptions
): Promise<T> {
  return apiRequest<T>('POST', path, body, options);
}

export function apiPatch<T, B = unknown>(
  path: string,
  body?: B,
  options?: ApiRequestOptions
): Promise<T> {
  return apiRequest<T>('PATCH', path, body, options);
}

export function apiPut<T, B = unknown>(
  path: string,
  body?: B,
  options?: ApiRequestOptions
): Promise<T> {
  return apiRequest<T>('PUT', path, body, options);
}

export function apiDelete<T>(path: string, options?: ApiRequestOptions): Promise<T> {
  return apiRequest<T>('DELETE', path, undefined, options);
}

export async function apiDownloadText(path: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  if (IS_DEMO_MODE) {
    try {
      const text = await handleDemoRequest<string>('GET', path);
      notifyStatus('online');
      return typeof text === 'string' ? text : JSON.stringify(text, null, 2);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Demo export failed.';
      throw new ApiError(msg, 400, false, err);
    }
  }
  const url = resolveUrl(path);
  let response: Response;
  try {
    response = await fetchWithTimeout(url, { method: 'GET' }, timeoutMs);
  } catch (err) {
    const isClientTimeout = err instanceof Error && err.name === 'AbortError';
    if (isClientTimeout) {
      throw new ApiError(
        `Export timed out after ${Math.round(timeoutMs / 1000)}s — the server may still be working.`,
        408,
        false,
        err
      );
    }
    notifyStatus('offline');
    throw new ApiError('Local server unreachable for export.', 0, true, err);
  }
  notifyStatus('online');
  if (!response.ok) {
    const parsed = await parseErrorPayload(response);
    throw new ApiError(parsed.message, response.status, false, parsed.details);
  }
  return response.text();
}

export const api = {
  get: apiGet,
  post: apiPost,
  patch: apiPatch,
  put: apiPut,
  delete: apiDelete,
  downloadText: apiDownloadText,
  checkHealth,
  getConnectionStatus,
  subscribeConnectionStatus,
  readSnapshot,
  writeSnapshot,
};

export default api;
