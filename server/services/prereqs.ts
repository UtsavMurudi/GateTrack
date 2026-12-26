import type { AppDatabase, EnrichedRevisionRow, Subject } from '../types.js';
import { sortRevisionsByUrgency } from './spacedRepetition.js';

export function enrichRevisionsWithPrereqs(
  db: AppDatabase,
  today: string,
): Array<EnrichedRevisionRow & { prereqCodes: string[] }> {
  const byId = new Map(db.subjects.map((s) => [s.id, s]));
  return sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention).map((row) => {
    const subj = byId.get(row.subjectId);
    const prereqCodes = subj
      ? resolvePrerequisiteIds(subj, db.subjects)
          .map((id) => byId.get(id)?.code)
          .filter((c): c is string => Boolean(c))
      : [];
    return { ...row, prereqCodes };
  });
}

/**
 * Default GATE CS prerequisite edges (by canonical subject code).
 * User-defined `subject.prerequisiteSubjectIds` override/extend these defaults.
 */
export const DEFAULT_CS_PREREQS: Record<string, string[]> = {
  COA: ['DL'],
  ALGO: ['PDS'],
  CD: ['TOC'],
  OS: ['PDS'],
  DBMS: ['PDS'],
  CN: ['OS'],
};

export interface PrereqWarning {
  subjectId: string;
  subjectCode: string;
  missingPrereqCodes: string[];
  prereqNames: string[];
  message: string;
}

export function resolvePrerequisiteIds(subject: Subject, allSubjects: Subject[]): string[] {
  if (Array.isArray(subject.prerequisiteSubjectIds)) {
    return subject.prerequisiteSubjectIds.filter((id) => allSubjects.some((s) => s.id === id));
  }
  const codes = DEFAULT_CS_PREREQS[(subject.code ?? '').toUpperCase()] ?? [];
  return allSubjects
    .filter((s) => codes.includes((s.code ?? '').toUpperCase()) && s.id !== subject.id)
    .map((s) => s.id);
}

export function isSubjectStartedEnough(subject: Subject): boolean {
  const totalLec = subject.chapters.reduce((a, c) => a + c.lectures.length, 0);
  if (totalLec === 0) return subject.pyqSolved >= 10;
  const doneLec = subject.chapters.reduce(
    (a, c) => a + c.lectures.filter((l) => l.completed).length,
    0,
  );
  return doneLec / totalLec >= 0.6;
}

/**
 * Topological study order for GATE CS subjects respecting prerequisite edges.
 */
export function computeRecommendedSubjectOrder(subjects: Subject[]): Subject[] {
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const visited = new Set<string>();
  const visiting = new Set<string>();
  const ordered: Subject[] = [];

  function visit(s: Subject): void {
    if (visited.has(s.id) || visiting.has(s.id)) return;
    visiting.add(s.id);
    for (const pid of resolvePrerequisiteIds(s, subjects)) {
      const parent = byId.get(pid);
      if (parent) visit(parent);
    }
    visiting.delete(s.id);
    visited.add(s.id);
    ordered.push(s);
  }

  for (const s of [...subjects].sort((a, b) => a.order - b.order)) {
    visit(s);
  }
  return ordered;
}

/**
 * Warns when an active subject has prerequisite subjects below 60% completion.
 */
export function computeActivePrereqWarnings(db: AppDatabase): PrereqWarning[] {
  const activeSet = new Set(db.settings.activeSubjectIds ?? []);
  const byId = new Map(db.subjects.map((s) => [s.id, s]));
  const warnings: PrereqWarning[] = [];

  for (const subj of db.subjects) {
    if (!activeSet.has(subj.id)) continue;
    const missing = resolvePrerequisiteIds(subj, db.subjects)
      .map((id) => byId.get(id))
      .filter((p): p is Subject => Boolean(p && !isSubjectStartedEnough(p)));
    if (missing.length > 0) {
      warnings.push({
        subjectId: subj.id,
        subjectCode: subj.code,
        missingPrereqCodes: missing.map((m) => m.code),
        prereqNames: missing.map((m) => m.name),
        message: `${subj.code} recommends finishing ${missing.map((m) => m.code).join(', ')} first (<60% done).`,
      });
    }
  }
  return warnings;
}

export interface InterleavedDrillItem {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  chapterTitle: string;
  questionQuota: number;
  reason: string;
}

/**
 * Composes an interleaved mixed-subject drill across tracked chapters/subjects (Bjork/Dunlosky).
 */
export function buildInterleavedDrill(
  db: AppDatabase,
  today: string,
  totalQuestions = 15,
): InterleavedDrillItem[] {
  const target = Math.max(5, Math.min(40, Math.round(totalQuestions)));
  const revs = sortRevisionsByUrgency(db.revisions, today, db.settings.srDesiredRetention);
  const picked: InterleavedDrillItem[] = [];
  const usedSubjects = new Set<string>();

  // Pass 1: one highest-urgency revision chapter per distinct subject
  for (const r of revs) {
    if (usedSubjects.has(r.subjectId)) continue;
    const subj = db.subjects.find((s) => s.id === r.subjectId);
    picked.push({
      subjectId: r.subjectId,
      subjectCode: subj?.code ?? r.subjectName.slice(0, 4).toUpperCase(),
      subjectName: r.subjectName,
      chapterTitle: r.chapterTitle,
      questionQuota: 0,
      reason: r.lastStepBack
        ? 'Lapse repair'
        : r.isDue
          ? `Due (${r.daysOverdue}d)`
          : 'Active maintenance',
    });
    usedSubjects.add(r.subjectId);
    if (picked.length >= 5) break;
  }

  // Pass 2: fill from active/started subjects if fewer than 3 subjects in revision queue
  if (picked.length < 3) {
    for (const s of db.subjects) {
      if (usedSubjects.has(s.id)) continue;
      if (s.chapters.length === 0 && s.pyqSolved === 0) continue;
      picked.push({
        subjectId: s.id,
        subjectCode: s.code,
        subjectName: s.name,
        chapterTitle: s.chapters[0]?.title ?? 'Mixed PYQs',
        questionQuota: 0,
        reason: 'Cross-subject interleaving',
      });
      usedSubjects.add(s.id);
      if (picked.length >= 4) break;
    }
  }

  if (picked.length === 0) return [];
  const base = Math.floor(target / picked.length);
  let rem = target % picked.length;
  for (const item of picked) {
    item.questionQuota = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
  }
  return picked;
}
