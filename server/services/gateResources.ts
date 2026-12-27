import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AutoIndexRunSummary,
  PyqIndexFileEntry,
  PyqIndexManifest,
  Subject,
} from '../types.js';
import { writeFileDurable } from './fsUtils.js';
import { normalizeText, resolveSubject } from './subjectMatch.js';
import { readEnvValue } from './ticktick.js';

export const EMBEDDING_MODEL = 'models/gemini-embedding-2';
export const DEFAULT_STORE_BUDGET_MB = 950;
export const MAX_FILE_BYTES = 100 * 1024 * 1024; // 100 MB per-file safety limit
export const INDEX_ESTIMATE_MULTIPLIER = 3;

export const DEFAULT_GATE_RESOURCES_INCLUDE = [
  'PYQs',
  'PW resources',
  'Books/GATE Overflow for GATE CSE pyqs.pdf',
  'Syllabus',
];

const EXCLUDED_DIR_NAMES = new Set([
  'go classes extra lectures',
  'rbr',
  'm.tech interview',
]);

const ALLOWLISTED_MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

// Verified GATE CSE aliases for E:\GATE Utsav folder & file names.
// Canonical db.json codes: EM, DL, COA, PDS, ALGO, TOC, CD, OS, DBMS, CN, AE.
const GATE_SUBJECT_ALIASES: Array<{ code: string; patterns: RegExp[] }> = [
  { code: 'DL', patterns: [/\bdeld\b/, /\bdigital\s+logic\b/, /\bdigital\s+electronics\b/] },
  {
    code: 'PDS',
    patterns: [
      /\bpds\b/,
      /\bdata\s+structures?\b/,
      /\bc\s+programming\b/,
      /\bprogramming\b/,
      /(?<![a-z0-9])ds(?![a-z0-9])/,
    ],
  },
  {
    code: 'EM',
    patterns: [
      /\bdiscrete\b/,
      /\bengg\.?\s*maths?\b/,
      /\bengineering\s+math(?:ematics)?\b/,
      /\blinear\s+algebra\b/,
      /\bprobability\b/,
      /\bcalculus\b/,
      /(?<![a-z0-9])dm(?![a-z0-9])/,
      /(?<![a-z0-9])em(?![a-z0-9])/,
    ],
  },
  { code: 'CD', patterns: [/\bcompiler(?:\s+design)?\b/, /(?<![a-z0-9])cd(?![a-z0-9])/] },
  {
    code: 'AE',
    patterns: [
      /\bgeneral\s+aptitude\b/,
      /\bgen\.?\s*apti(?:tude)?\b/,
      /\baptitude\b/,
      /\bapti\b/,
      /(?<![a-z0-9])ga(?![a-z0-9])/,
      /(?<![a-z0-9])ae(?![a-z0-9])/,
    ],
  },
  {
    code: 'OS',
    patterns: [/\boperating\s+systems?\b/, /(?<![a-z0-9])os(?![a-z0-9])/],
  },
  {
    code: 'DBMS',
    patterns: [/\bdatabases?\b/, /\bdbms\b/],
  },
  {
    code: 'CN',
    patterns: [/\bcomputer\s+networks?\b/, /\bnetworks?\b/, /(?<![a-z0-9])cn(?![a-z0-9])/],
  },
  {
    code: 'COA',
    patterns: [
      /\bcomputer\s+organi[sz]ation\b/,
      /\bcoa\b/,
      /(?<![a-z0-9])co(?![a-z0-9])/,
    ],
  },
  {
    code: 'TOC',
    patterns: [/\btheory\s+of\s+computation\b/, /\bautomata\b/, /\btoc\b/],
  },
  {
    code: 'ALGO',
    patterns: [/\balgorithms?\b/, /\balgo\b/],
  },
];

const CROSS_SUBJECT_PATTERNS = [
  /^pyqs\/filter1_volume/i,
  /^books\/gate overflow for gate cse pyqs\.pdf$/i,
  /^syllabus\//i,
];

export interface FileSearchOperationLike {
  done?: boolean;
  name?: string;
  response?: {
    documentName?: string;
  };
  error?: { message?: string };
}

export interface FileSearchClientLike {
  fileSearchStores: {
    create(params: { config?: Record<string, unknown> }): Promise<{ name?: string }>;
    uploadToFileSearchStore(params: {
      fileSearchStoreName: string;
      file: string;
      config?: Record<string, unknown>;
    }): Promise<FileSearchOperationLike>;
    delete?(params: { name: string; config?: Record<string, unknown> }): Promise<unknown>;
  };
  operations: {
    get(params: { operation: FileSearchOperationLike }): Promise<FileSearchOperationLike>;
  };
}

