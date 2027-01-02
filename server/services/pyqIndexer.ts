import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  GaCategory,
  GateBranchCode,
  PyqCropSegment,
  PyqDifficulty,
  PyqIndex,
  PyqIndexTopic,
  PyqIndexWarning,
  PyqPaperSummary,
  PyqPdfSource,
  PyqQuestion,
  PyqQuestionLink,
  PyqQuestionType,
} from '../types.js';
import { classifyGaTopic } from '../fixtures/branchSyllabi/ga.js';
import { writeFileDurable } from './fsUtils.js';
import { getActiveDataDir } from './pyqPaths.js';
import { detectBranchesFromText, getReleaseFamilyKey, sanitizeHttpUrl } from './pyqShared.js';
import { normalizeText } from './subjectMatch.js';
import { getPyqPdfsDir, resolveLocalResourcesDir } from './pyqFetcher.js';

export { sanitizeHttpUrl };

export const PYQ_INDEX_SCHEMA_VERSION = 2;
const MIN_CROP_PX = 40;
const MAX_CROP_PAGES = 2.5;

export function getPyqIndexPath(): string {
  return path.join(getActiveDataDir(), 'pyq-index.json');
}

interface CachedIndex {
  mtimeMs: number;
  indexPath: string;
  index: PyqIndex;
}

let cachedIndex: CachedIndex | null = null;

export function invalidatePyqIndexCache(): void {
  cachedIndex = null;
}

/**
 * Lazy-loads `pyq-index.json` on first call and caches in memory with `mtime` invalidation.
 */
export function loadPyqIndex(): PyqIndex | null {
  const indexPath = getPyqIndexPath();
  if (!fs.existsSync(indexPath)) {
    cachedIndex = null;
    return null;
  }
  try {
    const stat = fs.statSync(indexPath);
    if (
      cachedIndex &&
      cachedIndex.indexPath === indexPath &&
      cachedIndex.mtimeMs === stat.mtimeMs
    ) {
      return cachedIndex.index;
    }
    const raw = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as PyqIndex;
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.questions)) {
      return null;
    }
    cachedIndex = { mtimeMs: stat.mtimeMs, indexPath, index: raw };
    return raw;
  } catch {
    return null;
  }
}

export function savePyqIndex(index: PyqIndex): void {
  fs.mkdirSync(getActiveDataDir(), { recursive: true });
  const indexPath = getPyqIndexPath();
  writeFileDurable(indexPath, JSON.stringify(index));
  try {
    const stat = fs.statSync(indexPath);
    cachedIndex = { mtimeMs: stat.mtimeMs, indexPath, index };
  } catch {
    cachedIndex = null;
  }
}

export function makeTopicSlug(subjectHint: string, topicHint: string): string {
  const raw = normalizeText(`${subjectHint} ${topicHint}`).replace(/\s+/g, '-');
  return raw.slice(0, 80) || 'unassigned-general';
}

export function parseAnswerKeyAndType(rawAnswer: string): {
  answerKey?: string;
  hasKey: boolean;
  questionType: PyqQuestionType;
} {
  const cleaned = rawAnswer.trim().replace(/\s+/g, ' ');
  if (!cleaned || /^n\/?a$/i.test(cleaned) || /^mta$/i.test(cleaned) || cleaned === '-' || cleaned === '—') {
    return { hasKey: false, questionType: 'UNKNOWN' };
  }
  const upper = cleaned.toUpperCase();
  if (/^[A-D]$/.test(upper)) {
    return { answerKey: upper, hasKey: true, questionType: 'MCQ' };
  }
  if (/^[A-D](\s*[;,/]\s*[A-D])+$/.test(upper)) {
    const normalized = [...new Set(upper.split(/[;,/\s]+/).filter((x) => /^[A-D]$/.test(x)))]
      .sort()
      .join(';');
    return { answerKey: normalized, hasKey: true, questionType: 'MSQ' };
  }
  if (/^-?\d+(\.\d+)?(\s*(?::|to|-|–)\s*-?\d+(\.\d+)?)?$/i.test(cleaned)) {
    return { answerKey: cleaned, hasKey: true, questionType: 'NAT' };
  }
  return { answerKey: cleaned, hasKey: true, questionType: 'UNKNOWN' };
}

