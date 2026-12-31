import type { AppDatabase, Chapter, DppItem, PlannedTest, Subject } from '../types.js';
import { normalizeText } from './subjectMatch.js';

export const DM_SUBJECT_ID = 'gg-cs-dm';
export const EM_SUBJECT_ID = 'gg-cs-em';

const DM_CHAPTER_TITLE_PATTERNS = [
  /^graph\s+theory$/i,
  /^mathematical\s+logic$/i,
  /^propositional\s+(and\s+first\s+order\s+)?logic$/i,
  /^set\s+theory$/i,
  /^sets?\s*,?\s*relations/i,
  /^combinatorics$/i,
  /^discrete\s+/i,
];

function isDmChapter(ch: Chapter, dmChapterIds: Set<string>): boolean {
  if (dmChapterIds.has(ch.id)) return true;
  if (ch.id.includes('discrete-mathematics')) return true;
  if (ch.originTag && /discrete\s+mathematics/i.test(ch.originTag)) return true;
  return DM_CHAPTER_TITLE_PATTERNS.some((re) => re.test(ch.title.trim()));
}

function isDmDpp(dpp: DppItem, dmChapterIds: Set<string>, dmTitlesNorm: Set<string>): boolean {
  if (dpp.chapterId && dmChapterIds.has(dpp.chapterId)) return true;
  if (dpp.id.includes('discrete-mathematics')) return true;
  if (dpp.originTag && /discrete\s+mathematics/i.test(dpp.originTag)) return true;
  const tag = normalizeText(dpp.chapterTag ?? dpp.syllabus ?? '');
  if (tag && dmTitlesNorm.has(tag)) return true;
  return false;
}

function isDmTest(test: PlannedTest, dmTitlesNorm: Set<string>): boolean {
  if (test.id.includes('discrete-mathematics')) return true;
  if (Array.isArray(test.chapterTitles) && test.chapterTitles.length > 0) {
    if (test.chapterTitles.every((t) => dmTitlesNorm.has(normalizeText(t)))) {
      return true;
    }
  }
  const syl = normalizeText(test.syllabus ?? '');
  return Boolean(syl && dmTitlesNorm.has(syl));
}

function recomputeTargetMinutes(subj: Subject): void {
  if (subj.planSections && subj.planSections.length > 0) {
    subj.targetLectureMinutes = subj.planSections.reduce(
      (sum, ps) => sum + Math.round((ps.targetHours || 0) * 60),
      0,
    );
  }
}

export function needsDiscreteMathSplit(db: AppDatabase): boolean {
  const em = db.subjects.find((s) => s.id === EM_SUBJECT_ID || s.code.toUpperCase() === 'EM');
  if (!em) return false;
  const dmExists = db.subjects.some((s) => s.id === DM_SUBJECT_ID || s.code.toUpperCase() === 'DM');
  if (dmExists) return false;
  const sectionIds = new Set(
    (em.planSections ?? [])
      .filter((ps) => /discrete/i.test(ps.id) || /discrete/i.test(ps.label))
      .flatMap((ps) => ps.chapterIds),
  );
  return em.chapters.some((ch) => isDmChapter(ch, sectionIds));
}

export interface SplitDmResult {
  applied: boolean;
  reason?: string;
  movedChapters: number;
  movedDpps: number;
  movedTests: number;
  reassignedRevisions: number;
  reassignedBlocks: number;
  dmSubjectId?: string;
}

/**
 * Idempotently splits Discrete Mathematics (`gg-cs-dm`) out of Engineering Mathematics (`gg-cs-em`).
 * - Leaves `DM` inactive (never added to `activeSubjectIds`).
 * - Leaves `EM`'s target date untouched.
 * - Re-points any revisions/timetable blocks referencing moved chapters so zero orphans are created.
 * Route callers MUST run `createBackup('pre-split-dm')` before invoking this.
 */
