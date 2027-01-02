import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  UpdateCheckStatus,
  UpdateInstallMode,
  UpdateJobState,
  UpdateJobStatus,
} from '../types.js';
import { acquireExclusiveLockFile, writeFileDurable } from './fsUtils.js';

export const GITHUB_REPO = 'UtsavMurudi/GateTrack';
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

const SUCCESS_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ERROR_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes
const ACTIVE_JOB_STALE_MS = 10 * 60 * 1000; // 10 minutes
const REQUEST_TIMEOUT_MS = 5000;
const MAX_NOTES_LENGTH = 600;

const ACTIVE_STATES = new Set<UpdateJobState>([
  'starting',
  'waiting_exit',
  'downloading',
  'verifying',
  'extracting',
  'pulling',
  'installing',
  'building',
  'restarting',
]);

interface CacheEntry {
  status: UpdateCheckStatus;
  expiresAt: number;
}

interface GitHubReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
  digest?: unknown;
}

interface GitHubReleasePayload {
  tag_name?: unknown;
  name?: unknown;
  html_url?: unknown;
  published_at?: unknown;
  body?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

export interface CheckForUpdatesOptions {
  force?: boolean;
  currentVersion?: string;
  installMode?: UpdateInstallMode;
  repoRoot?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  disableNetwork?: boolean;
  isTagInHead?: (repoRoot: string, tagName: string) => boolean;
}

let cachedEntry: CacheEntry | null = null;
let inFlightPromise: Promise<UpdateCheckStatus> | null = null;
let checkGeneration = 0;
const activeTriggerDataDirs = new Set<string>();

export function clearUpdateCheckCache(): void {
  cachedEntry = null;
  inFlightPromise = null;
  checkGeneration += 1;
}

export function getUpdateLockPath(dataDir: string): string {
  return path.join(dataDir, 'update.lock');
}

function acquireUpdateLock(dataDir: string): { ok: true; lockPath: string } | { ok: false } {
  const lockPath = getUpdateLockPath(dataDir);
  const acquired = acquireExclusiveLockFile(
    lockPath,
    JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }),
    ACTIVE_JOB_STALE_MS,
  );
  return acquired ? { ok: true, lockPath } : { ok: false };
}

function releaseUpdateLock(lockPath: string): void {
  try {
    fs.rmSync(lockPath, { force: true });
  } catch {
    // Best-effort lock cleanup
  }
}

export function getAppRoot(): string {
  const selfDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(selfDir, '..', '..');
}

export function getUpdateStatusPath(dataDir: string): string {
  return path.join(dataDir, 'update-status.json');
}

export function detectInstallMode(repoRoot: string = getAppRoot()): UpdateInstallMode {
  return fs.existsSync(path.join(repoRoot, '.git')) ? 'git' : 'portable';
}