export function parseExamHeaderMeta(header: string): {
  exam: string;
  examYear?: number;
  examSet?: string;
  questionNumber?: number;
  topicPrefix?: string;
  marks: 1 | 2;
  hasExplicitMarks: boolean;
} {
  let topicPrefix: string | undefined;
  let rest = header.trim();
  const colonIdx = rest.indexOf(':');
  if (colonIdx > 0 && colonIdx < 60 && !/^GATE/i.test(rest.slice(0, colonIdx))) {
    topicPrefix = rest.slice(0, colonIdx).trim();
    rest = rest.slice(colonIdx + 1).trim();
  }

  const examMatch = rest.match(
    /(GATE\s+(?:CSE|CS|IT|DA|ECE|EC|EE|ME|CE|IN|CH|BT|XL|XE|GA)|ISRO\s+CSE|TIFR\s+CSE|UGCNET|NIELIT)/i,
  );
  const yearMatch = rest.match(/\b(19\d{2}|20\d{2})\b/);
  const setMatch = rest.match(/\b(?:Set|Paper)\s*[-:]?\s*(\d+)\b/i);
  const qNumMatch = rest.match(/Question\s*[:#]?\s*(\d+)/i);
  const isGa = /\bGA\b|General\s+Aptitude/i.test(rest);
  const hasTwoMarks = /\b2\s*Marks?\b/i.test(rest);
  const hasOneMark = /\b1\s*Marks?\b/i.test(rest);
  const marks: 1 | 2 = hasTwoMarks ? 2 : 1;

  let exam = examMatch ? examMatch[1].replace(/\s+/g, ' ').toUpperCase() : isGa ? 'GATE GA' : 'GATE';
  if (exam === 'GATE CS') exam = 'GATE CSE';

  return {
    exam,
    examYear: yearMatch ? Number(yearMatch[1]) : undefined,
    examSet: setMatch ? `Set ${setMatch[1]}` : undefined,
    questionNumber: qNumMatch ? Number(qNumMatch[1]) : undefined,
    topicPrefix,
    marks,
    hasExplicitMarks: hasTwoMarks || hasOneMark,
  };
}

/**
 * Extracts and normalizes a tag from a `https://gateoverflow.in/tag/...` annotation URL.
 * Safely decodes double-encoded sequences (`set-theory%26algebra`), collapses `+`/`_`/spaces
 * to single hyphens, lowercases, and drops empty fragments.
 */
export function normalizeTagFromUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (!/gateoverflow\.in$/i.test(parsed.hostname)) return null;
    const m = parsed.pathname.match(/^\/tag\/(.+)$/i);
    if (!m) return null;
    let raw = m[1].replace(/\+/g, ' ');
    for (let i = 0; i < 2; i += 1) {
      try {
        const decoded = decodeURIComponent(raw);
        if (decoded === raw) break;
        raw = decoded;
      } catch {
        break;
      }
    }
    const slug = raw
      .trim()
      .toLowerCase()
      .replace(/[_\s]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    return slug || null;
  } catch {
    return null;
  }
}

export interface DerivedTagMeta {
  marks?: 1 | 2;
  questionType?: PyqQuestionType;
  difficulty?: Exclude<PyqDifficulty, 'untagged'>;
  isDescriptive: boolean;
  exam?: string;
  examYear?: number;
  examSet?: string;
  gaCategory?: Exclude<GaCategory, 'quarantined'>;
}

/**
 * Derives high-confidence structured metadata from normalized Gate Overflow tags:
 * - `one-mark` / `two-marks` -> exact marks (fixes silent default-to-1 bug!)
 * - `numerical-answers` / `multiple-selects` -> exact questionType even when unkeyed
 * - `descriptive` -> subjective/proof flag so mocks & Self-Check exclude cleanly
 * - `easy` / `normal` / `difficult` -> honest difficulty (never guessed when absent!)
 * - `gatecse-2016-set2`, `gatecse2025-set1`, `gateit-2007`, `gate2014-ae` -> exam/year/set
 * - `verbal-aptitude` / `quantitative-aptitude` / `analytical-aptitude` / `spatial-aptitude`
 */
export function deriveMetadataFromTags(tags: string[]): DerivedTagMeta {
  let marks: 1 | 2 | undefined;
  let questionType: PyqQuestionType | undefined;
  let difficulty: Exclude<PyqDifficulty, 'untagged'> | undefined;
  let isDescriptive = false;
  let exam: string | undefined;
  let examYear: number | undefined;
  let examSet: string | undefined;
  let gaCategory: Exclude<GaCategory, 'quarantined'> | undefined;

  for (const tag of tags) {
    if (tag === 'two-marks' || tag === '2-marks' || tag === '2-mark') marks = 2;
    else if (tag === 'one-mark' || tag === '1-mark') marks = marks ?? 1;

    if (tag === 'numerical-answers' || tag === 'numerical-answer-type' || tag === 'nat') {
      questionType = 'NAT';
    } else if (tag === 'multiple-selects' || tag === 'multiple-select' || tag === 'msq') {
      questionType = 'MSQ';
    }

    if (tag === 'descriptive') isDescriptive = true;

    if (tag === 'easy' || tag === 'very-easy') difficulty = 'easy';
    else if (tag === 'normal' || tag === 'moderate' || tag === 'medium') difficulty = difficulty ?? 'normal';
    else if (tag === 'difficult' || tag === 'hard' || tag === 'very-difficult' || tag === 'tricky') {
      difficulty = 'difficult';
    }

    if (tag === 'verbal-aptitude') gaCategory = 'verbal';
    else if (tag === 'quantitative-aptitude') gaCategory = gaCategory ?? 'quantitative';
    else if (tag === 'analytical-aptitude') gaCategory = gaCategory ?? 'analytical';
    else if (tag === 'spatial-aptitude') gaCategory = 'spatial';

    // Exam/year/set tags: gatecse-2016-set2, gatecse2025-set1, gateit-2007, gate2014-ae, gate1996
    const branchFirst = tag.match(/^gate-?(cse|cs|it|da|ece|ec|ee|me|ce|in|ch|bt|xl|xe|ga)-?(\d{4})(?:-?set-?(\d+))?$/);
    if (branchFirst) {
      const code = branchFirst[1].toUpperCase() === 'CS' ? 'CSE' : branchFirst[1].toUpperCase();
      if (!exam) exam = `GATE ${code}`;
      if (!examYear) examYear = Number(branchFirst[2]);
      if (branchFirst[3] && !examSet) examSet = `Set ${branchFirst[3]}`;
      continue;
    }
    const yearFirst = tag.match(/^gate-?(\d{4})(?:-?([a-z]{2,3}))?(?:-?set-?(\d+))?$/);
    if (yearFirst) {
      if (!examYear) examYear = Number(yearFirst[1]);
      if (yearFirst[2] && !exam) {
        const branchCode = yearFirst[2].toUpperCase();
        exam = branchCode === 'CS' ? 'GATE CSE' : `GATE ${branchCode}`;
      }
      if (yearFirst[3] && !examSet) examSet = `Set ${yearFirst[3]}`;
    }
  }

  return {
    marks,
    questionType,
    difficulty,
    isDescriptive,
    exam,
    examYear,
    examSet,
    gaCategory,
  };
}

export interface DiscoveredPdfCandidate {
  id: string;
  fullPath: string;
  relativePath: string;
  filename: string;
  origin: 'fetched' | 'local';
  sizeBytes: number;
  mtimeMs: number;
  role: PyqPdfSource['role'];
  branchTags: GateBranchCode[];
  releaseTag?: string;
}

function makePdfId(origin: 'fetched' | 'local', relativePath: string): string {
  const hash = crypto
    .createHash('sha1')
    .update(`${origin}:${relativePath.toLowerCase().replace(/\\/g, '/')}`)
    .digest('hex')
    .slice(0, 12);
  return `${origin}-${hash}`;
}

function inferRoleFromFilename(filename: string): PyqPdfSource['role'] {
  const lower = filename.toLowerCase();
  if (/solution|solved/.test(lower)) return 'solutions';
  if (/aptitude|\bga\b/.test(lower) && !/discrete|algorithm|coa|os|dbms/.test(lower)) return 'ga';
  if (/volume\s*[123]|filter1_volume/.test(lower)) return 'questions';
  return 'combined';
}

function inferBranchesFromFilename(filename: string): GateBranchCode[] {
  return detectBranchesFromText(filename);
}

export function isLikelyGateOverflowPdf(relPath: string): boolean {
  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  if (/syllabus|annotated\s*notes|weekly\s*quiz|complete\s*summary|standard\s*practice/.test(norm)) {
    return false;
  }
  const base = path.posix.basename(norm);
  // Skip tiny single-chapter class handouts named "... - PYQs.pdf" / "... PYQs.pdf" inside course folders
  if (/^pw\s*resources\//i.test(norm) && !/gate\s*overflow|volume\s*[123]/.test(base)) {
    return false;
  }
  return /volume\s*[123]|gate\s*overflow|aptitude\s*question\s*bank|pyq/i.test(base);
}

function walkLocalPdfs(rootDir: string, currentDir: string, out: string[], depth = 0): void {
  if (depth > 4) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(currentDir, ent.name);
    if (ent.isDirectory()) {
      walkLocalPdfs(rootDir, full, out, depth + 1);
    } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.pdf')) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      if (isLikelyGateOverflowPdf(rel)) {
        out.push(full);
      }
    }
  }
}

