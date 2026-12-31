import type {
  AppDatabase,
  BranchApplyResult,
  BranchSyllabusSubject,
  BranchSyllabusSummary,
  GateBranchCode,
  Subject,
} from '../types.js';
import { BRANCH_ORDER, BRANCH_SYLLABI, getBranchSyllabus } from '../fixtures/branchSyllabi/index.js';
import { normalizeText } from './subjectMatch.js';

export function isValidBranchCode(value: unknown): value is GateBranchCode {
  return typeof value === 'string' && value in BRANCH_SYLLABI;
}

export function listBranchSummaries(): BranchSyllabusSummary[] {
  return BRANCH_ORDER.map((code) => {
    const tpl = getBranchSyllabus(code);
    return {
      code: tpl.code,
      name: tpl.name,
      shortName: tpl.shortName,
      description: tpl.description,
      hasOfficialGoPdfs: tpl.hasOfficialGoPdfs,
      subjectCount: tpl.subjects.length,
      chapterCount: tpl.subjects.reduce((sum, s) => sum + s.chapters.length, 0),
    };
  });
}

function makeChapterId(subjectId: string, idx: number, title: string): string {
  const slug = normalizeText(title).replace(/\s+/g, '-').slice(0, 32) || `ch-${idx + 1}`;
  return `${subjectId}-ch-${idx + 1}-${slug}`;
}

function buildSubjectFromTemplate(spec: BranchSyllabusSubject, order: number): Subject {
  return {
    id: spec.id,
    code: spec.code,
    name: spec.name,
    accent: spec.accent,
    order,
    chapters: spec.chapters.map((ch, idx) => ({
      id: makeChapterId(spec.id, idx, ch.title),
      subjectId: spec.id,
      title: ch.title,
      order: idx + 1,
      lectures: [],
    })),
    dpps: [],
    pyqTarget: 0,
    pyqSolved: 0,
    pyqLogs: [],
    source: 'manual',
  };
}

function subjectHasUserProgress(subj: Subject): boolean {
  if (subj.pyqSolved > 0 || subj.pyqLogs.length > 0) return true;
  if (subj.dpps.some((d) => d.completed || d.source === 'manual')) return true;
  if (subj.chapters.some((c) => c.lectures.some((l) => l.completed || (l.actualMinutes ?? 0) > 0))) {
    return true;
  }
  return false;
}

export function buildSubjectsForBranches(
  primaryBranch: GateBranchCode,
  secondaryBranch?: GateBranchCode,
): Subject[] {
  const specs: BranchSyllabusSubject[] = [];
  const seenNames = new Set<string>();
  const seenCodes = new Set<string>();
  const seenIds = new Set<string>();

  const branches: GateBranchCode[] =
    secondaryBranch && secondaryBranch !== primaryBranch
      ? [primaryBranch, secondaryBranch]
      : [primaryBranch];

  for (const branch of branches) {
    const tpl = getBranchSyllabus(branch);
    for (const s of tpl.subjects) {
      const nameNorm = normalizeText(s.name);
      const codeNorm = normalizeText(s.code);
      if (seenIds.has(s.id) || seenNames.has(nameNorm)) continue;
      // Avoid duplicating common subjects (like General Aptitude or Engineering Mathematics)
      if (s.isGeneralAptitude && seenNames.has('general aptitude')) continue;
      let specToUse = s;
      if (seenCodes.has(codeNorm)) {
        specToUse = { ...s, code: `${branch}-${s.code}`.slice(0, 6).toUpperCase() };
      }
      seenIds.add(specToUse.id);
      seenNames.add(nameNorm);
      seenCodes.add(normalizeText(specToUse.code));
      specs.push(specToUse);
    }
  }

  return specs.map((spec, idx) => buildSubjectFromTemplate(spec, idx + 1));
}

/**
 * Safely applies a primary (+ optional secondary dual-paper) branch syllabus to `db`.
 * - `merge`: adds missing subjects/chapters without touching existing progress or lectures.
 * - `replace`: replaces only subjects that have zero user progress; preserves subjects with progress.
 * Route callers should invoke `createBackup('pre-branch')` before calling this.
 */
