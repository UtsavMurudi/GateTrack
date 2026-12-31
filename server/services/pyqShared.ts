import type {
  GateBranchCode,
  PyqDifficulty,
  PyqQuestionType,
  PyqSettings,
} from '../types.js';

export const EXAM_FILTER_OTHER_GA = 'OTHER_GA';

export const DEFAULT_DAILY_CHALLENGE_MINUTES = 30;
export const MIN_DAILY_CHALLENGE_MINUTES = 10;
export const MAX_DAILY_CHALLENGE_MINUTES = 120;

export const VALID_QUESTION_TYPES = new Set<PyqQuestionType>([
  'MCQ',
  'MSQ',
  'NAT',
  'UNKNOWN',
]);

export const VALID_DIFFICULTIES = new Set<PyqDifficulty>([
  'easy',
  'normal',
  'difficult',
  'untagged',
]);

export function isValidQuestionType(value: unknown): value is PyqQuestionType {
  return typeof value === 'string' && VALID_QUESTION_TYPES.has(value as PyqQuestionType);
}

export function isValidDifficulty(value: unknown): value is PyqDifficulty {
  return typeof value === 'string' && VALID_DIFFICULTIES.has(value as PyqDifficulty);
}

export function clampDailyChallengeMinutes(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return DEFAULT_DAILY_CHALLENGE_MINUTES;
  return Math.max(MIN_DAILY_CHALLENGE_MINUTES, Math.min(MAX_DAILY_CHALLENGE_MINUTES, Math.round(num)));
}

export function createDefaultPyqSettingsValue(): PyqSettings {
  return {
    includeSolutionsPdfs: false,
    showQuarantinedGa: false,
    dailyChallengeEnabled: true,
    dailyChallengeAutoPin: false,
    dailyChallengeMinutes: DEFAULT_DAILY_CHALLENGE_MINUTES,
    dailyChallengeUntimed: false,
    includePartialPapers: false,
    customPresets: [],
  };
}

export const BRANCH_META_LIST: Array<{ code: GateBranchCode; label: string }> = [
  { code: 'CSE', label: 'CSE — CS & IT' },
  { code: 'DA', label: 'DA — Data Science & AI' },
  { code: 'EC', label: 'EC — Electronics & Comm.' },
  { code: 'EE', label: 'EE — Electrical Engg.' },
  { code: 'ME', label: 'ME — Mechanical Engg.' },
  { code: 'CE', label: 'CE — Civil Engg.' },
  { code: 'IN', label: 'IN — Instrumentation' },
  { code: 'CH', label: 'CH — Chemical Engg.' },
  { code: 'OTHER', label: 'Other / Auto-from-PDF' },
];

export const BRANCH_DETECT_PATTERNS: Array<{ code: GateBranchCode; re: RegExp }> = [
  { code: 'CSE', re: /\bgatecse\b|\bgate[-_\s]*cs\b|filter1_volume|\bcse\b|\bcs\b|discrete|algorithm|compiler|toc|coa|dbms|operating|digital logic|computer networks/i },
  { code: 'DA', re: /\bgateda\b|[-_/\s]da[-_.\s]|^da\.pdf$|\bda\.pdf$|data\s*science/i },
  { code: 'EC', re: /\bgateece?\b|\bece\.pdf$|\bec\.pdf$/i },
  { code: 'EE', re: /\bgateee\b|\bee\.pdf$/i },
  { code: 'ME', re: /\bgateme\b|\bme\.pdf$/i },
  { code: 'CE', re: /\bgatece\b|\bce\.pdf$/i },
  { code: 'IN', re: /\bgatein\b|\bin\.pdf$/i },
  { code: 'CH', re: /\bgatech\b|\bch\.pdf$/i },
];

export function detectBranchesFromText(text: string): GateBranchCode[] {
  const lower = text.toLowerCase();
  const branches: GateBranchCode[] = [];
  for (const entry of BRANCH_DETECT_PATTERNS) {
    if (entry.code === 'CSE' && /isro|ugcnet|tifr|nielit/.test(lower) && !/filter1_volume|volume\s*[123]/.test(lower)) {
      continue;
    }
    if (entry.re.test(lower)) branches.push(entry.code);
  }
  return [...new Set(branches)];
}

export function sanitizeHttpUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Normalizes a GO-PDFs release tag to its edition-independent family key
 * (e.g. `gatecse-2027` -> `gatecse`, `gate-2027-common` -> `gate-common`).
 */
export function getReleaseFamilyKey(tag: string): string {
  return tag.toLowerCase().replace(/[-_]?\d{4}(?=[-_]|$)/g, '');
}

export function seededShuffle<T>(arr: T[], seed: string): T[] {
  const out = [...arr];
  let state = 0;
  for (let i = 0; i < seed.length; i += 1) {
    state = (Math.imul(31, state) + seed.charCodeAt(i)) >>> 0;
  }
  const nextRand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(nextRand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function inferQuestionTypeFromAnswerKey(
  rawKey: string,
  fallback: PyqQuestionType = 'MCQ',
): PyqQuestionType {
  const cleaned = rawKey.trim().toUpperCase();
  if (/^[A-D]$/.test(cleaned)) return 'MCQ';
  if (/^[A-D](\s*[;,/]\s*[A-D])+$/.test(cleaned)) return 'MSQ';
  if (/^-?\d+(\.\d+)?(\s*(?::|TO|-|–)\s*-?\d+(\.\d+)?)?$/.test(cleaned)) return 'NAT';
  return fallback === 'UNKNOWN' ? 'MCQ' : fallback;
}

export interface AnswerKeyInputHint {
  placeholder: string;
  ariaLabel: string;
}

export function getAnswerKeyInputHint(questionType: PyqQuestionType): AnswerKeyInputHint {
  if (questionType === 'MSQ') {
    return {
      placeholder: 'e.g. A;C',
      ariaLabel: 'MSQ answer key (options like A;C)',
    };
  }
  if (questionType === 'NAT') {
    return {
      placeholder: 'e.g. 4.2 or 1:2',
      ariaLabel: 'NAT answer key (number or range like 1:2)',
    };
  }
  return {
    placeholder: 'e.g. B',
    ariaLabel: 'MCQ answer key (single option A-D)',
  };
}

export function hasNonEmptyResponse(response: string | string[] | undefined): boolean {
  if (response === undefined) return false;
  if (Array.isArray(response)) return response.some((x) => x.trim().length > 0);
  return response.trim().length > 0;
}

export function countAnsweredItems(items: Array<{ response?: string | string[] }>): number {
  let count = 0;
  for (const it of items) {
    if (hasNonEmptyResponse(it.response)) count += 1;
  }
  return count;
}
