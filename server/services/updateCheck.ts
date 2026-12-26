import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { UpdateCheckStatus } from '../types.js';

export const GITHUB_REPO = 'UtsavMurudi/GateTrack';
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

const SUCCESS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ERROR_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const REQUEST_TIMEOUT_MS = 5000;
const MAX_NOTES_LENGTH = 600;

interface CacheEntry {
  status: UpdateCheckStatus;
  expiresAt: number;
}

interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  body?: unknown;
  draft?: unknown;
  prerelease?: unknown;
}

export interface CheckForUpdatesOptions {
  force?: boolean;
  currentVersion?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  disableNetwork?: boolean;
}

let cachedEntry: CacheEntry | null = null;
let inFlightPromise: Promise<UpdateCheckStatus> | null = null;

export function clearUpdateCheckCache(): void {
  cachedEntry = null;
  inFlightPromise = null;
}

export function readCurrentAppVersion(): string {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(selfDir, '..', '..');
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    if (typeof pkg.version === 'string' && pkg.version.trim()) {
      return pkg.version.trim();
    }
  } catch {
    // Fall back safely if package.json is unreadable
  }
  return '0.0.0';
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

export function normalizeVersionTag(raw: string): string {
  return raw.trim().replace(/^[vV]/, '');
}

export function parseSemver(raw: string): ParsedSemver | null {
  const clean = normalizeVersionTag(raw).split('+')[0] ?? '';
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(clean);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? null,
  };
}

export function isNewerVersion(latest: string, current: string): boolean {
  const a = parseSemver(latest);
  const b = parseSemver(current);
  if (!a || !b) return false;
  if (a.major !== b.major) return a.major > b.major;
  if (a.minor !== b.minor) return a.minor > b.minor;
  if (a.patch !== b.patch) return a.patch > b.patch;
  if (a.prerelease === b.prerelease) return false;
  // A stable release is newer than a prerelease of the same version tuple.
  if (a.prerelease === null && b.prerelease !== null) return true;
  if (a.prerelease !== null && b.prerelease === null) return false;
  return (a.prerelease ?? '').localeCompare(b.prerelease ?? '') > 0;
}

function safeReleaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return RELEASES_PAGE_URL;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      parsed.pathname.toLowerCase().startsWith(`/${GITHUB_REPO.toLowerCase()}/`)
    ) {
      return parsed.toString();
    }
  } catch {
    // Fall back to canonical releases page
  }
  return RELEASES_PAGE_URL;
}

function truncateNotes(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length <= MAX_NOTES_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_NOTES_LENGTH - 1).trimEnd()}…`;
}

export async function checkForUpdates(
  options: CheckForUpdatesOptions = {},
): Promise<UpdateCheckStatus> {
  const nowFn = options.now ?? Date.now;
  const currentVersion = normalizeVersionTag(options.currentVersion ?? readCurrentAppVersion());
  const disableNetwork =
    options.disableNetwork ?? process.env.GCC_DISABLE_UPDATE_CHECK === '1';
  const fetchImpl = options.fetchImpl ?? fetch;

  const isDefaultCall = !options.fetchImpl && !options.now && options.currentVersion === undefined;
  const nowMs = nowFn();

  if (disableNetwork) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: RELEASES_PAGE_URL,
      checkedAt: new Date(nowMs).toISOString(),
      source: 'error',
      error: 'Update checks are disabled (GCC_DISABLE_UPDATE_CHECK=1).',
    };
  }

  if (!options.force && cachedEntry && nowMs < cachedEntry.expiresAt && isDefaultCall) {
    return {
      ...cachedEntry.status,
      source: 'cache',
    };
  }

  if (!options.force && inFlightPromise && isDefaultCall) {
    return inFlightPromise;
  }

  const run = async (): Promise<UpdateCheckStatus> => {
    const checkedAt = new Date(nowFn()).toISOString();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(RELEASES_API_URL, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'gate-command-center-update-check',
        },
        signal: controller.signal,
      });

      if (!res.ok) {
        const status: UpdateCheckStatus = {
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          releaseUrl: RELEASES_PAGE_URL,
          checkedAt,
          source: 'error',
          error:
            res.status === 404
              ? 'No published GitHub release found yet.'
              : res.status === 403 || res.status === 429
                ? 'GitHub API rate limit reached. Try again later.'
                : `GitHub returned HTTP ${res.status}.`,
        };
        if (isDefaultCall) {
          cachedEntry = { status, expiresAt: nowFn() + ERROR_CACHE_TTL_MS };
        }
        return status;
      }

      const payload = (await res.json()) as GitHubReleasePayload;
      if (payload.draft === true || payload.prerelease === true) {
        const status: UpdateCheckStatus = {
          currentVersion,
          latestVersion: null,
          updateAvailable: false,
          releaseUrl: RELEASES_PAGE_URL,
          checkedAt,
          source: 'live',
        };
        if (isDefaultCall) {
          cachedEntry = { status, expiresAt: nowFn() + SUCCESS_CACHE_TTL_MS };
        }
        return status;
      }

      const rawTag = typeof payload.tag_name === 'string' ? payload.tag_name : '';
      const latestVersion = parseSemver(rawTag) ? normalizeVersionTag(rawTag) : null;
      const updateAvailable = latestVersion
        ? isNewerVersion(latestVersion, currentVersion)
        : false;

      const status: UpdateCheckStatus = {
        currentVersion,
        latestVersion,
        updateAvailable,
        releaseUrl: safeReleaseUrl(payload.html_url),
        releaseName: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null,
        publishedAt: typeof payload.published_at === 'string' ? payload.published_at : null,
        releaseNotes: truncateNotes(payload.body),
        checkedAt,
        source: 'live',
      };
      if (isDefaultCall) {
        cachedEntry = { status, expiresAt: nowFn() + SUCCESS_CACHE_TTL_MS };
      }
      return status;
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === 'AbortError';
      const status: UpdateCheckStatus = {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: RELEASES_PAGE_URL,
        checkedAt,
        source: 'error',
        error: isTimeout
          ? 'Timed out while checking GitHub Releases.'
          : 'Could not reach GitHub Releases (offline or network blocked).',
      };
      if (isDefaultCall) {
        cachedEntry = { status, expiresAt: nowFn() + ERROR_CACHE_TTL_MS };
      }
      return status;
    } finally {
      clearTimeout(timer);
      if (isDefaultCall) {
        inFlightPromise = null;
      }
    }
  };

  const promise = run();
  if (isDefaultCall) {
    inFlightPromise = promise;
  }
  return promise;
}
