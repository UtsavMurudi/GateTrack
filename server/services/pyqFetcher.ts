import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  GateBranchCode,
  PyqFetchProgress,
  PyqReleaseAsset,
  PyqReleaseInfo,
} from '../types.js';
import { renameFileDurable, writeFileDurable } from './fsUtils.js';
import { getActiveDataDir } from './pyqPaths.js';
import { detectBranchesFromText, getReleaseFamilyKey } from './pyqShared.js';
import { readEnvValue } from './envUtils.js';

export const GO_PDFS_RELEASES_API =
  'https://api.github.com/repos/GATEOverflow/GO-PDFs/releases?per_page=25';
const RELEASE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const ALLOWED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function getPyqPdfsDir(): string {
  return path.join(getActiveDataDir(), 'pdfs');
}

export function getPyqReleasesCachePath(): string {
  return path.join(getActiveDataDir(), 'pyq-releases-cache.json');
}

export function resolveLocalResourcesDir(): {
  configured: boolean;
  exists: boolean;
  dirPath?: string;
  includePatterns: string[];
} {
  const rawDir = (process.env.GATE_RESOURCES_DIR ?? readEnvValue('GATE_RESOURCES_DIR') ?? '').trim();
  const rawInclude = (
    process.env.GATE_RESOURCES_INCLUDE ??
    readEnvValue('GATE_RESOURCES_INCLUDE') ??
    ''
  ).trim();
  const includePatterns = rawInclude
    ? rawInclude
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  if (!rawDir) {
    return { configured: false, exists: false, includePatterns };
  }
  const resolved = path.resolve(rawDir);
  let exists = false;
  try {
    exists = fs.existsSync(resolved) && fs.statSync(resolved).isDirectory();
  } catch {
    exists = false;
  }
  return { configured: true, exists, dirPath: resolved, includePatterns };
}

export function isAllowedPdfDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DOWNLOAD_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function sanitizePdfFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]+/g, '_');
  const cleaned = base.replace(/^_+/, '').slice(0, 120);
  if (!cleaned || !cleaned.toLowerCase().endsWith('.pdf')) {
    throw new Error(`Invalid PDF asset filename: ${name}`);
  }
  return cleaned;
}

export function detectReleaseBranches(tag: string, name: string, assetName: string): GateBranchCode[] {
  return detectBranchesFromText(`${tag} ${name} ${assetName}`);
}

export function classifyReleaseAssetRole(
  tag: string,
  name: string,
  assetName: string,
): PyqReleaseAsset['role'] {
  const lower = `${tag} ${name} ${assetName}`.toLowerCase();
  if (/solution|solved|answers?[-_\s]?key|with[-_\s]?ans/.test(lower)) return 'solutions';
  if (/aptitude|\bga\b|general[-_\s]?aptitude/.test(lower)) return 'ga';
  if (/filter1_volume|questions?[-_\s]?only/.test(lower)) return 'questions';
  return 'combined';
}

interface RawGitHubRelease {
  tag_name?: string;
  name?: string;
  published_at?: string;
  html_url?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Array<{
    name?: string;
    browser_download_url?: string;
    size?: number;
    content_type?: string;
    digest?: string;
  }>;
}