export interface DiscoveredResource {
  relativePath: string;
  absolutePath: string;
  sizeBytes: number;
  mimeType: string;
  subjectCode: string;
}

export interface SkippedResource {
  relativePath: string;
  sizeBytes: number;
  reason: string;
}

export interface ScanResourcesResult {
  sourceDir: string;
  includeEntries: string[];
  candidates: DiscoveredResource[];
  skipped: SkippedResource[];
  totalCandidateBytes: number;
  estimatedStoreMB: number;
}

export interface IndexResourcesOptions {
  sourceDir?: string;
  includeEntries?: string[];
  subjects?: Subject[];
  dryRun?: boolean;
  reindex?: boolean;
  trigger?: 'startup' | 'manual' | 'cli';
  budgetCapMB?: number;
  clientFactory?: (apiKey: string) => Promise<FileSearchClientLike> | FileSearchClientLike;
  pollIntervalMs?: number;
  maxPollAttempts?: number;
}

export interface IndexResourcesResult {
  manifest: PyqIndexManifest;
  run: AutoIndexRunSummary;
  dryRun: boolean;
  candidates: DiscoveredResource[];
  skipped: SkippedResource[];
}

let indexingInFlight: Promise<IndexResourcesResult> | null = null;
let activeIndexingProgress: { done: number; total: number; currentFile?: string } | null = null;

export function getIndexingState(): {
  isIndexing: boolean;
  indexingProgress?: { done: number; total: number; currentFile?: string };
} {
  return {
    isIndexing: indexingInFlight !== null,
    ...(activeIndexingProgress ? { indexingProgress: { ...activeIndexingProgress } } : {}),
  };
}

function resolveDataDir(): string {
  return process.env.GCC_DATA_DIR
    ? path.resolve(process.env.GCC_DATA_DIR)
    : path.join(process.cwd(), 'server', 'data');
}

export function getPyqIndexPath(): string {
  return path.join(resolveDataDir(), 'pyq-index.json');
}

export function createEmptyPyqManifest(sourceDir?: string): PyqIndexManifest {
  return {
    version: 1,
    embeddingModel: EMBEDDING_MODEL,
    sourceDir,
    files: [],
  };
}

export function readPyqIndexManifest(): PyqIndexManifest {
  const manifestPath = getPyqIndexPath();
  if (!fs.existsSync(manifestPath)) {
    return createEmptyPyqManifest(readEnvValue('GATE_RESOURCES_DIR') ?? undefined);
  }
  try {
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf-8')) as Partial<PyqIndexManifest>;
    return {
      version: typeof raw.version === 'number' && Number.isFinite(raw.version) ? raw.version : 1,
      storeName: typeof raw.storeName === 'string' && raw.storeName.trim() ? raw.storeName : undefined,
      embeddingModel:
        typeof raw.embeddingModel === 'string' && raw.embeddingModel.trim()
          ? raw.embeddingModel
          : EMBEDDING_MODEL,
      sourceDir: typeof raw.sourceDir === 'string' ? raw.sourceDir : undefined,
      lastScannedAt: typeof raw.lastScannedAt === 'string' ? raw.lastScannedAt : undefined,
      lastIndexedAt: typeof raw.lastIndexedAt === 'string' ? raw.lastIndexedAt : undefined,
      lastAutoIndexRun: raw.lastAutoIndexRun,
      files: Array.isArray(raw.files) ? raw.files : [],
    };
  } catch {
    return createEmptyPyqManifest(readEnvValue('GATE_RESOURCES_DIR') ?? undefined);
  }
}

export function savePyqIndexManifest(manifest: PyqIndexManifest): void {
  writeFileDurable(getPyqIndexPath(), `${JSON.stringify(manifest, null, 2)}\n`);
}