export function discoverPdfCandidates(): DiscoveredPdfCandidate[] {
  const candidates: DiscoveredPdfCandidate[] = [];

  // 1. Primary source: fetched PDFs in DATA_DIR/pdfs/
  const pdfsDir = getPyqPdfsDir();
  if (fs.existsSync(pdfsDir)) {
    for (const file of fs.readdirSync(pdfsDir).sort()) {
      if (file.startsWith('.tmp-') || !file.toLowerCase().endsWith('.pdf')) continue;
      const fullPath = path.join(pdfsDir, file);
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        const releaseTag = file.includes('__') ? file.split('__')[0] : undefined;
        candidates.push({
          id: makePdfId('fetched', file),
          fullPath,
          relativePath: file,
          filename: file,
          origin: 'fetched',
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          role: inferRoleFromFilename(file),
          branchTags: inferBranchesFromFilename(file),
          releaseTag,
        });
      } catch {
        // skip unreadable file
      }
    }
  }

  // 2. Fallback read-only source: GATE_RESOURCES_DIR
  const local = resolveLocalResourcesDir();
  if (local.exists && local.dirPath) {
    const foundPaths: string[] = [];
    walkLocalPdfs(local.dirPath, local.dirPath, foundPaths);
    for (const fullPath of foundPaths.sort()) {
      const rel = path.relative(local.dirPath, fullPath).replace(/\\/g, '/');
      // Respect GATE_RESOURCES_INCLUDE when configured (prefix match on relative path, not arbitrary substring)
      if (local.includePatterns.length > 0) {
        const relLower = rel.toLowerCase();
        const matched = local.includePatterns.some((pat) => {
          const normPat = pat.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
          return normPat && (relLower === normPat || relLower.startsWith(`${normPat}/`));
        });
        if (!matched) continue;
      }
      try {
        const st = fs.statSync(fullPath);
        if (!st.isFile()) continue;
        candidates.push({
          id: makePdfId('local', rel),
          fullPath,
          relativePath: rel,
          filename: path.basename(fullPath),
          origin: 'local',
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          role: inferRoleFromFilename(path.basename(fullPath)),
          branchTags: inferBranchesFromFilename(rel),
        });
      } catch {
        // skip unreadable file
      }
    }
  }

  return candidates;
}

/**
 * Safely resolves an indexed `pdfId` to its absolute path on disk (strictly allowlisted).
 * Never accepts arbitrary paths from query/route parameters.
 */
export function resolveIndexedPdfPath(pdfId: string): { path: string; source: PyqPdfSource } | null {
  const index = loadPyqIndex();
  if (!index) return null;
  const source = index.pdfs.find((p) => p.id === pdfId);
  if (!source) return null;

  if (source.origin === 'fetched') {
    const baseDir = path.resolve(getPyqPdfsDir());
    const target = path.resolve(baseDir, path.basename(source.relativePath));
    if (!target.startsWith(baseDir + path.sep) || !fs.existsSync(target)) return null;
    return { path: target, source };
  }

  const local = resolveLocalResourcesDir();
  if (!local.exists || !local.dirPath) return null;
  const baseDir = path.resolve(local.dirPath);
  const target = path.resolve(baseDir, source.relativePath);
  if (!target.startsWith(baseDir + path.sep) || !fs.existsSync(target)) return null;
  return { path: target, source };
}

interface PdfTextItemLike {
  str: string;
  transform: number[];
  width?: number;
  height?: number;
}

interface PdfAnnotLike {
  subtype?: string;
  url?: string;
  rect?: number[];
}

export interface OutlineNode {
  title: string;
  items?: OutlineNode[];
}

interface AnswerEntry {
  qid: string;
  answerKey?: string;
  hasKey: boolean;
  questionType: PyqQuestionType;
  answerUrl: string;
}