export function selectBranchReleases(
  rawReleases: RawGitHubRelease[],
  primaryBranch: GateBranchCode,
  secondaryBranch: GateBranchCode | undefined,
  includeSolutionsPdfs: boolean,
): PyqReleaseInfo[] {
  const targetBranches = new Set<GateBranchCode>([primaryBranch]);
  if (secondaryBranch && secondaryBranch !== primaryBranch) targetBranches.add(secondaryBranch);
  const showAllBranches = targetBranches.has('OTHER');

  // Sort newest edition first so latest prerelease (e.g. gatecse-2027) beats older releases (gatecse-2026)
  const orderedReleases = [...rawReleases].sort((a, b) =>
    String(b?.published_at || '').localeCompare(String(a?.published_at || '')),
  );

  const selected: PyqReleaseInfo[] = [];
  const seenPrimaryKey = new Set<string>();
  const nowIso = new Date().toISOString();

  for (const rel of orderedReleases) {
    // Note: GATEOverflow/GO-PDFs marks active 2027 editions as prerelease=true, so only skip drafts
    if (!rel || rel.draft || !rel.tag_name) continue;
    const tag = String(rel.tag_name);
    const relName = String(rel.name || tag);
    const isGateRelease = /^gate/i.test(tag);
    const pdfAssets = (rel.assets ?? []).filter(
      (a) =>
        a &&
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.pdf') &&
        typeof a.browser_download_url === 'string' &&
        isAllowedPdfDownloadUrl(a.browser_download_url),
    );
    if (pdfAssets.length === 0) continue;

    // Deduplicate older editions of the same release family (e.g. gatecse-2027 beats gatecse-2026, gate-2027-common beats gate-2026-common)
    const familyKey = getReleaseFamilyKey(tag);
    if (seenPrimaryKey.has(familyKey)) continue;
    seenPrimaryKey.add(familyKey);

    const assets: PyqReleaseAsset[] = pdfAssets.map((a) => {
      const assetName = String(a.name);
      const role = classifyReleaseAssetRole(tag, relName, assetName);
      const branchTags = detectReleaseBranches(tag, relName, assetName);
      const isCommonEm = /gate-\d{4}-common|engineering\s+mathematics|\bem\.pdf$/i.test(
        `${tag} ${relName} ${assetName}`,
      );
      const isGateGa = role === 'ga' && isGateRelease && !isCommonEm;
      const matchesTarget =
        branchTags.some((b) => targetBranches.has(b)) ||
        (isCommonEm && !targetBranches.has('CSE'));
      const allowedBySolutions = includeSolutionsPdfs || role !== 'solutions';
      return {
        name: assetName,
        url: String(a.browser_download_url),
        sizeBytes: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : 0,
        contentType: a.content_type,
        digest: typeof a.digest === 'string' ? a.digest : undefined,
        role,
        branchTags,
        preselected: Boolean((matchesTarget || isGateGa) && allowedBySolutions),
      };
    });

    // Only show releases matching the user's selected branch(es) (unless OTHER is selected)
    const matchesAnyBranch = assets.some((a) => {
      const isCommonEm = /gate-\d{4}-common|engineering\s+mathematics|\bem\.pdf$/i.test(
        `${tag} ${relName} ${a.name}`,
      );
      return (
        a.branchTags.some((b) => targetBranches.has(b)) ||
        (a.role === 'ga' && isGateRelease && !isCommonEm) ||
        (isCommonEm && !targetBranches.has('CSE'))
      );
    });
    if (!showAllBranches && !matchesAnyBranch) continue;

    selected.push({
      tag,
      name: relName,
      publishedAt: String(rel.published_at || ''),
      htmlUrl: String(rel.html_url || `https://github.com/GATEOverflow/GO-PDFs/releases/tag/${encodeURIComponent(tag)}`),
      assets,
      cachedAt: nowIso,
      source: 'live',
    });
  }

  // Sort releases matching user's active branch(es) first
  selected.sort((a, b) => {
    const aHit = a.assets.some((x) => x.preselected) ? 0 : 1;
    const bHit = b.assets.some((x) => x.preselected) ? 0 : 1;
    if (aHit !== bHit) return aHit - bHit;
    return b.publishedAt.localeCompare(a.publishedAt);
  });

  return selected;
}

export interface ReleasesFetchResult {
  releases: PyqReleaseInfo[];
  cachedAt: string;
  source: 'live' | 'cache';
}

interface CachePayload {
  cachedAt: string;
  rawReleases: RawGitHubRelease[];
}