export function parseIncludeList(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [...DEFAULT_GATE_RESOURCES_INCLUDE];
  const entries = raw
    .split(/[;\r\n]+/)
    .map((s) => s.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
    .filter(Boolean);
  return entries.length > 0 ? [...new Set(entries)] : [...DEFAULT_GATE_RESOURCES_INCLUDE];
}

export function readConfiguredIncludeList(): string[] {
  return parseIncludeList(readEnvValue('GATE_RESOURCES_INCLUDE'));
}

export function readConfiguredResourcesDir(): string | null {
  return readEnvValue('GATE_RESOURCES_DIR');
}

export function readAutoIndexEnabled(): boolean {
  const raw = readEnvValue('PYQ_AUTO_INDEX');
  if (raw === null) return true;
  return raw.toLowerCase() !== 'false' && raw !== '0';
}

export function readStoreBudgetCapMB(): number {
  const raw = readEnvValue('PYQ_STORE_BUDGET_MB');
  if (!raw) return DEFAULT_STORE_BUDGET_MB;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_STORE_BUDGET_MB;
  return Math.min(20_000, Math.round(parsed));
}

export function estimateIndexedMB(rawBytes: number): number {
  const mb = (Math.max(0, rawBytes) * INDEX_ESTIMATE_MULTIPLIER) / (1024 * 1024);
  return Math.round(mb * 10) / 10;
}

/**
 * GateOverflow PYQs inside the `PYQs/` folder are permanently retained in the cloud:
 * never deleted during `--reindex`, never dropped when excluded from allowlist scans,
 * and never dropped if temporarily missing locally.
 */
export function isProtectedCloudResource(relativePath: string): boolean {
  const posix = relativePath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
  return posix.startsWith('pyqs/');
}

function toPosixRelative(rootDir: string, targetPath: string): string {
  return path.relative(rootDir, targetPath).split(path.sep).join('/');
}

/**
 * Verifies `candidatePath` resolves strictly inside `rootReal` to block traversal
 * and symlink escapes out of GATE_RESOURCES_DIR.
 */
function isContainedInside(rootReal: string, candidatePath: string): boolean {
  try {
    const candidateReal = fs.realpathSync(candidatePath);
    const rel = path.relative(rootReal, candidateReal);
    if (!rel) return true;
    return !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/**
 * Tags a relative resource path with a canonical GATE subject code (or GENERAL
 * for combo folders / cross-subject volumes so File Search filters never miss them).
 */
export function tagResourceSubject(relativePath: string, subjects: Subject[] = []): string {
  const posix = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  for (const re of CROSS_SUBJECT_PATTERNS) {
    if (re.test(posix)) return 'GENERAL';
  }

  const normalized = normalizeText(posix);
  const matchedCodes = new Set<string>();

  for (const entry of GATE_SUBJECT_ALIASES) {
    if (entry.patterns.some((re) => re.test(normalized))) {
      matchedCodes.add(entry.code);
    }
  }

  // Also check explicit combo patterns like "Algo+DS" or "TOC+COMPILER"
  if (matchedCodes.size === 0 && subjects.length > 0) {
    const segments = posix.split('/').map((seg) => seg.replace(/\.[^.]+$/, ''));
    for (const seg of segments) {
      const hit = resolveSubject(seg, subjects);
      if (hit) matchedCodes.add(hit.subject.code.toUpperCase());
    }
  }

  if (matchedCodes.size === 1) {
    return [...matchedCodes][0];
  }
  return 'GENERAL';
}

function hashFileReadOnly(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function isHiddenOrLockName(name: string): boolean {
  return name.startsWith('.') || name.startsWith('~$');
}

function isExcludedDirectory(name: string): boolean {
  return EXCLUDED_DIR_NAMES.has(name.trim().toLowerCase());
}

/**
 * Strictly read-only walk of the allowlisted entries inside `sourceDir`.
 * Uses ONLY readdirSync, statSync, realpathSync, and createReadStream (later during hashing).
 */
export function scanGateResources(
  sourceDir: string,
  includeEntries: string[] = DEFAULT_GATE_RESOURCES_INCLUDE,
  subjects: Subject[] = [],
): ScanResourcesResult {
  const candidates: DiscoveredResource[] = [];
  const skipped: SkippedResource[] = [];
  const seenRelPaths = new Set<string>();

  if (!sourceDir || !fs.existsSync(sourceDir)) {
    return {
      sourceDir,
      includeEntries,
      candidates,
      skipped,
      totalCandidateBytes: 0,
      estimatedStoreMB: 0,
    };
  }

  let rootReal: string;
  try {
    rootReal = fs.realpathSync(sourceDir);
  } catch {
    return {
      sourceDir,
      includeEntries,
      candidates,
      skipped,
      totalCandidateBytes: 0,
      estimatedStoreMB: 0,
    };
  }

  const visitFile = (absPath: string, name: string) => {
    if (!isContainedInside(rootReal, absPath)) {
      skipped.push({ relativePath: name, sizeBytes: 0, reason: 'outside_root_or_symlink' });
      return;
    }
    const relPath = toPosixRelative(rootReal, fs.realpathSync(absPath));
    if (seenRelPaths.has(relPath)) return;
    seenRelPaths.add(relPath);

    let stat: fs.Stats;
    try {
      stat = fs.statSync(absPath);
    } catch {
      skipped.push({ relativePath: relPath, sizeBytes: 0, reason: 'stat_failed' });
      return;
    }
    if (!stat.isFile()) return;

    if (isHiddenOrLockName(name)) {
      skipped.push({ relativePath: relPath, sizeBytes: stat.size, reason: 'hidden_or_lock' });
      return;
    }
    if (stat.size === 0) {
      skipped.push({ relativePath: relPath, sizeBytes: 0, reason: 'empty_file' });
      return;
    }
    const ext = path.extname(name).toLowerCase();
    const mimeType = ALLOWLISTED_MIME_BY_EXT[ext];
    if (!mimeType) {
      skipped.push({ relativePath: relPath, sizeBytes: stat.size, reason: 'unsupported_extension' });
      return;
    }
    if (stat.size > MAX_FILE_BYTES) {
      skipped.push({ relativePath: relPath, sizeBytes: stat.size, reason: 'exceeds_100mb_limit' });
      return;
    }

    candidates.push({
      relativePath: relPath,
      absolutePath: absPath,
      sizeBytes: stat.size,
      mimeType,
      subjectCode: tagResourceSubject(relPath, subjects),
    });
  };

  const walkDir = (dirPath: string) => {
    if (!isContainedInside(rootReal, dirPath)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (isHiddenOrLockName(entry.name)) {
        const full = path.join(dirPath, entry.name);
        skipped.push({
          relativePath: toPosixRelative(rootReal, full),
          sizeBytes: 0,
          reason: 'hidden_or_lock',
        });
        continue;
      }
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (isExcludedDirectory(entry.name)) {
          skipped.push({
            relativePath: toPosixRelative(rootReal, full),
            sizeBytes: 0,
            reason: 'excluded_directory',
          });
          continue;
        }
        walkDir(full);
      } else if (entry.isFile()) {
        visitFile(full, entry.name);
      } else if (entry.isSymbolicLink()) {
        // Resolve carefully without ever escaping rootReal
        if (!isContainedInside(rootReal, full)) {
          skipped.push({
            relativePath: toPosixRelative(rootReal, full),
            sizeBytes: 0,
            reason: 'outside_root_or_symlink',
          });
          continue;
        }
        try {
          const st = fs.statSync(full);
          if (st.isDirectory()) {
            if (!isExcludedDirectory(entry.name)) walkDir(full);
          } else if (st.isFile()) {
            visitFile(full, entry.name);
          }
        } catch {
          skipped.push({
            relativePath: toPosixRelative(rootReal, full),
            sizeBytes: 0,
            reason: 'broken_symlink',
          });
        }
      }
    }
  };

  for (const rawEntry of includeEntries) {
    const clean = rawEntry.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (!clean) continue;
    const candidate = path.resolve(rootReal, clean);
    if (!isContainedInside(rootReal, candidate)) {
      skipped.push({ relativePath: clean, sizeBytes: 0, reason: 'outside_root_or_missing' });
      continue;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(candidate);
    } catch {
      continue;
    }
    if (stat.isDirectory()) {
      if (isExcludedDirectory(path.basename(candidate))) {
        skipped.push({ relativePath: clean, sizeBytes: 0, reason: 'excluded_directory' });
        continue;
      }
      walkDir(candidate);
    } else if (stat.isFile()) {
      visitFile(candidate, path.basename(candidate));
    }
  }

  candidates.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const totalCandidateBytes = candidates.reduce((sum, f) => sum + f.sizeBytes, 0);

  return {
    sourceDir: rootReal,
    includeEntries,
    candidates,
    skipped,
    totalCandidateBytes,
    estimatedStoreMB: estimateIndexedMB(totalCandidateBytes),
  };
}

export function isOfflineNetworkError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  const causeCode =
    err && typeof err === 'object' && 'cause' in err && err.cause && typeof err.cause === 'object'
      ? String((err.cause as { code?: unknown }).code ?? '')
      : '';
  const combined = `${msg} ${causeCode}`.toLowerCase();
  return (
    combined.includes('enotfound') ||
    combined.includes('eai_again') ||
    combined.includes('econnrefused') ||
    combined.includes('econnreset') ||
    combined.includes('etimedout') ||
    combined.includes('fetch failed') ||
    combined.includes('networkerror') ||
    combined.includes('socket hang up')
  );
}

async function defaultClientFactory(apiKey: string): Promise<FileSearchClientLike> {
  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey });
  return client as unknown as FileSearchClientLike;
}

