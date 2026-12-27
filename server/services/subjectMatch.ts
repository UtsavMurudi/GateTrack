import type { RevisionRow, Subject } from '../types.js';

export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[#\[\](){}|/\\:;,._-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripRevisePrefix(title: string): string {
  return normalizeText(title.replace(/^revise\s*:\s*/i, ''));
}

/**
 * Checks whether a timetable revision block corresponds to a revision queue row.
 * Matches by exact `revisionId` first, then falls back to `subjectId` + (`chapterId` or
 * normalized chapter title) so stale/re-created revision IDs on frozen plans still sync.
 */
export function blockMatchesRevisionRow(
  block: { type?: string; revisionId?: string; subjectId?: string; chapterId?: string; title?: string },
  rev: Pick<RevisionRow, 'id' | 'subjectId' | 'chapterId' | 'chapterTitle'>,
): boolean {
  if (block.revisionId && block.revisionId === rev.id) return true;
  if (block.type !== 'revision' && !block.revisionId) return false;
  if (block.subjectId && rev.subjectId && block.subjectId !== rev.subjectId) return false;
  if (block.chapterId && rev.chapterId && block.chapterId === rev.chapterId) return true;
  const blockTitleNorm = stripRevisePrefix(block.title ?? '');
  const revTitleNorm = normalizeText(rev.chapterTitle);
  return Boolean(blockTitleNorm && revTitleNorm && blockTitleNorm === revTitleNorm);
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

export interface SubjectMatchResult {
  subject: Subject;
  matchedBy: 'subject_code' | 'subject_name';
}

/**
 * Matches a raw subject/tag/task title directly against canonical subject names and codes.
 */
export function resolveSubject(
  rawText: string,
  subjects: Subject[],
): SubjectMatchResult | null {
  if (!rawText || !rawText.trim() || subjects.length === 0) return null;
  const normalized = normalizeText(rawText);

  for (const subject of subjects) {
    const nameNorm = normalizeText(subject.name);
    if (nameNorm && normalized === nameNorm) {
      return { subject, matchedBy: 'subject_name' };
    }
  }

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
): SubjectMatchResult | null {
  for (const tag of tags) {
    const hit = resolveSubject(tag, subjects);
    if (hit) return hit;
  }
  return resolveSubject(title, subjects);
}