export async function fetchGoPdfReleases(opts: {
  primaryBranch: GateBranchCode;
  secondaryBranch?: GateBranchCode;
  includeSolutionsPdfs?: boolean;
  forceRefresh?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<ReleasesFetchResult> {
  const cachePath = getPyqReleasesCachePath();
  const includeSolutions = Boolean(opts.includeSolutionsPdfs);

  if (!opts.forceRefresh && fs.existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8')) as CachePayload;
      const age = Date.now() - Date.parse(parsed.cachedAt);
      if (Number.isFinite(age) && age >= 0 && age < RELEASE_CACHE_TTL_MS && Array.isArray(parsed.rawReleases)) {
        return {
          releases: selectBranchReleases(
            parsed.rawReleases,
            opts.primaryBranch,
            opts.secondaryBranch,
            includeSolutions,
          ).map((r) => ({ ...r, source: 'cache' as const })),
          cachedAt: parsed.cachedAt,
          source: 'cache',
        };
      }
    } catch {
      // fall through to live fetch
    }
  }

  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(GO_PDFS_RELEASES_API, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'GateTrack-PYQ-Fetcher',
    },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`GitHub releases API returned HTTP ${res.status}.`);
  }
  const rawReleases = (await res.json()) as RawGitHubRelease[];
  if (!Array.isArray(rawReleases)) {
    throw new Error('Unexpected response from GitHub releases API.');
  }

  const cachedAt = new Date().toISOString();
  fs.mkdirSync(getActiveDataDir(), { recursive: true });
  writeFileDurable(cachePath, JSON.stringify({ cachedAt, rawReleases }, null, 2));

  return {
    releases: selectBranchReleases(
      rawReleases,
      opts.primaryBranch,
      opts.secondaryBranch,
      includeSolutions,
    ),
    cachedAt,
    source: 'live',
  };
}

let currentProgress: PyqFetchProgress = {
  state: 'idle',
  bytesDone: 0,
  bytesTotal: 0,
  updatedAt: new Date().toISOString(),
};

export function getPyqFetchProgress(): PyqFetchProgress {
  return { ...currentProgress };
}

function setProgress(patch: Partial<PyqFetchProgress>): void {
  currentProgress = {
    ...currentProgress,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
}

export function verifyPdfMagicBytes(filePath: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(5);
    const read = fs.readSync(fd, buf, 0, 5, 0);
    return read === 5 && buf.toString('ascii') === '%PDF-';
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close errors
      }
    }
  }
}

export function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