export function splitDiscreteMathFromEm(db: AppDatabase): SplitDmResult {
  const em = db.subjects.find((s) => s.id === EM_SUBJECT_ID || s.code.toUpperCase() === 'EM');
  if (!em) {
    return {
      applied: false,
      reason: 'Engineering Mathematics subject not found.',
      movedChapters: 0,
      movedDpps: 0,
      movedTests: 0,
      reassignedRevisions: 0,
      reassignedBlocks: 0,
    };
  }

  const dmSections = (em.planSections ?? []).filter(
    (ps) => /discrete/i.test(ps.id) || /discrete/i.test(ps.label),
  );
  const dmChapterIdSet = new Set(dmSections.flatMap((ps) => ps.chapterIds));

  const movedChapters = em.chapters.filter((ch) => isDmChapter(ch, dmChapterIdSet));
  if (movedChapters.length === 0) {
    return {
      applied: false,
      reason: 'No Discrete Mathematics chapters found inside Engineering Mathematics.',
      movedChapters: 0,
      movedDpps: 0,
      movedTests: 0,
      reassignedRevisions: 0,
      reassignedBlocks: 0,
    };
  }

  const existingDm = db.subjects.find((s) => s.id === DM_SUBJECT_ID || s.code.toUpperCase() === 'DM');
  if (existingDm) {
    return {
      applied: false,
      reason: 'Discrete Mathematics subject already exists.',
      movedChapters: 0,
      movedDpps: 0,
      movedTests: 0,
      reassignedRevisions: 0,
      reassignedBlocks: 0,
      dmSubjectId: existingDm.id,
    };
  }

  const movedChapterIds = new Set(movedChapters.map((c) => c.id));
  const dmTitlesNorm = new Set(movedChapters.map((c) => normalizeText(c.title)));
  const movedDpps = em.dpps.filter((d) => isDmDpp(d, movedChapterIds, dmTitlesNorm));
  const movedDppIds = new Set(movedDpps.map((d) => d.id));
  const movedTests = (em.plannedTests ?? []).filter((t) => isDmTest(t, dmTitlesNorm));
  const movedTestIds = new Set(movedTests.map((t) => t.id));

  // Remove moved items from EM
  em.chapters = em.chapters
    .filter((ch) => !movedChapterIds.has(ch.id))
    .map((ch, idx) => ({ ...ch, order: idx + 1 }));
  em.dpps = em.dpps.filter((d) => !movedDppIds.has(d.id));
  if (em.plannedTests) {
    em.plannedTests = em.plannedTests.filter((t) => !movedTestIds.has(t.id));
  }
  if (em.planSections) {
    em.planSections = em.planSections.filter(
      (ps) => !dmSections.some((dmPs) => dmPs.id === ps.id),
    );
  }
  recomputeTargetMinutes(em);

  // Create DM subject immediately after EM
  const dmSubject: Subject = {
    id: DM_SUBJECT_ID,
    code: 'DM',
    name: 'Discrete Mathematics',
    accent: 'cobalt',
    order: em.order + 1,
    chapters: movedChapters.map((ch, idx) => ({
      ...ch,
      subjectId: DM_SUBJECT_ID,
      order: idx + 1,
    })),
    dpps: movedDpps.map((d) => ({ ...d, subjectId: DM_SUBJECT_ID })),
    pyqTarget: 0,
    pyqSolved: 0,
    pyqLogs: [],
    planSections: dmSections.map((ps) => structuredClone(ps)),
    plannedTests: movedTests.map((t) => ({ ...t, subjectId: DM_SUBJECT_ID })),
    source: em.source ?? 'manual',
  };
  recomputeTargetMinutes(dmSubject);

  const emIdx = db.subjects.findIndex((s) => s.id === em.id);
  db.subjects.splice(emIdx + 1, 0, dmSubject);
  db.subjects.forEach((s, idx) => {
    s.order = idx + 1;
  });

  // Ensure DM starts inactive
  if (db.settings.activeSubjectIds) {
    db.settings.activeSubjectIds = db.settings.activeSubjectIds.filter((id) => id !== DM_SUBJECT_ID);
  }

  // Re-point any revisions or timetable blocks linked to moved chapters so zero orphans are created
  let reassignedRevisions = 0;
  for (const rev of db.revisions) {
    if (rev.subjectId === em.id && rev.chapterId && movedChapterIds.has(rev.chapterId)) {
      rev.subjectId = DM_SUBJECT_ID;
      rev.subjectName = dmSubject.name;
      reassignedRevisions += 1;
    }
  }
  let reassignedBlocks = 0;
  for (const plan of Object.values(db.timetable)) {
    for (const block of plan.blocks) {
      if (block.subjectId === em.id && block.chapterId && movedChapterIds.has(block.chapterId)) {
        block.subjectId = DM_SUBJECT_ID;
        block.subjectCode = dmSubject.code;
        block.subjectName = dmSubject.name;
        reassignedBlocks += 1;
      }
    }
  }

  return {
    applied: true,
    movedChapters: movedChapters.length,
    movedDpps: movedDpps.length,
    movedTests: movedTests.length,
    reassignedRevisions,
    reassignedBlocks,
    dmSubjectId: DM_SUBJECT_ID,
  };
}