export function readCurrentAppVersion(repoRoot: string = getAppRoot()): string {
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

export function isGitTagContainedInHead(repoRoot: string, tagName: string): boolean {
  const cleanTag = tagName.trim();
  if (!cleanTag || !/^[vV]?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(cleanTag)) {
    return false;
  }
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', `${cleanTag}^{commit}`, 'HEAD'], {
      cwd: repoRoot,
      stdio: 'ignore',
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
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
  // SemVer 2.0.0 §11.4 dot-separated prerelease precedence.
  const aParts = (a.prerelease ?? '').split('.');
  const bParts = (b.prerelease ?? '').split('.');
  const numericRe = /^\d+$/;
  const minLen = Math.min(aParts.length, bParts.length);
  for (let i = 0; i < minLen; i += 1) {
    const pa = aParts[i];
    const pb = bParts[i];
    if (pa === pb) continue;
    const aNum = numericRe.test(pa);
    const bNum = numericRe.test(pb);
    if (aNum && bNum) return Number(pa) > Number(pb);
    if (aNum !== bNum) return !aNum;
    return pa > pb;
  }
  return aParts.length > bParts.length;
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

function safeDownloadUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'github.com' &&
      parsed.pathname.toLowerCase().startsWith(`/${GITHUB_REPO.toLowerCase()}/releases/download/`)
    ) {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function extractPortableAsset(rawAssets: unknown): {
  assetName: string | null;
  assetUrl: string | null;
  assetDigest: string | null;
} {
  if (!Array.isArray(rawAssets)) {
    return { assetName: null, assetUrl: null, assetDigest: null };
  }
  const match = rawAssets.find((item): item is GitHubReleaseAsset => {
    if (!item || typeof item !== 'object') return false;
    const name = (item as GitHubReleaseAsset).name;
    return typeof name === 'string' && name.endsWith('-win-portable.zip');
  });
  if (!match) {
    return { assetName: null, assetUrl: null, assetDigest: null };
  }
  const assetUrl = safeDownloadUrl(match.browser_download_url);
  if (!assetUrl) {
    return { assetName: null, assetUrl: null, assetDigest: null };
  }
  const rawDigest = typeof match.digest === 'string' && /^sha256:[0-9a-f]{64}$/i.test(match.digest)
    ? match.digest.toLowerCase()
    : null;
  return {
    assetName: typeof match.name === 'string' ? match.name : null,
    assetUrl,
    assetDigest: rawDigest,
  };
}

function computeAutoUpdateCapability(
  installMode: UpdateInstallMode,
  assetUrl: string | null,
  assetDigest: string | null,
  repoRoot: string,
): { supported: boolean; reason?: string } {
  const updaterPath = path.join(repoRoot, 'scripts', 'apply-update.mjs');
  if (!fs.existsSync(updaterPath)) {
    return {
      supported: false,
      reason: 'Updater script (scripts/apply-update.mjs) is missing in this installation.',
    };
  }
  if (installMode === 'portable' && !assetUrl) {
    return {
      supported: false,
      reason: 'No portable Windows zip asset was found on this release.',
    };
  }
  if (installMode === 'portable' && !assetDigest) {
    return {
      supported: false,
      reason: 'Portable release asset is missing a valid SHA-256 digest.',
    };
  }
  return { supported: true };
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
  const repoRoot = options.repoRoot ?? getAppRoot();
  const installMode = options.installMode ?? detectInstallMode(repoRoot);
  const currentVersion = normalizeVersionTag(
    options.currentVersion ?? readCurrentAppVersion(repoRoot),
  );
  const disableNetwork =
    options.disableNetwork ?? process.env.GCC_DISABLE_UPDATE_CHECK === '1';
  const fetchImpl = options.fetchImpl ?? fetch;

  const isDefaultCall =
    !options.fetchImpl &&
    !options.now &&
    !options.isTagInHead &&
    options.currentVersion === undefined &&
    options.installMode === undefined &&
    options.repoRoot === undefined;
  const nowMs = nowFn();

  if (disableNetwork) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: RELEASES_PAGE_URL,
      installMode,
      autoUpdateSupported: false,
      autoUpdateReason: 'Update checks are disabled (GCC_DISABLE_UPDATE_CHECK=1).',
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

  const generation = isDefaultCall ? ++checkGeneration : -1;

  const run = async (): Promise<UpdateCheckStatus> => {
    const isLatest = () => isDefaultCall && generation === checkGeneration;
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
          installMode,
          autoUpdateSupported: false,
          checkedAt,
          source: 'error',
          error:
            res.status === 404
              ? 'No published GitHub release found yet.'
              : res.status === 403 || res.status === 429
                ? 'GitHub API rate limit reached. Try again later.'
                : `GitHub returned HTTP ${res.status}.`,
        };
        if (isLatest()) {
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
          installMode,
          autoUpdateSupported: false,
          checkedAt,
          source: 'live',
        };
        if (isLatest()) {
          cachedEntry = { status, expiresAt: nowFn() + SUCCESS_CACHE_TTL_MS };
        }
        return status;
      }

      const rawTag = typeof payload.tag_name === 'string' ? payload.tag_name : '';
      const latestVersion = parseSemver(rawTag) ? normalizeVersionTag(rawTag) : null;
      const semverNewer = latestVersion
        ? isNewerVersion(latestVersion, currentVersion)
        : false;
      const tagContainedInHead =
        installMode === 'git' && semverNewer
          ? (options.isTagInHead ?? isGitTagContainedInHead)(repoRoot, rawTag)
          : false;
      const updateAvailable = semverNewer && !tagContainedInHead;
      const { assetName, assetUrl, assetDigest } = extractPortableAsset(payload.assets);
      const capability = computeAutoUpdateCapability(installMode, assetUrl, assetDigest, repoRoot);

      const status: UpdateCheckStatus = {
        currentVersion,
        latestVersion,
        updateAvailable,
        releaseUrl: safeReleaseUrl(payload.html_url),
        releaseName: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null,
        publishedAt: typeof payload.published_at === 'string' ? payload.published_at : null,
        releaseNotes: truncateNotes(payload.body),
        installMode,
        autoUpdateSupported: capability.supported,
        autoUpdateReason: capability.reason,
        assetName,
        assetUrl,
        assetDigest,
        checkedAt,
        source: 'live',
      };
      if (isLatest()) {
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
        installMode,
        autoUpdateSupported: false,
        checkedAt,
        source: 'error',
        error: isTimeout
          ? 'Timed out while checking GitHub Releases.'
          : 'Could not reach GitHub Releases (offline or network blocked).',
      };
      if (isLatest()) {
        cachedEntry = { status, expiresAt: nowFn() + ERROR_CACHE_TTL_MS };
      }
      return status;
    } finally {
      clearTimeout(timer);
      if (isLatest()) {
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

export function readUpdateJobStatus(dataDir: string): UpdateJobStatus {
  const statusPath = getUpdateStatusPath(dataDir);
  if (!fs.existsSync(statusPath)) {
    return { state: 'idle' };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statusPath, 'utf8')) as UpdateJobStatus;
    if (!parsed || typeof parsed.state !== 'string') return { state: 'idle' };
    return parsed;
  } catch {
    return { state: 'idle' };
  }
}

export function isUpdateJobActive(status: UpdateJobStatus, nowMs = Date.now()): boolean {
  if (!ACTIVE_STATES.has(status.state)) return false;
  const ts = Date.parse(status.updatedAt ?? status.startedAt ?? '');
  if (!Number.isFinite(ts)) return false;
  return nowMs - ts < ACTIVE_JOB_STALE_MS;
}

/**
 * Returns the update job status, converting stale active states (e.g. crashed
 * or killed updater worker) into an explicit error so the UI never hangs forever.
 */
export function readEffectiveUpdateJobStatus(
  dataDir: string,
  nowMs = Date.now(),
): UpdateJobStatus {
  const raw = readUpdateJobStatus(dataDir);
  if (ACTIVE_STATES.has(raw.state) && !isUpdateJobActive(raw, nowMs)) {
    const message = 'Previous update timed out or was interrupted before finishing.';
    return {
      ...raw,
      state: 'error',
      updatedAt: new Date(nowMs).toISOString(),
      error: message,
      message,
    };
  }
  return raw;
}

export interface DismissUpdateStatusResult {
  ok: boolean;
  httpStatus: number;
  status: UpdateJobStatus;
  error?: string;
}

function isUpdateLockActive(dataDir: string, nowMs = Date.now()): boolean {
  const lockPath = getUpdateLockPath(dataDir);
  try {
    const stat = fs.statSync(lockPath);
    return nowMs - stat.mtimeMs < ACTIVE_JOB_STALE_MS;
  } catch {
    return false;
  }
}

export function dismissUpdateJobStatus(
  dataDir: string,
  nowMs = Date.now(),
): DismissUpdateStatusResult {
  const current = readUpdateJobStatus(dataDir);
  const resolvedDataDir = path.resolve(dataDir);
  if (
    isUpdateJobActive(current, nowMs) ||
    activeTriggerDataDirs.has(resolvedDataDir) ||
    isUpdateLockActive(dataDir, nowMs)
  ) {
    return {
      ok: false,
      httpStatus: 409,
      status: current,
      error: 'Cannot dismiss update status while an update is actively running.',
    };
  }
  const statusPath = getUpdateStatusPath(dataDir);
  try {
    fs.rmSync(statusPath, { force: true });
    if (!activeTriggerDataDirs.has(resolvedDataDir) && !isUpdateLockActive(dataDir, nowMs)) {
      releaseUpdateLock(getUpdateLockPath(dataDir));
    }
  } catch {
    // Best-effort clear; if file couldn't be removed, report failure cleanly.
    return {
      ok: false,
      httpStatus: 500,
      status: current,
      error: 'Failed to clear update status file.',
    };
  }
  return { ok: true, httpStatus: 200, status: { state: 'idle' } };
}

export interface PreflightGitResult {
  ok: boolean;
  error?: string;
}

export function preflightGitUpdate(repoRoot: string): PreflightGitResult {
  try {
    const dirty = execFileSync('git', ['status', '--porcelain'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    }).trim();
    if (dirty) {
      return {
        ok: false,
        error:
          'Cannot auto-update source install with uncommitted changes. Commit or stash your edits first.',
      };
    }
    const branch = execFileSync('git', ['branch', '--show-current'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 5000,
    }).trim();
    if (branch !== 'main') {
      return {
        ok: false,
        error: `Auto-update only runs on the 'main' branch (currently on '${branch || 'detached HEAD'}'). Switch to main or update manually.`,
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      error: 'Git is not available on PATH to update this source installation.',
    };
  }
}

export interface TriggerUpdateOptions {
  dataDir: string;
  port: number;
  repoRoot?: string;
  gccDataDir?: string | null;
  gccEnvFile?: string | null;
  checkOptions?: CheckForUpdatesOptions;
  spawnWorker?: (tempScriptPath: string, jobFilePath: string) => void;
  spawnChild?: typeof spawn;
}

export interface TriggerUpdateResult {
  httpStatus: number;
  body: Record<string, unknown>;
  shouldExitServer: boolean;
}

export async function triggerSelfUpdate(
  options: TriggerUpdateOptions,
): Promise<TriggerUpdateResult> {
  const repoRoot = options.repoRoot ?? getAppRoot();
  const dataDirKey = path.resolve(options.dataDir);
  const currentJob = readUpdateJobStatus(options.dataDir);
  if (isUpdateJobActive(currentJob) || activeTriggerDataDirs.has(dataDirKey)) {
    return {
      httpStatus: 409,
      body: { error: 'An update is already in progress.', status: currentJob },
      shouldExitServer: false,
    };
  }

  activeTriggerDataDirs.add(dataDirKey);
  let lockPath: string | null = null;
  let spawned = false;
  try {
    const acquired = acquireUpdateLock(options.dataDir);
    if (!acquired.ok) {
      return {
        httpStatus: 409,
        body: { error: 'An update is already in progress.', status: readUpdateJobStatus(options.dataDir) },
        shouldExitServer: false,
      };
    }
    lockPath = acquired.lockPath;

    const check = await checkForUpdates({
      ...options.checkOptions,
      repoRoot,
      force: true,
    });

    if (check.source === 'error') {
      return {
        httpStatus: 503,
        body: { error: check.error ?? 'Could not check GitHub Releases.' },
        shouldExitServer: false,
      };
    }
    if (!check.updateAvailable || !check.latestVersion) {
      return {
        httpStatus: 409,
        body: { error: `Already up to date on v${check.currentVersion}.` },
        shouldExitServer: false,
      };
    }
    if (!check.autoUpdateSupported) {
      return {
        httpStatus: 400,
        body: { error: check.autoUpdateReason ?? 'One-click update is not supported for this install.' },
        shouldExitServer: false,
      };
    }

    if (check.installMode === 'git') {
      const preflight = preflightGitUpdate(repoRoot);
      if (!preflight.ok) {
        return {
          httpStatus: 409,
          body: { error: preflight.error },
          shouldExitServer: false,
        };
      }
    } else if (!check.assetUrl) {
      return {
        httpStatus: 400,
        body: { error: 'No portable Windows zip asset found for the latest release.' },
        shouldExitServer: false,
      };
    } else if (!check.assetDigest || !/^sha256:[0-9a-f]{64}$/i.test(check.assetDigest)) {
      return {
        httpStatus: 400,
        body: { error: 'Portable release asset is missing a valid SHA-256 digest.' },
        shouldExitServer: false,
      };
    }

    const updaterSrc = path.join(repoRoot, 'scripts', 'apply-update.mjs');
    if (!fs.existsSync(updaterSrc)) {
      return {
        httpStatus: 500,
        body: { error: 'Missing scripts/apply-update.mjs updater script.' },
        shouldExitServer: false,
      };
    }

    const runId = randomUUID().slice(0, 8);
    const tempScriptPath = path.join(os.tmpdir(), `gcc-apply-update-${runId}.mjs`);
    const jobFilePath = path.join(os.tmpdir(), `gcc-update-job-${runId}.json`);
    const nowIso = new Date().toISOString();

    const initialStatus: UpdateJobStatus = {
      state: 'starting',
      mode: check.installMode,
      currentVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      message: `Preparing update to v${check.latestVersion}…`,
      startedAt: nowIso,
      updatedAt: nowIso,
    };

    const resolvedDataDirOverride =
      options.gccDataDir !== undefined
        ? options.gccDataDir
        : process.env.GCC_DATA_DIR
          ? path.resolve(process.env.GCC_DATA_DIR)
          : null;
    const resolvedEnvFileOverride =
      options.gccEnvFile !== undefined
        ? options.gccEnvFile
        : process.env.GCC_ENV_FILE
          ? path.resolve(process.env.GCC_ENV_FILE)
          : null;

    const jobPayload = {
      appRoot: repoRoot,
      dataDir: options.dataDir,
      statusPath: getUpdateStatusPath(options.dataDir),
      lockPath,
      logPath: path.join(options.dataDir, 'update.log'),
      parentPid: process.pid,
      port: options.port,
      gccDataDir: resolvedDataDirOverride,
      gccEnvFile: resolvedEnvFileOverride,
      mode: check.installMode,
      currentVersion: check.currentVersion,
      targetVersion: check.latestVersion,
      assetUrl: check.assetUrl ?? null,
      assetName: check.assetName ?? null,
      assetDigest: check.assetDigest ?? null,
      nodePath: process.execPath,
      selfScriptPath: tempScriptPath,
      jobFilePath,
      startedAt: nowIso,
    };

    try {
      fs.copyFileSync(updaterSrc, tempScriptPath);
      writeFileDurable(jobFilePath, JSON.stringify(jobPayload, null, 2));
      writeFileDurable(getUpdateStatusPath(options.dataDir), JSON.stringify(initialStatus, null, 2));

      if (options.spawnWorker) {
        options.spawnWorker(tempScriptPath, jobFilePath);
      } else {
        const spawnImpl = options.spawnChild ?? spawn;
        const child = spawnImpl(process.execPath, [tempScriptPath, jobFilePath], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
          cwd: os.tmpdir(),
        });
        await new Promise<void>((resolve, reject) => {
          const onSpawn = () => {
            child.removeListener('error', onError);
            resolve();
          };
          const onError = (spawnErr: Error) => {
            child.removeListener('spawn', onSpawn);
            reject(spawnErr);
          };
          child.once('spawn', onSpawn);
          child.once('error', onError);
        });
        child.unref();
      }
      spawned = true;
    } catch (err) {
      try { fs.rmSync(tempScriptPath, { force: true }); } catch {}
      try { fs.rmSync(jobFilePath, { force: true }); } catch {}
      const failedStatus: UpdateJobStatus = {
        ...initialStatus,
        state: 'error',
        updatedAt: new Date().toISOString(),
        error: err instanceof Error ? err.message : 'Failed to launch updater process.',
        message: 'Could not start updater.',
      };
      try {
        writeFileDurable(getUpdateStatusPath(options.dataDir), JSON.stringify(failedStatus, null, 2));
      } catch {}
      return {
        httpStatus: 500,
        body: { error: failedStatus.error, status: failedStatus },
        shouldExitServer: false,
      };
    }

    return {
      httpStatus: 202,
      body: {
        started: true,
        targetVersion: check.latestVersion,
        mode: check.installMode,
        status: initialStatus,
      },
      shouldExitServer: true,
    };
  } finally {
    activeTriggerDataDirs.delete(dataDirKey);
    if (!spawned && lockPath) {
      releaseUpdateLock(lockPath);
    }
  }
}