function makeRunSummary(
  trigger: 'startup' | 'manual' | 'cli',
  startedAt: string,
  status: AutoIndexRunSummary['status'],
  uploadedCount: number,
  skippedCount: number,
  errorCount: number,
  estimatedStoreMB: number,
  message: string,
): AutoIndexRunSummary {
  return {
    runId: crypto.randomUUID(),
    trigger,
    status,
    startedAt,
    finishedAt: new Date().toISOString(),
    uploadedCount,
    skippedCount,
    errorCount,
    estimatedStoreMB,
    message,
  };
}

async function executeIndexRun(options: IndexResourcesOptions): Promise<IndexResourcesResult> {
  const startedAt = new Date().toISOString();
  const trigger = options.trigger ?? 'manual';
  const dryRun = Boolean(options.dryRun);
  const reindex = Boolean(options.reindex);
  const sourceDir = options.sourceDir ?? readConfiguredResourcesDir() ?? '';
  const includeEntries = options.includeEntries ?? readConfiguredIncludeList();
  const budgetCapMB = options.budgetCapMB ?? readStoreBudgetCapMB();
  const pollIntervalMs = options.pollIntervalMs ?? 2000;
  const maxPollAttempts = options.maxPollAttempts ?? 60;

  const currentManifest = readPyqIndexManifest();

  if (!sourceDir || !fs.existsSync(sourceDir)) {
    const run = makeRunSummary(
      trigger,
      startedAt,
      'error',
      0,
      0,
      1,
      computeIndexedSummary(currentManifest).estimatedStoreMB,
      sourceDir
        ? `Resources folder not found: ${sourceDir}`
        : 'GATE_RESOURCES_DIR is not configured in server/.env.',
    );
    if (!dryRun) {
      currentManifest.lastAutoIndexRun = run;
      savePyqIndexManifest(currentManifest);
    }
    return { manifest: currentManifest, run, dryRun, candidates: [], skipped: [] };
  }

  const scan = scanGateResources(sourceDir, includeEntries, options.subjects ?? []);

  if (dryRun) {
    const run = makeRunSummary(
      trigger,
      startedAt,
      'noop',
      0,
      scan.skipped.length,
      0,
      scan.estimatedStoreMB,
      `Dry-run found ${scan.candidates.length} allowlisted file(s) (~${scan.estimatedStoreMB} MB est. indexed), ${scan.skipped.length} skipped.`,
    );
    return {
      manifest: {
        ...currentManifest,
        sourceDir: scan.sourceDir,
        lastScannedAt: run.finishedAt,
      },
      run,
      dryRun: true,
      candidates: scan.candidates,
      skipped: scan.skipped,
    };
  }

  const apiKey = readEnvValue('GEMINI_API_KEY');
  if (!apiKey) {
    const run = makeRunSummary(
      trigger,
      startedAt,
      'error',
      0,
      scan.skipped.length,
      1,
      computeIndexedSummary(currentManifest).estimatedStoreMB,
      'GEMINI_API_KEY is not configured in server/.env.',
    );
    currentManifest.lastAutoIndexRun = run;
    currentManifest.lastScannedAt = run.finishedAt;
    savePyqIndexManifest(currentManifest);
    return {
      manifest: currentManifest,
      run,
      dryRun: false,
      candidates: scan.candidates,
      skipped: scan.skipped,
    };
  }

  // Protected GateOverflow PYQs in `PYQs/` are never removed from the cloud, even on --reindex
  const hasProtectedIndexed = currentManifest.files.some(
    (entry) =>
      entry.status === 'indexed' &&
      Boolean(entry.documentName) &&
      isProtectedCloudResource(entry.relativePath),
  );

  // Build hash map from previous manifest (preserve protected PYQs even on --reindex)
  const existingBySha = new Map<string, PyqIndexFileEntry>();
  const existingByRel = new Map<string, PyqIndexFileEntry>();
  for (const entry of currentManifest.files) {
    if (entry.status !== 'indexed' || !entry.documentName || !entry.sha256) continue;
    if (!reindex || isProtectedCloudResource(entry.relativePath)) {
      existingBySha.set(entry.sha256, entry);
      existingByRel.set(entry.relativePath, entry);
    }
  }

  // Hash all allowlisted candidates strictly read-only
  const hashed: Array<DiscoveredResource & { sha256: string }> = [];
  for (const item of scan.candidates) {
    const sha256 = await hashFileReadOnly(item.absolutePath);
    hashed.push({ ...item, sha256 });
  }

  // Determine which files actually need uploading
  const seenShaThisRun = new Set<string>(existingBySha.keys());
  const nextFiles: PyqIndexFileEntry[] = [];
  const toUpload: Array<DiscoveredResource & { sha256: string }> = [];
  let alreadyIndexedBytes = 0;

  // Preserve indexed entries outside this run's include list (e.g., startup scanning PW resources only),
  // and always preserve protected PYQs even if excluded from includeEntries or missing locally.
  const scannedRelSet = new Set(hashed.map((h) => h.relativePath));
  for (const prev of currentManifest.files) {
    if (prev.status !== 'indexed' || !prev.documentName) continue;
    if (scannedRelSet.has(prev.relativePath)) continue;
    if (!reindex || isProtectedCloudResource(prev.relativePath)) {
      nextFiles.push(prev);
      alreadyIndexedBytes += prev.sizeBytes;
    }
  }

  for (const item of hashed) {
    const prevRel = existingByRel.get(item.relativePath);
    if (prevRel && prevRel.sha256 === item.sha256 && prevRel.documentName) {
      nextFiles.push({ ...prevRel, subjectCode: item.subjectCode, sizeBytes: item.sizeBytes });
      alreadyIndexedBytes += item.sizeBytes;
      continue;
    }
    if (seenShaThisRun.has(item.sha256)) {
      const dupeSource = existingBySha.get(item.sha256);
      nextFiles.push({
        relativePath: item.relativePath,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        mimeType: item.mimeType,
        subjectCode: item.subjectCode,
        status: 'skipped',
        reason: dupeSource ? `duplicate_of:${dupeSource.relativePath}` : 'duplicate_content',
      });
      continue;
    }
    seenShaThisRun.add(item.sha256);
    toUpload.push(item);
  }

  // Add skipped entries for visibility in manifest (kept lean by omitting excluded dirs if noisy? keep all for audit)
  for (const sk of scan.skipped) {
    if (sk.reason === 'unsupported_extension' || sk.reason === 'empty_file' || sk.reason === 'exceeds_100mb_limit') {
      nextFiles.push({
        relativePath: sk.relativePath,
        sizeBytes: sk.sizeBytes,
        sha256: '',
        mimeType: '',
        subjectCode: tagResourceSubject(sk.relativePath, options.subjects ?? []),
        status: 'skipped',
        reason: sk.reason,
      });
    }
  }

  // Quiet noop if nothing to upload and not reindexing
  if (toUpload.length === 0 && !reindex) {
    const estMB = estimateIndexedMB(alreadyIndexedBytes);
    const updatedManifest: PyqIndexManifest = {
      ...currentManifest,
      embeddingModel: EMBEDDING_MODEL,
      sourceDir: scan.sourceDir,
      lastScannedAt: new Date().toISOString(),
      files: nextFiles,
    };
    const run = makeRunSummary(
      trigger,
      startedAt,
      'noop',
      0,
      scan.skipped.length,
      0,
      estMB,
      `No new or changed files to index (${estMB} / ${budgetCapMB} MB est.).`,
    );
    updatedManifest.lastAutoIndexRun = run;
    savePyqIndexManifest(updatedManifest);
    return { manifest: updatedManifest, run, dryRun: false, candidates: scan.candidates, skipped: scan.skipped };
  }

  // Connect to Gemini client and ensure store exists (never replace a store holding protected PYQs)
  const factory = options.clientFactory ?? defaultClientFactory;
  let client: FileSearchClientLike;
  let storeName = reindex && !hasProtectedIndexed ? undefined : currentManifest.storeName;
  let version = currentManifest.version;

  try {
    client = await factory(apiKey);
    if (!storeName) {
      const created = await client.fileSearchStores.create({
        config: {
          displayName: 'gatetrack-gate-resources',
        },
      });
      if (!created?.name) {
        throw new Error('Gemini File Search store creation returned no store name.');
      }
      storeName = created.name;
      version = currentManifest.version + (reindex ? 1 : 0);
    }
  } catch (err) {
    const offline = isOfflineNetworkError(err);
    const estMB = estimateIndexedMB(alreadyIndexedBytes);
    const run = makeRunSummary(
      trigger,
      startedAt,
      offline ? 'offline' : 'error',
      0,
      scan.skipped.length,
      1,
      estMB,
      offline
        ? 'Offline — skipped File Search indexing.'
        : err instanceof Error
          ? err.message
          : 'Failed to initialize File Search store.',
    );
    const failedManifest: PyqIndexManifest = {
      ...currentManifest,
      lastScannedAt: run.finishedAt,
      lastAutoIndexRun: run,
    };
    savePyqIndexManifest(failedManifest);
    return { manifest: failedManifest, run, dryRun: false, candidates: scan.candidates, skipped: scan.skipped };
  }

  let uploadedCount = 0;
  let errorCount = 0;
  let budgetExceeded = false;
  let offlineHit = false;
  let runningBytes = alreadyIndexedBytes;

  activeIndexingProgress = { done: 0, total: toUpload.length };

  for (let idx = 0; idx < toUpload.length; idx += 1) {
    const item = toUpload[idx];
    activeIndexingProgress = { done: idx, total: toUpload.length, currentFile: item.relativePath };
    const projectedMB = estimateIndexedMB(runningBytes + item.sizeBytes);
    if (projectedMB > budgetCapMB) {
      budgetExceeded = true;
      nextFiles.push({
        relativePath: item.relativePath,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        mimeType: item.mimeType,
        subjectCode: item.subjectCode,
        status: 'skipped',
        reason: 'budget_exceeded',
      });
      continue;
    }

    try {
      let op = await client.fileSearchStores.uploadToFileSearchStore({
        fileSearchStoreName: storeName,
        file: item.absolutePath,
        config: {
          displayName: item.relativePath,
          mimeType: item.mimeType,
          customMetadata: [
            { key: 'subject', stringValue: item.subjectCode },
            { key: 'relativePath', stringValue: item.relativePath },
          ],
        },
      });
      let attempts = 0;
      while (!op.done && attempts < maxPollAttempts) {
        await new Promise((r) => setTimeout(r, pollIntervalMs));
        op = await client.operations.get({ operation: op });
        attempts += 1;
      }
      if (!op.done) {
        throw new Error(`Timed out waiting for File Search import of ${item.relativePath}.`);
      }
      if (op.error?.message) {
        throw new Error(op.error.message);
      }

      const documentName = op.response?.documentName ?? `${storeName}/documents/${item.sha256.slice(0, 16)}`;
      nextFiles.push({
        relativePath: item.relativePath,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        mimeType: item.mimeType,
        subjectCode: item.subjectCode,
        status: 'indexed',
        documentName,
        indexedAt: new Date().toISOString(),
      });
      uploadedCount += 1;
      runningBytes += item.sizeBytes;
      // Persist incrementally so long uploads never lose already-indexed files
      savePyqIndexManifest({
        version: uploadedCount > 0 && !reindex ? currentManifest.version : version,
        storeName,
        embeddingModel: EMBEDDING_MODEL,
        sourceDir: scan.sourceDir,
        lastScannedAt: new Date().toISOString(),
        lastIndexedAt: new Date().toISOString(),
        lastAutoIndexRun: currentManifest.lastAutoIndexRun,
        files: nextFiles,
      });
    } catch (err) {
      errorCount += 1;
      if (isOfflineNetworkError(err)) {
        offlineHit = true;
      }
      nextFiles.push({
        relativePath: item.relativePath,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        mimeType: item.mimeType,
        subjectCode: item.subjectCode,
        status: 'error',
        reason: err instanceof Error ? err.message : 'upload_failed',
      });
      if (offlineHit) {
        // Don't churn through the rest of the queue while offline
        break;
      }
    }
    activeIndexingProgress = { done: idx + 1, total: toUpload.length, currentFile: item.relativePath };
  }

  // Delete previous store best-effort on successful reindex when we created a brand new store
  // (hard guard: never delete a store that contains protected GateOverflow PYQs from PYQs/).
  if (
    reindex &&
    !hasProtectedIndexed &&
    currentManifest.storeName &&
    currentManifest.storeName !== storeName &&
    uploadedCount > 0 &&
    client.fileSearchStores.delete
  ) {
    try {
      await client.fileSearchStores.delete({ name: currentManifest.storeName, config: { force: true } });
    } catch {
      // Non-fatal cleanup
    }
  }

  const finishedAt = new Date().toISOString();
  const estMB = estimateIndexedMB(runningBytes);
  let status: AutoIndexRunSummary['status'] = 'ok';
  let message = `Indexed ${uploadedCount} new file(s) (${estMB} / ${budgetCapMB} MB est.).`;

  if (budgetExceeded && uploadedCount === 0 && errorCount === 0) {
    status = 'budget_exceeded';
    message = `Auto-index paused: File Search budget cap reached (${estMB} / ${budgetCapMB} MB).`;
  } else if (budgetExceeded) {
    status = 'budget_exceeded';
    message = `Indexed ${uploadedCount} file(s), then paused at budget cap (${estMB} / ${budgetCapMB} MB).`;
  } else if (offlineHit && uploadedCount === 0) {
    status = 'offline';
    message = 'Offline — skipped File Search indexing.';
  } else if (errorCount > 0 && uploadedCount > 0) {
    status = 'partial';
    message = `Indexed ${uploadedCount} file(s), ${errorCount} failed — check Settings → Recall AI.`;
  } else if (errorCount > 0 && uploadedCount === 0) {
    status = 'error';
    message = `Indexing failed for ${errorCount} file(s) — check Settings → Recall AI.`;
  }

  const run = makeRunSummary(
    trigger,
    startedAt,
    status,
    uploadedCount,
    scan.skipped.length,
    errorCount,
    estMB,
    message,
  );

  const nextManifest: PyqIndexManifest = {
    version: uploadedCount > 0 && !reindex ? currentManifest.version : version,
    storeName,
    embeddingModel: EMBEDDING_MODEL,
    sourceDir: scan.sourceDir,
    lastScannedAt: finishedAt,
    lastIndexedAt: uploadedCount > 0 ? finishedAt : currentManifest.lastIndexedAt,
    lastAutoIndexRun: run,
    files: nextFiles,
  };
  savePyqIndexManifest(nextManifest);

  return {
    manifest: nextManifest,
    run,
    dryRun: false,
    candidates: scan.candidates,
    skipped: scan.skipped,
  };
}

