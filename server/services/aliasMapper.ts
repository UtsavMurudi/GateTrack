import type { AliasRule, AliasSource, Subject } from '../types.js';

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[#\[\](){}|/\\:;,._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function deriveSubjectCode(name: string): string {
  const cleaned = name
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'SUB';
  if (words.length === 1) {
    return words[0].slice(0, 4).toUpperCase();
  }
  const initials = words
    .filter((w) => !['and', 'of', 'the', 'for', 'in', 'to'].includes(w.toLowerCase()))
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (initials || words[0]).slice(0, 5);
}

export interface AliasMatchResult {
  subject: Subject;
  matchedBy: 'alias_exact' | 'alias_contains' | 'alias_regex' | 'subject_code' | 'subject_name';
  rule?: AliasRule;
}

function sourceApplies(ruleSource: AliasSource, targetSource: AliasSource): boolean {
  if (ruleSource === 'any' || targetSource === 'any') return true;
  return ruleSource === targetSource;
}

const MAX_REGEX_LENGTH = 120;
const NESTED_QUANTIFIER_RE = /\([^)]*[+*][^)]*\)\s*[+*{]/;

export function isSafeRegexPattern(pattern: string): boolean {
  const clean = pattern.trim();
  if (!clean || clean.length > MAX_REGEX_LENGTH) return false;
  if (NESTED_QUANTIFIER_RE.test(clean)) return false;
  try {
    // Validate syntax once without executing against untrusted input
    new RegExp(clean, 'i');
    return true;
  } catch {
    return false;
  }
}

function testRule(rule: AliasRule, raw: string, normalized: string): boolean {
  const pattern = rule.pattern.trim();
  if (!pattern) return false;
  const patternNorm = normalizeText(pattern);

  if (rule.matchType === 'exact') {
    return (
      raw.trim().toLowerCase() === pattern.toLowerCase() ||
      (patternNorm.length > 0 && normalized === patternNorm)
    );
  }

  if (rule.matchType === 'contains') {
    if (raw.toLowerCase().includes(pattern.toLowerCase())) return true;
    return patternNorm.length > 0 && normalized.includes(patternNorm);
  }

  if (rule.matchType === 'regex') {
    if (!isSafeRegexPattern(pattern)) return false;
    try {
      const re = new RegExp(pattern, 'i');
      return re.test(raw) || re.test(normalized);
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Matches a raw subject/tag/task title against alias rules first (exact -> contains -> regex),
 * then against canonical subject codes/names.
 */
export function resolveSubjectAlias(
  rawText: string,
  subjects: Subject[],
  aliases: AliasRule[],
  source: AliasSource = 'any',
): AliasMatchResult | null {
  if (!rawText || !rawText.trim() || subjects.length === 0) return null;
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const normalized = normalizeText(rawText);

  const applicableRules = aliases.filter(
    (r) => sourceApplies(r.source, source) && subjectById.has(r.subjectId),
  );

  // Precedence: exact > contains > regex
  const precedence: Array<{ type: AliasRule['matchType']; key: AliasMatchResult['matchedBy'] }> = [
    { type: 'exact', key: 'alias_exact' },
    { type: 'contains', key: 'alias_contains' },
    { type: 'regex', key: 'alias_regex' },
  ];

  for (const { type, key } of precedence) {
    for (const rule of applicableRules) {
      if (rule.matchType !== type) continue;
      if (testRule(rule, rawText, normalized)) {
        const subject = subjectById.get(rule.subjectId)!;
        return { subject, matchedBy: key, rule };
      }
    }
  }

  // Direct canonical subject name exact match
  for (const subject of subjects) {
    const nameNorm = normalizeText(subject.name);
    if (nameNorm && normalized === nameNorm) {
      return { subject, matchedBy: 'subject_name' };
    }
  }

  // Direct canonical subject code exact or token match (e.g. "[OS]", "#DBMS", "OS Morning")
  const tokens = normalized.split(' ').filter(Boolean);
  for (const subject of subjects) {
    const codeNorm = normalizeText(subject.code);
    if (!codeNorm) continue;
    if (normalized === codeNorm) {
      return { subject, matchedBy: 'subject_code' };
    }
    if (codeNorm.length >= 2 && tokens.includes(codeNorm)) {
      return { subject, matchedBy: 'subject_code' };
    }
  }

  // Substring match against full canonical subject name (length >= 4 to avoid false hits)
  for (const subject of subjects) {
    const nameNorm = normalizeText(subject.name);
    if (nameNorm.length >= 4 && normalized.includes(nameNorm)) {
      return { subject, matchedBy: 'subject_name' };
    }
  }

  return null;
}

export function resolveSubjectFromTagsOrTitle(
  tags: string[],
  title: string,
  subjects: Subject[],
  aliases: AliasRule[],
  source: AliasSource = 'ticktick',
): AliasMatchResult | null {
  for (const tag of tags) {
    const hit = resolveSubjectAlias(tag, subjects, aliases, source);
    if (hit) return hit;
  }
  return resolveSubjectAlias(title, subjects, aliases, source);
}