export interface StagedPdfDownload {
  releaseTag: string;
  filename: string;
  finalPath: string;
  tmpPath: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Downloads selected PDF assets into staged `.tmp-*` files under `server/data/pdfs/`,
 * verifies `%PDF-` magic bytes and optional `sha256:<64-hex>` digest, and returns
 * the staged list so the caller can atomically swap only AFTER re-indexing succeeds.
 */
export async function stageGoPdfDownloads(
  assets: Array<{ releaseTag: string; name: string; url: string; sizeBytes?: number; digest?: string }>,
  opts?: { fetchImpl?: typeof fetch },
): Promise<StagedPdfDownload[]> {
  if (assets.length === 0) {
    throw new Error('Select at least one PDF asset to download.');
  }

  const pdfsDir = getPyqPdfsDir();
  fs.mkdirSync(pdfsDir, { recursive: true });
  const doFetch = opts?.fetchImpl ?? fetch;
  const totalBytes = assets.reduce((sum, a) => sum + (a.sizeBytes || 0), 0);
  let bytesDone = 0;
  const staged: StagedPdfDownload[] = [];
  let activeTmpPath: string | null = null;

  setProgress({
    state: 'downloading',
    assetIndex: 0,
    assetCount: assets.length,
    bytesDone: 0,
    bytesTotal: totalBytes,
    message: `Preparing ${assets.length} PDF download(s)…`,
    error: undefined,
  });

  try {
    for (let i = 0; i < assets.length; i += 1) {
      const asset = assets[i];
      if (!isAllowedPdfDownloadUrl(asset.url)) {
        throw new Error(`Blocked untrusted download host: ${asset.url}`);
      }
      const safeTag = asset.releaseTag.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 48) || 'release';
      const safeName = sanitizePdfFilename(asset.name);
      const finalName = `${safeTag}__${safeName}`;
      const finalPath = path.join(pdfsDir, finalName);
      const tmpPath = path.join(pdfsDir, `.tmp-${Date.now()}-${finalName}`);
      activeTmpPath = tmpPath;

      setProgress({
        state: 'downloading',
        releaseTag: asset.releaseTag,
        currentAsset: safeName,
        assetIndex: i + 1,
        assetCount: assets.length,
        bytesDone,
        bytesTotal: totalBytes,
        message: `Downloading ${safeName} (${i + 1}/${assets.length})…`,
      });

      const res = await doFetch(asset.url, {
        headers: { 'User-Agent': 'GateTrack-PYQ-Fetcher' },
        redirect: 'follow',
        signal: AbortSignal.timeout(120_000),
      });
      if (!res.ok || !res.body) {
        throw new Error(`Failed downloading ${safeName}: HTTP ${res.status}.`);
      }
      if (res.url && !isAllowedPdfDownloadUrl(res.url)) {
        throw new Error(`Blocked redirected download host: ${res.url}`);
      }

      const out = fs.createWriteStream(tmpPath);
      let streamError: Error | null = null;
      const onStreamError = (err: Error) => {
        streamError = err;
      };
      out.on('error', onStreamError);
      const reader = res.body.getReader();
      try {
        while (true) {
          if (streamError) throw streamError;
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            if (!out.write(Buffer.from(value))) {
              await once(out, 'drain');
            }
            if (streamError) throw streamError;
            bytesDone += value.byteLength;
            setProgress({
              bytesDone,
              bytesTotal: Math.max(totalBytes, bytesDone),
            });
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          out.off('error', onStreamError);
          if (streamError) {
            out.destroy();
            reject(streamError);
            return;
          }
          out.once('error', reject);
          out.end(() => resolve());
        });
      }

      setProgress({
        state: 'verifying',
        currentAsset: safeName,
        message: `Verifying ${safeName}…`,
      });

      if (!verifyPdfMagicBytes(tmpPath)) {
        fs.unlinkSync(tmpPath);
        activeTmpPath = null;
        throw new Error(`${safeName} failed PDF magic-byte verification (%PDF- missing).`);
      }

      const sha256 = await computeFileSha256(tmpPath);
      if (asset.digest !== undefined && asset.digest !== null && asset.digest !== '') {
        const trimmedDigest = typeof asset.digest === 'string' ? asset.digest.trim() : '';
        if (!/^sha256:[a-f0-9]{64}$/i.test(trimmedDigest)) {
          fs.unlinkSync(tmpPath);
          activeTmpPath = null;
          throw new Error(`${safeName} has an invalid SHA-256 digest format.`);
        }
        const expected = trimmedDigest.slice('sha256:'.length).toLowerCase();
        if (sha256.toLowerCase() !== expected) {
          fs.unlinkSync(tmpPath);
          activeTmpPath = null;
          throw new Error(`${safeName} SHA-256 mismatch (expected ${expected.slice(0, 12)}…, got ${sha256.slice(0, 12)}…).`);
        }
      }

      const sizeBytes = fs.statSync(tmpPath).size;
      staged.push({
        releaseTag: safeTag,
        filename: finalName,
        finalPath,
        tmpPath,
        sizeBytes,
        sha256,
      });
      activeTmpPath = null;
    }

    return staged;
  } catch (err) {
    if (activeTmpPath) {
      try {
        if (fs.existsSync(activeTmpPath)) fs.unlinkSync(activeTmpPath);
      } catch {
        // ignore cleanup errors
      }
    }
    // Clean up any partial staged files on failure
    for (const s of staged) {
      try {
        if (fs.existsSync(s.tmpPath)) fs.unlinkSync(s.tmpPath);
      } catch {
        // ignore cleanup errors
      }
    }
    setProgress({
      state: 'error',
      error: err instanceof Error ? err.message : 'PDF download failed.',
      message: 'Download failed; existing PDFs preserved.',
    });
    throw err;
  }
}