export function hasLegacyGateGrindPyqData(db: AppDatabase): boolean {
  return db.subjects.some(
    (s) =>
      s.pyqLogs.some((l) => l.source === 'gategrind') ||
      (s.pyqSolved > 0 && s.pyqLogs.every((l) => l.source === 'gategrind')),
  );
}

export interface ResetLegacyPyqResult {
  resetSubjects: Array<{ subjectId: string; code: string; prevSolved: number; prevLogsRemoved: number }>;
  totalSolvedReset: number;
  totalLogsRemoved: number;
  targetsSynced: number;
}

/**
 * Resets legacy GateGrind PYQ counts (`pyqSolved`, `pyqAccuracyPct`, `source: 'gategrind'` logs)
 * while preserving `manual`, `import`, and `gateoverflow*` logs and `gateGrindSnapshot`.
 * Route callers MUST run `createBackup('pre-reset-legacy-pyq')` before invoking this.
 */
export function resetLegacyGateGrindPyqCounts(
  db: AppDatabase,
  indexedCountsBySubjectId?: Record<string, number>,
): ResetLegacyPyqResult {
  const resetSubjects: ResetLegacyPyqResult['resetSubjects'] = [];
  let totalSolvedReset = 0;
  let totalLogsRemoved = 0;
  let targetsSynced = 0;

  for (const subj of db.subjects) {
    const beforeLogs = subj.pyqLogs.length;
    const keptLogs = subj.pyqLogs.filter((l) => l.source !== 'gategrind');
    const removedLogs = beforeLogs - keptLogs.length;
    const prevSolved = subj.pyqSolved;

    // Recompute pyqSolved purely from kept non-gategrind logs if any remain
    const keptSolved = keptLogs.reduce((sum, l) => sum + (l.count || 0), 0);

    if (prevSolved > 0 || removedLogs > 0 || subj.pyqAccuracyPct !== undefined) {
      subj.pyqLogs = keptLogs;
      subj.pyqSolved = keptSolved;
      if (keptLogs.length === 0) {
        delete subj.pyqAccuracyPct;
      }
      resetSubjects.push({
        subjectId: subj.id,
        code: subj.code,
        prevSolved,
        prevLogsRemoved: removedLogs,
      });
      totalSolvedReset += Math.max(0, prevSolved - keptSolved);
      totalLogsRemoved += removedLogs;
    }

    if (indexedCountsBySubjectId && indexedCountsBySubjectId[subj.id] !== undefined) {
      subj.pyqTarget = indexedCountsBySubjectId[subj.id];
      targetsSynced += 1;
    }
  }

  return {
    resetSubjects,
    totalSolvedReset,
    totalLogsRemoved,
    targetsSynced,
  };
}