/**
 * Serializes indexing runs so startup auto-index and manual Scan & Index never overlap.
 */
export function indexGateResources(options: IndexResourcesOptions = {}): Promise<IndexResourcesResult> {
  if (options.dryRun) {
    return executeIndexRun(options);
  }
  if (indexingInFlight) {
    return indexingInFlight;
  }
  indexingInFlight = executeIndexRun(options).finally(() => {
    indexingInFlight = null;
    activeIndexingProgress = null;
  });
  return indexingInFlight;
}

export function computeIndexedSummary(manifest: PyqIndexManifest): {
  indexedFileCount: number;
  skippedFileCount: number;
  errorFileCount: number;
  totalIndexedBytes: number;
  estimatedStoreMB: number;
} {
  let indexedFileCount = 0;
  let skippedFileCount = 0;
  let errorFileCount = 0;
  let totalIndexedBytes = 0;

  for (const f of manifest.files) {
    if (f.status === 'indexed') {
      indexedFileCount += 1;
      totalIndexedBytes += f.sizeBytes;
    } else if (f.status === 'skipped') {
      skippedFileCount += 1;
    } else if (f.status === 'error') {
      errorFileCount += 1;
    }
  }

  return {
    indexedFileCount,
    skippedFileCount,
    errorFileCount,
    totalIndexedBytes,
    estimatedStoreMB: estimateIndexedMB(totalIndexedBytes),
  };
}

/**
 * Non-blocking startup auto-indexer watching `PW resources\` (or configured include entry).
 * Never throws and never stalls server startup.
 */
export async function runStartupAutoIndexIfEnabled(
  options: Omit<IndexResourcesOptions, 'trigger' | 'dryRun'> = {},
): Promise<IndexResourcesResult | null> {
  try {
    if (!readAutoIndexEnabled()) return null;
    const apiKey = readEnvValue('GEMINI_API_KEY');
    const sourceDir = options.sourceDir ?? readConfiguredResourcesDir();
    if (!apiKey || !sourceDir || !fs.existsSync(sourceDir)) return null;

    const configuredInclude = options.includeEntries ?? readConfiguredIncludeList();
    const pwOnly = configuredInclude.filter(
      (entry) => entry.replace(/\\/g, '/').toLowerCase().includes('pw resources'),
    );
    const includeEntries = pwOnly.length > 0 ? pwOnly : ['PW resources'];

    return await indexGateResources({
      ...options,
      sourceDir,
      includeEntries,
      trigger: 'startup',
      dryRun: false,
    });
  } catch (err) {
    console.warn('[GCC] Startup PW resources auto-index failed:', err instanceof Error ? err.message : err);
    return null;
  }
}
