import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { GateGrindSyncPayload } from '../types.js';
import { deleteEnvValue, readEnvValue, writeEnvValue } from './ticktick.js';
import { validateGateGrindPayload } from './gateGrindPayload.js';

export const GATEGRIND_ORIGIN = 'https://thegategrind.online';
const GATEGRIND_KEY_ENV = 'GATEGRIND_KEY';
const DEFAULT_REQUEST_TIMEOUT_MS = 20_000;

export class GateGrindDirectError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = 'GateGrindDirectError';
    this.status = status;
  }
}

export function readGateGrindKey(rootDir = process.cwd()): string | null {
  return readEnvValue(GATEGRIND_KEY_ENV, rootDir);
}

export function writeGateGrindKey(key: string, rootDir = process.cwd()): string {
  const clean = key.trim();
  if (clean.length < 8 || /[\r\n]/.test(clean)) {
    throw new Error('Provide a valid single-line GATE Grind access key (pyq_...).');
  }
  return writeEnvValue(GATEGRIND_KEY_ENV, clean, rootDir);
}

export function deleteGateGrindKey(rootDir = process.cwd()): void {
  deleteEnvValue(GATEGRIND_KEY_ENV, rootDir);
}

type CoreFn = (env: Record<string, unknown>) => Promise<Record<string, unknown>>;

async function loadGateGrindApiCore(): Promise<CoreFn> {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'extension', 'gategrind-api-core.js'),
    path.resolve(selfDir, '..', '..', 'extension', 'gategrind-api-core.js'),
  ];
  const target = candidates.find((p) => fs.existsSync(p));
  if (!target) {
    throw new GateGrindDirectError('GATE Grind API core module not found on server.', 500);
  }
  const mod = (await import(pathToFileURL(target).href)) as { gateGrindApiCore?: CoreFn };
  if (typeof mod.gateGrindApiCore !== 'function') {
    throw new GateGrindDirectError('GATE Grind API core export is invalid.', 500);
  }
  return mod.gateGrindApiCore;
}

export interface PullGateGrindOptions {
  fetchImpl?: typeof globalThis.fetch;
  origin?: string;
  timeoutMs?: number;
}

/**
 * Exchanges a local GATE Grind access key (pyq_...) for a short-lived in-memory JWT,
 * runs the shared `gateGrindApiCore` extractor, and returns a strictly validated payload.
 * The access key and JWT are never written to db.json, logs, or returned to callers.
 */
export async function fetchGateGrindPayloadWithKey(
  accessKey: string,
  opts: PullGateGrindOptions = {},
): Promise<GateGrindSyncPayload> {
  const cleanKey = accessKey.trim();
  if (!cleanKey) {
    throw new GateGrindDirectError('GATE Grind access key is not configured.', 400);
  }
  const origin = (opts.origin ?? GATEGRIND_ORIGIN).replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const baseFetch = opts.fetchImpl ?? globalThis.fetch;

  const timedFetch: typeof globalThis.fetch = (input, init) => {
    const signal =
      init?.signal ??
      (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined);
    return baseFetch(input, { ...init, signal });
  };

  let loginRes: Response;
  try {
    loginRes = await timedFetch(`${origin}/api/auth/login`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ key: cleanKey }),
    });
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    throw new GateGrindDirectError(
      isTimeout
        ? 'thegategrind.online timed out while signing in. Please retry in a moment.'
        : 'Could not reach thegategrind.online. Check your internet connection and retry.',
      isTimeout ? 504 : 502,
    );
  }

  if (loginRes.status === 401 || loginRes.status === 403) {
    throw new GateGrindDirectError(
      'GATE Grind rejected the saved access key. Verify your pyq_... key in Settings.',
      401,
    );
  }
  if (!loginRes.ok) {
    throw new GateGrindDirectError(
      `GATE Grind sign-in failed (HTTP ${loginRes.status}).`,
      502,
    );
  }

  const loginBody = (await loginRes.json().catch(() => null)) as { token?: unknown } | null;
  const token = typeof loginBody?.token === 'string' ? loginBody.token.trim() : '';
  if (!token) {
    throw new GateGrindDirectError(
      'GATE Grind sign-in succeeded without returning a session token.',
      502,
    );
  }

  const core = await loadGateGrindApiCore();
  const parsedOrigin = new URL(origin);
  let rawPayload: Record<string, unknown>;
  try {
    rawPayload = await core({
      location: {
        hostname: parsedOrigin.hostname,
        origin: parsedOrigin.origin,
        href: `${parsedOrigin.origin}/`,
      },
      document: { title: 'The GATE Grind' },
      localStorage: {
        getItem: (k: string) => (k === 'pyq-gate-token' ? token : null),
      },
      fetch: timedFetch,
    });
  } catch (err) {
    throw new GateGrindDirectError(
      err instanceof Error ? err.message : 'Failed to extract progress from GATE Grind.',
      502,
    );
  }

  const validated = validateGateGrindPayload(rawPayload);
  if (!validated.ok) {
    throw new GateGrindDirectError(
      `Extracted GATE Grind payload failed validation: ${validated.error}`,
      502,
    );
  }
  return validated.payload;
}