function cleanOutlineSubjectTopic(rawTitle: string): { subjectHint: string; topicHint: string } {
  const stripped = rawTitle
    .replace(/^\d+(?:\.\d+)*\s+/, '')
    .replace(/\(\d+\)\s*$/, '')
    .trim();
  const colonIdx = stripped.indexOf(':');
  if (colonIdx > 0) {
    return {
      subjectHint: stripped.slice(0, colonIdx).trim(),
      topicHint: stripped.slice(colonIdx + 1).trim(),
    };
  }
  return { subjectHint: stripped, topicHint: 'General' };
}

function extractQuestionIdFromUrl(url: string): string | null {
  const m = url.match(/gateoverflow\.in\/(\d+)(?:[/?#]|$)/i);
  return m ? m[1] : null;
}

/**
 * Pure answer-key extractor for a page containing `gateoverflow.in/<qid>#<aid>` annotations.
 * Matches each annotation rect to overlapping text tokens (`D`, `A;C`, `50 : 50`, `N/A`).
 */
export function extractAnswersFromPageData(
  items: PdfTextItemLike[],
  annots: PdfAnnotLike[],
): AnswerEntry[] {
  const out: AnswerEntry[] = [];
  for (const annot of annots) {
    if (annot.subtype !== 'Link' || !annot.url || !annot.rect) continue;
    if (!/gateoverflow\.in\/\d+#\d+/i.test(annot.url)) continue;
    const safeUrl = sanitizeHttpUrl(annot.url);
    if (!safeUrl) continue;
    const qid = extractQuestionIdFromUrl(safeUrl);
    if (!qid) continue;
    const [x1, y1, x2, y2] = annot.rect;
    const hits = items
      .filter((it) => {
        if (!it.str || !it.str.trim()) return false;
        const ix = it.transform[4];
        const iy = it.transform[5];
        return ix >= x1 - 4 && ix <= x2 + 4 && iy >= y1 - 4 && iy <= y2 + 4;
      })
      .map((it) => it.str.trim())
      .join(' ')
      .trim();
    const parsed = parseAnswerKeyAndType(hits);
    out.push({
      qid,
      answerKey: parsed.answerKey,
      hasKey: parsed.hasKey,
      questionType: parsed.questionType,
      answerUrl: safeUrl,
    });
  }
  return out;
}

function clampSegmentAndCheckWarning(
  segments: PyqCropSegment[],
): { segments: PyqCropSegment[]; warning: boolean } {
  let warning = false;
  let totalPagesSpan = 0;
  const fixed: PyqCropSegment[] = [];

  for (const seg of segments) {
    const h = Math.max(0, seg.pageHeight || 842);
    let yStart = Math.max(0, Math.min(0.98, seg.yStart));
    let yEnd = Math.max(0, Math.min(1, seg.yEnd));
    const pixelHeight = (yEnd - yStart) * h;
    if (pixelHeight < MIN_CROP_PX) {
      warning = true;
      yEnd = Math.min(1, yStart + Math.max(MIN_CROP_PX, 120) / h);
    }
    totalPagesSpan += yEnd - yStart;
    fixed.push({ ...seg, yStart, yEnd });
  }

  if (totalPagesSpan > MAX_CROP_PAGES) {
    warning = true;
    const capped: PyqCropSegment[] = [];
    let rem = MAX_CROP_PAGES;
    for (const seg of fixed) {
      if (rem <= 0) break;
      const span = seg.yEnd - seg.yStart;
      if (span <= rem) {
        capped.push(seg);
        rem -= span;
      } else {
        capped.push({ ...seg, yEnd: seg.yStart + rem });
        rem = 0;
      }
    }
    return { segments: capped, warning };
  }

  return { segments: fixed, warning };
}

/**
 * Pure outline-driven PDF parser operating over pre-extracted page items/annotations.
 * Tested directly in `tests/pyqIndexer.test.ts` with synthetic multi-branch PDFs.
 */
export function parsePdfDocumentPages(opts: {
  pdfId: string;
  origin: 'fetched' | 'local';
  outline: OutlineNode[] | null;
  pages: Array<{
    page: number; // 1-indexed
    width: number;
    height: number;
    items: PdfTextItemLike[];
    annots: PdfAnnotLike[];
  }>;
  warnings: PyqIndexWarning[];
}): PyqQuestion[] {
  const { pdfId, origin, outline, pages, warnings } = opts;

  // Build section index map from top-level outline (e.g., "1 Discrete Mathematics: Combinatory (51)")
  const sectionMap = new Map<number, { subjectHint: string; topicHint: string }>();
  let autoSec = 1;
  for (const node of outline ?? []) {
    const title = (node.title || '').trim();
    if (!title || /^(table of contents|contributors|contents|preface|index)$/i.test(title)) {
      continue;
    }
    const numMatch = title.match(/^(\d+)\s+/);
    const secNum = numMatch ? Number(numMatch[1]) : autoSec;
    sectionMap.set(secNum, cleanOutlineSubjectTopic(title));
    autoSec = secNum + 1;
  }

  // Pass 1: answer-key lookup by canonical GateOverflow qid
  const answerByQid = new Map<string, AnswerEntry>();
  for (const pg of pages) {
    const entries = extractAnswersFromPageData(pg.items, pg.annots);
    for (const entry of entries) {
      if (!answerByQid.has(entry.qid)) {
        answerByQid.set(entry.qid, entry);
      }
    }
  }

  // Pass 2: locate numbered question headers (`1.1.2` + `GATE CSE 2000 | Question: 5`)
  interface HeaderMarker {
    page: number;
    pageWidth: number;
    pageHeight: number;
    yTopPdf: number; // PDF coordinate (0=bottom)
    label: string;
    sectionNum: number;
    headerText: string;
  }

  // Track per-page answer-key table top Y (PDF coords, 0=bottom) so mixed question+answer pages
  // keep their questions AND crop cleanly above the answer-key table (anti-spoiler!).
  const pageAnswerTopPdfY = new Map<number, number>();
  const markers: HeaderMarker[] = [];
  for (const pg of pages) {
    const hashAnnots = pg.annots.filter(
      (a) => a.subtype === 'Link' && a.url && a.rect && /gateoverflow\.in\/\d+#\d+/i.test(a.url),
    );
    // Treat a page as containing an answer-key table when:
    // - it has >= 6 `#<aid>` answer links (full/multi-row table), OR
    // - it has 1..5 `#<aid>` answer links whose overlapping text looks like compact answer tokens
    //   (`A`, `A;C`, `42`, `50 : 50`, `N/A`) rather than inline prose links.
    const tableHashAnnots =
      hashAnnots.length >= 6
        ? hashAnnots
        : hashAnnots.filter((a) => {
            const [x1, y1, x2, y2] = a.rect!;
            const tok = pg.items
              .filter((it) => {
                const ix = it.transform[4];
                const iy = it.transform[5];
                return ix >= x1 - 4 && ix <= x2 + 4 && iy >= y1 - 4 && iy <= y2 + 4;
              })
              .map((it) => it.str.trim())
              .join(' ')
              .trim();
            return /^(?:[A-D](?:\s*[;,/]\s*[A-D])*|N\/?A|MTA|-?\d+(?:\.\d+)?(?:\s*(?::|to|-|–)\s*-?\d+(?:\.\d+)?)?)$/i.test(tok);
          });
    const isAnswerTablePage = tableHashAnnots.length > 0;
    const hashRowYs = isAnswerTablePage ? tableHashAnnots.map((a) => (a.rect![1] + a.rect![3]) / 2) : [];
    const maxHashY = hashRowYs.length > 0 ? Math.max(...hashRowYs) : -Infinity;
    if (isAnswerTablePage && Number.isFinite(maxHashY)) {
      pageAnswerTopPdfY.set(pg.page, maxHashY + 18);
    }

    // Group items near the same baseline for header extraction
    const labelItems = pg.items.filter((it) => {
      const s = (it.str || '').trim();
      const x = it.transform[4];
      const y = it.transform[5];
      if (!/^\d+\.\d+\.\d+$/.test(s) || x < 25 || x > 110) return false;
      // Ignore label items sitting on an answer-key table row (same baseline as `#<aid>` links)
      if (hashRowYs.some((hy) => Math.abs(y - hy) <= 6)) return false;
      return true;
    });

    for (const lbl of labelItems) {
      const ly = lbl.transform[5];
      const lineText = pg.items
        .filter((it) => Math.abs(it.transform[5] - ly) <= 4 && it.transform[4] > lbl.transform[4])
        .sort((a, b) => a.transform[4] - b.transform[4])
        .map((it) => it.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();

      if (!lineText) continue;
      // Ignore table-of-contents lines, bare options, or short answer-key rows without ':'
      if (/^[A-D]\.\s/.test(lineText) || lineText.length < 4) continue;
      if (isAnswerTablePage && !lineText.includes(':')) continue;
      const secNum = Number((lbl.str || '').trim().split('.')[0]);
      if (!Number.isFinite(secNum)) continue;

      markers.push({
        page: pg.page,
        pageWidth: pg.width,
        pageHeight: pg.height,
        yTopPdf: ly + 14,
        label: (lbl.str || '').trim(),
        sectionNum: secNum,
        headerText: lineText,
      });
    }
  }

  // Sort markers in reading order: page asc, yTopPdf desc
  markers.sort((a, b) => a.page - b.page || b.yTopPdf - a.yTopPdf);

  const pageByNum = new Map(pages.map((p) => [p.page, p]));
  const questions: PyqQuestion[] = [];

  for (let i = 0; i < markers.length; i += 1) {
    const cur = markers[i];
    const next = markers[i + 1];

    // Build crop segments from `cur` to `next` (or end of `cur.page`)
    const rawSegments: PyqCropSegment[] = [];
    const curNormStart = Math.max(0, 1 - cur.yTopPdf / Math.max(1, cur.pageHeight));
    const curAnsTop = pageAnswerTopPdfY.get(cur.page);
    const maxBottomPdfY = curAnsTop !== undefined && curAnsTop < cur.yTopPdf ? curAnsTop : 36;
    if (!next || next.page === cur.page) {
      const endPdfY = next ? Math.max(next.yTopPdf - 2, maxBottomPdfY) : maxBottomPdfY;
      const curNormEnd = Math.min(0.98, 1 - endPdfY / Math.max(1, cur.pageHeight));
      rawSegments.push({
        pdfId,
        page: cur.page,
        yStart: curNormStart,
        yEnd: Math.max(curNormStart, curNormEnd),
        pageWidth: cur.pageWidth,
        pageHeight: cur.pageHeight,
      });
    } else {
      const curNormEnd = Math.min(0.96, 1 - maxBottomPdfY / Math.max(1, cur.pageHeight));
      rawSegments.push({
        pdfId,
        page: cur.page,
        yStart: curNormStart,
        yEnd: Math.max(curNormStart, curNormEnd),
        pageWidth: cur.pageWidth,
        pageHeight: cur.pageHeight,
      });
      const maxSpanPage = Math.min(next.page, cur.page + 2);
      for (let p = cur.page + 1; p < maxSpanPage; p += 1) {
        const pg = pageByNum.get(p);
        if (!pg) continue;
        const midAnsTop = pageAnswerTopPdfY.get(p);
        const midNormEnd =
          midAnsTop !== undefined
            ? Math.min(0.96, 1 - midAnsTop / Math.max(1, pg.height))
            : 0.96;
        if (midNormEnd > 0.06) {
          rawSegments.push({
            pdfId,
            page: p,
            yStart: 0.04,
            yEnd: midNormEnd,
            pageWidth: pg.width,
            pageHeight: pg.height,
          });
        }
      }
      if (next.page <= cur.page + 2) {
        const nextAnsTop = pageAnswerTopPdfY.get(next.page);
        const endPdfY =
          nextAnsTop !== undefined && nextAnsTop > next.yTopPdf - 2
            ? nextAnsTop
            : next.yTopPdf - 2;
        const nextNormEnd = Math.min(0.96, 1 - endPdfY / Math.max(1, next.pageHeight));
        if (nextNormEnd > 0.06) {
          rawSegments.push({
            pdfId,
            page: next.page,
            yStart: 0.04,
            yEnd: nextNormEnd,
            pageWidth: next.pageWidth,
            pageHeight: next.pageHeight,
          });
        }
      }
    }

    const { segments, warning: cropWarn } = clampSegmentAndCheckWarning(rawSegments);

    // Collect links AND normalized Gate Overflow tags strictly inside this question's crop segments
    const links: PyqQuestionLink[] = [];
    const seenUrls = new Set<string>();
    const tagSet = new Set<string>();
    let qid: string | undefined;

    for (const seg of segments) {
      const pg = pageByNum.get(seg.page);
      if (!pg) continue;
      for (const a of pg.annots) {
        if (a.subtype !== 'Link' || !a.url || !a.rect) continue;
        const safeUrl = sanitizeHttpUrl(a.url);
        if (!safeUrl) continue;
        const annotCenterNormY = 1 - ((a.rect[1] + a.rect[3]) / 2) / Math.max(1, pg.height);
        if (annotCenterNormY < seg.yStart - 0.01 || annotCenterNormY > seg.yEnd + 0.01) continue;
        if (/gateoverflow\.in\/tag\//i.test(safeUrl)) {
          const tag = normalizeTagFromUrl(safeUrl);
          if (tag) tagSet.add(tag);
          continue;
        }
        if (seenUrls.has(safeUrl)) continue;

        seenUrls.add(safeUrl);
        if (!qid) {
          const foundQid = extractQuestionIdFromUrl(safeUrl);
          if (foundQid) qid = foundQid;
        }
        if (/gateoverflow\.in\/\d+#\d+/i.test(safeUrl)) {
          links.push({ label: 'Answer', url: safeUrl, kind: 'answer' });
        } else if (/gateoverflow\.in\/\d+/i.test(safeUrl)) {
          if (!links.some((l) => l.kind === 'gateoverflow')) {
            links.push({ label: 'GATE Overflow', url: safeUrl, kind: 'gateoverflow' });
          }
        } else {
          links.push({ label: 'Reference', url: safeUrl, kind: 'external' });
        }
      }
    }

    const tags = [...tagSet];
    const tagMeta = deriveMetadataFromTags(tags);

    const ans = qid ? answerByQid.get(qid) : undefined;
    if (ans?.answerUrl && !links.some((l) => l.kind === 'answer')) {
      links.push({ label: 'Answer', url: ans.answerUrl, kind: 'answer' });
    }

    const meta = parseExamHeaderMeta(cur.headerText);
    const secInfo = sectionMap.get(cur.sectionNum) ?? {
      subjectHint: meta.topicPrefix || 'General',
      topicHint: 'General',
    };
    let subjectHint = secInfo.subjectHint;
    let topicHint = meta.topicPrefix || secInfo.topicHint;
    let gaCategory: PyqQuestion['gaCategory'];
    let isQuarantinedGa = false;

    const resolvedExam = meta.exam !== 'GATE' ? meta.exam : (tagMeta.exam ?? meta.exam);
    const resolvedYear = meta.examYear ?? tagMeta.examYear;
    const resolvedSet = meta.examSet ?? tagMeta.examSet;
    const resolvedMarks: 1 | 2 = meta.hasExplicitMarks ? meta.marks : (tagMeta.marks ?? meta.marks);
    const resolvedType: PyqQuestionType =
      ans?.questionType && ans.questionType !== 'UNKNOWN'
        ? ans.questionType
        : (tagMeta.questionType ?? 'UNKNOWN');

    if (
      /aptitude|\bga\b/i.test(subjectHint) ||
      resolvedExam === 'GATE GA' ||
      Boolean(tagMeta.gaCategory)
    ) {
      const classified = classifyGaTopic(topicHint, subjectHint);
      // Prefer explicit PDF GA category tag unless topic is quarantined
      gaCategory = classified.quarantined ? 'quarantined' : (tagMeta.gaCategory ?? classified.category);
      isQuarantinedGa = classified.quarantined;
      if (classified.quarantined) {
        topicHint = `${topicHint} (Quarantined)`;
      }
      subjectHint = 'General Aptitude';
    }

    // Check question text preview inside first segment
    const firstSeg = segments[0];
    const firstPg = pageByNum.get(firstSeg.page);
    const previewText = firstPg
      ? firstPg.items
          .filter((it) => {
            const ny = 1 - it.transform[5] / Math.max(1, firstPg.height);
            return ny >= firstSeg.yStart && ny <= firstSeg.yEnd;
          })
          .map((it) => it.str)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 220)
      : cur.headerText;

    const id = qid ? `go:${qid}` : `${pdfId}:p${cur.page}:${cur.label}`;
    if (cropWarn) {
      warnings.push({
        code: 'degenerate_crop',
        message: `Crop box clamped for ${id} (${cur.label})`,
        questionId: id,
        pdfId,
        page: cur.page,
      });
    }

    questions.push({
      id,
      ...(qid ? { qid } : {}),
      sourcePdfId: pdfId,
      sourcePriority: origin,
      subjectHint,
      topicHint,
      topicSlug: makeTopicSlug(subjectHint, topicHint),
      exam: resolvedExam,
      examYear: resolvedYear,
      examSet: resolvedSet,
      questionNumber: meta.questionNumber,
      questionType: resolvedType,
      marks: resolvedMarks,
      ...(ans?.answerKey ? { answerKey: ans.answerKey } : {}),
      hasKey: Boolean(ans?.hasKey),
      ...(isQuarantinedGa ? { isQuarantinedGa: true } : {}),
      ...(gaCategory ? { gaCategory } : {}),
      ...(tags.length > 0 ? { tags } : {}),
      ...(tagMeta.difficulty ? { difficulty: tagMeta.difficulty } : {}),
      ...(tagMeta.isDescriptive ? { isDescriptive: true } : {}),
      segments,
      links,
      previewText,
      ...(cropWarn ? { croppedHeightWarning: true } : {}),
    });
  }

  return questions;
}

export function buildPapersFromQuestions(questions: PyqQuestion[]): PyqPaperSummary[] {
  const byKey = new Map<string, PyqQuestion[]>();
  for (const q of questions) {
    if (!q.examYear || q.isQuarantinedGa) continue;
    const examNorm = q.exam.replace(/\s+/g, ' ').trim().toUpperCase();
    const setNorm = q.examSet ? ` ${q.examSet}` : '';
    const key = `${examNorm} ${q.examYear}${setNorm}`;
    const arr = byKey.get(key) ?? [];
    arr.push(q);
    byKey.set(key, arr);
  }

  const papers: PyqPaperSummary[] = [];
  for (const [title, qs] of byKey.entries()) {
    if (qs.length < 10) continue; // skip tiny stray fragments
    const totalMarks = qs.reduce((sum, q) => sum + (q.marks || 1), 0);
    const keyedCount = qs.filter((q) => q.hasKey).length;
    const isStandardFull = qs.length >= 60 && qs.length <= 68 && totalMarks >= 90 && totalMarks <= 105;
    const recommendedMinutes = isStandardFull ? 180 : Math.max(20, Math.round(totalMarks * 1.8));
    papers.push({
      id: normalizeText(title).replace(/\s+/g, '-'),
      title,
      exam: qs[0].exam,
      examYear: qs[0].examYear!,
      ...(qs[0].examSet ? { examSet: qs[0].examSet } : {}),
      questionIds: qs
        .sort((a, b) => (a.questionNumber ?? 999) - (b.questionNumber ?? 999))
        .map((q) => q.id),
      totalQuestions: qs.length,
      totalMarks,
      keyedCount,
      recommendedMinutes,
      isPartial: qs.length < 50,
    });
  }

  return papers.sort((a, b) => b.examYear - a.examYear || b.totalQuestions - a.totalQuestions || a.title.localeCompare(b.title));
}

export function buildTopicsFromQuestions(questions: PyqQuestion[]): PyqIndexTopic[] {
  const map = new Map<string, PyqIndexTopic>();
  for (const q of questions) {
    const existing = map.get(q.topicSlug);
    if (existing) {
      existing.count += 1;
      if (q.hasKey) existing.keyedCount += 1;
    } else {
      map.set(q.topicSlug, {
        slug: q.topicSlug,
        subjectHint: q.subjectHint,
        topicHint: q.topicHint,
        count: 1,
        keyedCount: q.hasKey ? 1 : 0,
        ...(q.isQuarantinedGa ? { isQuarantinedGa: true } : {}),
        ...(q.gaCategory ? { gaCategory: q.gaCategory } : {}),
      });
    }
  }
  return [...map.values()].sort(
    (a, b) => a.subjectHint.localeCompare(b.subjectHint) || b.count - a.count || a.topicHint.localeCompare(b.topicHint),
  );
}

function buildTagCounts(questions: PyqQuestion[]): Record<string, number> {
  const tagCounts: Record<string, number> = {};
  for (const q of questions) {
    for (const t of q.tags ?? []) {
      tagCounts[t] = (tagCounts[t] ?? 0) + 1;
    }
  }
  return tagCounts;
}

/**
 * Builds candidate list swapping in staged downloads BEFORE committing them to disk,
 * so `rebuildPyqIndex` can validate the new PDFs before superseded files are deleted.
 */
export function buildCandidatesWithStaged(
  staged: Array<{ releaseTag: string; filename: string; tmpPath: string; sizeBytes: number }>,
): DiscoveredPdfCandidate[] {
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
  const newNames = new Set(staged.map((s) => s.filename));
  const existing = discoverPdfCandidates().filter((cand) => {
    if (cand.origin !== 'fetched') return true;
    if (newNames.has(cand.filename)) return false;
    const tagPart = cand.releaseTag ?? (cand.filename.includes('__') ? cand.filename.split('__')[0] : '');
    const family = tagPart ? getReleaseFamilyKey(tagPart) : '';
    const newTags = family ? newTagsByFamily.get(family) : undefined;
    // Only exclude older release editions in the same family; preserve sibling PDFs from the same releaseTag.
    return !(tagPart && newTags && !newTags.has(tagPart));
  });
  for (const s of staged) {
    existing.push({
      id: makePdfId('fetched', s.filename),
      fullPath: s.tmpPath,
      relativePath: s.filename,
      filename: s.filename,
      origin: 'fetched',
      sizeBytes: s.sizeBytes,
      mtimeMs: Date.now(),
      role: inferRoleFromFilename(s.filename),
      branchTags: inferBranchesFromFilename(s.filename),
      releaseTag: s.releaseTag,
    });
  }
  return existing;
}

/**
 * Prunes all `origin: 'fetched'` PDFs (and their exclusive questions/warnings) from `pyq-index.json`.
 * Keeps local fallback PDFs intact; deletes `pyq-index.json` if nothing remains.
 * Never touches user progress in `db.json`.
 */
export function pruneFetchedFromPyqIndex(): { remainingPdfs: number; remainingQuestions: number } {
  const index = loadPyqIndex();
  if (!index) return { remainingPdfs: 0, remainingQuestions: 0 };
  const remainingPdfs = index.pdfs.filter((p) => p.origin !== 'fetched');
  const keptIds = new Set(remainingPdfs.map((p) => p.id));
  if (remainingPdfs.length === 0) {
    const indexPath = getPyqIndexPath();
    try {
      if (fs.existsSync(indexPath)) fs.unlinkSync(indexPath);
    } catch {
      // ignore unlink errors
    }
    invalidatePyqIndexCache();
    return { remainingPdfs: 0, remainingQuestions: 0 };
  }
  const remainingQuestions = index.questions.filter((q) => keptIds.has(q.sourcePdfId));
  const nextIndex: PyqIndex = {
    ...index,
    indexedAt: new Date().toISOString(),
    pdfs: remainingPdfs,
    questions: remainingQuestions,
    papers: buildPapersFromQuestions(remainingQuestions),
    topics: buildTopicsFromQuestions(remainingQuestions),
    tagCounts: buildTagCounts(remainingQuestions),
    warnings: index.warnings.filter((w) => !w.pdfId || keptIds.has(w.pdfId)),
  };
  savePyqIndex(nextIndex);
  return { remainingPdfs: remainingPdfs.length, remainingQuestions: remainingQuestions.length };
}

/**
 * Indexes all discovered PDFs (`server/data/pdfs/` fetched first, then read-only `GATE_RESOURCES_DIR`).
 * Deduplicates by canonical `go:<qid>` ID so fetched Volumes 1–3 always win crop priority.
 */
export async function rebuildPyqIndex(opts?: {
  branchHint?: GateBranchCode;
  candidates?: DiscoveredPdfCandidate[];
  persist?: boolean;
  onProgress?: (msg: string) => void;
}): Promise<PyqIndex> {
  const candidates = opts?.candidates ?? discoverPdfCandidates();
  // Sort fetched first, then by filename so priority is strictly deterministic
  const ordered = [...candidates].sort((a, b) => {
    if (a.origin !== b.origin) return a.origin === 'fetched' ? -1 : 1;
    return a.filename.localeCompare(b.filename);
  });

  const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const warnings: PyqIndexWarning[] = [];
  const pdfSources: PyqPdfSource[] = [];
  const questionById = new Map<string, PyqQuestion>();

  for (const cand of ordered) {
    opts?.onProgress?.(`Indexing ${cand.filename}…`);
    let doc: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']> | null = null;
    try {
      const buf = fs.readFileSync(cand.fullPath);
      doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), verbosity: 0 }).promise;
      const outline = (await doc.getOutline().catch(() => null)) as OutlineNode[] | null;
      const pages: Array<{
        page: number;
        width: number;
        height: number;
        items: PdfTextItemLike[];
        annots: PdfAnnotLike[];
      }> = [];

      for (let p = 1; p <= doc.numPages; p += 1) {
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale: 1 });
        const tc = await page.getTextContent();
        const annots = await page.getAnnotations();
        pages.push({
          page: p,
          width: vp.width,
          height: vp.height,
          items: tc.items as unknown as PdfTextItemLike[],
          annots: annots as unknown as PdfAnnotLike[],
        });
      }

      const parsedQuestions = parsePdfDocumentPages({
        pdfId: cand.id,
        origin: cand.origin,
        outline,
        pages,
        warnings,
      });

      let addedCount = 0;
      for (const q of parsedQuestions) {
        if (questionById.has(q.id)) {
          // Keep higher-priority (fetched) version, or merge missing answer key / tags / metadata
          const existing = questionById.get(q.id)!;
          if (!existing.hasKey && q.hasKey) {
            existing.answerKey = q.answerKey;
            existing.hasKey = true;
            if (existing.questionType === 'UNKNOWN') existing.questionType = q.questionType;
          }
          if (q.tags?.length) {
            const merged = new Set([...(existing.tags ?? []), ...q.tags]);
            existing.tags = [...merged];
          }
          if (!existing.difficulty && q.difficulty) existing.difficulty = q.difficulty;
          if (!existing.isDescriptive && q.isDescriptive) existing.isDescriptive = true;
          if (!existing.examSet && q.examSet) existing.examSet = q.examSet;
          if (existing.questionType === 'UNKNOWN' && q.questionType !== 'UNKNOWN') {
            existing.questionType = q.questionType;
          }
          continue;
        }
        questionById.set(q.id, q);
        addedCount += 1;
      }

      pdfSources.push({
        id: cand.id,
        filename: cand.filename,
        origin: cand.origin,
        relativePath: cand.relativePath,
        sizeBytes: cand.sizeBytes,
        pageCount: doc.numPages,
        role: cand.role,
        branchTags: cand.branchTags,
        questionCount: addedCount,
        releaseTag: cand.releaseTag,
        mtimeMs: cand.mtimeMs,
      });
    } catch (err) {
      warnings.push({
        code: 'parse_error',
        message: `Failed to index ${cand.filename}: ${err instanceof Error ? err.message : 'Unknown error'}`,
        pdfId: cand.id,
      });
    } finally {
      if (doc) {
        try {
          await doc.loadingTask.destroy();
        } catch {
          // ignore destroy errors
        }
      }
    }
  }

  const questions = [...questionById.values()];
  const tagCounts = buildTagCounts(questions);
  const index: PyqIndex = {
    schemaVersion: PYQ_INDEX_SCHEMA_VERSION,
    indexedAt: new Date().toISOString(),
    ...(opts?.branchHint ? { branchHint: opts.branchHint } : {}),
    pdfs: pdfSources,
    questions,
    papers: buildPapersFromQuestions(questions),
    topics: buildTopicsFromQuestions(questions),
    tagCounts,
    warnings,
  };

  if (opts?.persist !== false) {
    savePyqIndex(index);
  }
  return index;
}