export function applyBranchSyllabus(
  db: AppDatabase,
  opts: {
    primaryBranch: GateBranchCode;
    secondaryBranch?: GateBranchCode;
    mode: 'merge' | 'replace';
  },
): BranchApplyResult {
  const { primaryBranch, mode } = opts;
  const secondaryBranch =
    opts.secondaryBranch && opts.secondaryBranch !== primaryBranch
      ? opts.secondaryBranch
      : undefined;

  const incoming = buildSubjectsForBranches(primaryBranch, secondaryBranch);
  let addedSubjects = 0;
  let skippedSubjects = 0;
  let replacedSubjects = 0;
  let preservedSubjects = 0;

  if (mode === 'replace') {
    const preserved = db.subjects.filter(subjectHasUserProgress);
    replacedSubjects = db.subjects.length - preserved.length;
    preservedSubjects = preserved.length;
    db.subjects = preserved.map((s, idx) => ({ ...s, order: idx + 1 }));
    // Drop dangling activeSubjectIds/targetDates for removed subjects
    const validIds = new Set(db.subjects.map((s) => s.id));
    if (db.settings.activeSubjectIds) {
      db.settings.activeSubjectIds = db.settings.activeSubjectIds.filter((id) => validIds.has(id));
    }
    if (db.settings.subjectTargetDates) {
      const nextDates: Record<string, string> = {};
      for (const [id, dt] of Object.entries(db.settings.subjectTargetDates)) {
        if (validIds.has(id)) nextDates[id] = dt;
      }
      db.settings.subjectTargetDates = nextDates;
    }
  } else {
    preservedSubjects = db.subjects.length;
  }

  const existingIds = new Set(db.subjects.map((s) => s.id));
  const existingNames = new Set(db.subjects.map((s) => normalizeText(s.name)));
  const existingCodes = new Set(db.subjects.map((s) => normalizeText(s.code)));

  for (const subj of incoming) {
    const nameNorm = normalizeText(subj.name);
    const codeNorm = normalizeText(subj.code);
    const isGaAlias =
      nameNorm === 'general aptitude' &&
      db.subjects.some((e) => normalizeText(e.code) === 'ae' || normalizeText(e.name).includes('aptitude'));
    if (existingIds.has(subj.id) || existingNames.has(nameNorm) || existingCodes.has(codeNorm) || isGaAlias) {
      skippedSubjects += 1;
      continue;
    }
    subj.order = db.subjects.length + 1;
    db.subjects.push(subj);
    existingIds.add(subj.id);
    existingNames.add(nameNorm);
    existingCodes.add(codeNorm);
    addedSubjects += 1;
  }

  db.settings.examBranch = primaryBranch;
  if (secondaryBranch) {
    db.settings.secondaryBranch = secondaryBranch;
  } else {
    delete db.settings.secondaryBranch;
  }

  return {
    branch: primaryBranch,
    ...(secondaryBranch ? { secondaryBranch } : {}),
    mode,
    addedSubjects,
    skippedSubjects,
    replacedSubjects,
    preservedSubjects,
  };
}

export function getBranchTopicSynonyms(
  primaryBranch: GateBranchCode,
  secondaryBranch?: GateBranchCode,
): Array<{
  subjectId: string;
  code: string;
  name: string;
  aliases: string[];
  isGeneralAptitude: boolean;
  chapters: Array<{ title: string; aliases: string[]; topics: string[] }>;
}> {
  const branches: GateBranchCode[] =
    secondaryBranch && secondaryBranch !== primaryBranch
      ? [primaryBranch, secondaryBranch]
      : [primaryBranch];
  const seen = new Set<string>();
  const out: Array<{
    subjectId: string;
    code: string;
    name: string;
    aliases: string[];
    isGeneralAptitude: boolean;
    chapters: Array<{ title: string; aliases: string[]; topics: string[] }>;
  }> = [];

  for (const branch of branches) {
    for (const s of getBranchSyllabus(branch).subjects) {
      const key = normalizeText(s.name);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        subjectId: s.id,
        code: s.code,
        name: s.name,
        aliases: s.aliases ?? [],
        isGeneralAptitude: Boolean(s.isGeneralAptitude),
        chapters: s.chapters.map((c) => ({
          title: c.title,
          aliases: c.aliases ?? [],
          topics: c.topics,
        })),
      });
    }
  }
  return out;
}