/**
 * Removes staged `.tmp-*` files after a failed re-index without touching existing PDFs or index.
 */
export function discardStagedPdfDownloads(staged: StagedPdfDownload[], errorMessage?: string): void {
  for (const s of staged) {
    try {
      if (fs.existsSync(s.tmpPath)) fs.unlinkSync(s.tmpPath);
    } catch {
      // ignore cleanup errors
    }
  }
  if (errorMessage) {
    setProgress({
      state: 'error',
      error: errorMessage,
      message: 'Re-indexing failed; existing PDFs and index preserved.',
    });
  }
}

/**
 * Promotes staged `.tmp-*` PDFs to their final paths and removes superseded fetched PDFs
 * from the SAME release family (e.g. older `gatecse-2026__*.pdf` once `gatecse-2027__*.pdf`
 * is verified and re-indexed). Never touches `GATE_RESOURCES_DIR`.
 */
export function commitStagedPdfDownloads(staged: StagedPdfDownload[]): string[] {
  const pdfsDir = getPyqPdfsDir();
  fs.mkdirSync(pdfsDir, { recursive: true });
  const newNames = new Set(staged.map((s) => s.filename));
  const newTagsByFamily = new Map<string, Set<string>>();
  for (const s of staged) {
    const family = getReleaseFamilyKey(s.releaseTag);
    if (!family) continue;
    let tags = newTagsByFamily.get(family);
    if (!tags) {
      tags = new Set<string>();
      newTagsByFamily.set(family, tags);
    }
    tags.add(s.releaseTag);
  }

  for (const s of staged) {
    renameFileDurable(s.tmpPath, s.finalPath);
  }

  const removed: string[] = [];
  for (const file of fs.readdirSync(pdfsDir)) {
    if (file.startsWith('.tmp-') || !file.toLowerCase().endsWith('.pdf')) continue;
    if (newNames.has(file)) continue;
    const tagPart = file.includes('__') ? file.split('__')[0] : '';
    const family = tagPart ? getReleaseFamilyKey(tagPart) : '';
    const newTags = family ? newTagsByFamily.get(family) : undefined;
    // Only prune older release editions in the same family; preserve sibling PDFs from the same releaseTag.
    if (tagPart && newTags && !newTags.has(tagPart)) {
      try {
        fs.unlinkSync(path.join(pdfsDir, file));
        removed.push(file);
      } catch {
        // ignore unlink errors
      }
    }
  }

  setProgress({
    state: 'done',
    message: `Downloaded and indexed ${staged.length} PDF(s).`,
    error: undefined,
  });
  return removed;
}

/**
 * Safely clears ONLY downloaded PDFs in `server/data/pdfs/`.
 * Never touches `db.json` progress, `pyq-index.json`, or read-only `GATE_RESOURCES_DIR`.
 */
export function clearDownloadedPdfs(): { removedCount: number; freedBytes: number } {
  const pdfsDir = getPyqPdfsDir();
  if (!fs.existsSync(pdfsDir)) {
    return { removedCount: 0, freedBytes: 0 };
  }
  let removedCount = 0;
  let freedBytes = 0;
  for (const file of fs.readdirSync(pdfsDir)) {
    const full = path.join(pdfsDir, file);
    try {
      const st = fs.statSync(full);
      if (st.isFile()) {
        freedBytes += st.size;
        fs.unlinkSync(full);
        removedCount += 1;
      }
    } catch {
      // ignore individual unlink errors
    }
  }
  setProgress({
    state: 'idle',
    bytesDone: 0,
    bytesTotal: 0,
    message: `Cleared ${removedCount} downloaded PDF(s). User progress preserved.`,
    error: undefined,
  });
  return { removedCount, freedBytes };
}

export function setPyqFetchProgressStatus(patch: Partial<PyqFetchProgress>): void {
  setProgress(patch);
}
