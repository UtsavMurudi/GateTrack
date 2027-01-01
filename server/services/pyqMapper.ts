import type {
  AppDatabase,
  ChapterPyqStat,
  GateBranchCode,
  PyqDifficulty,
  PyqIndex,
  PyqOverview,
  PyqQuestion,
  PyqQuestionType,
  Subject,
  SubjectPyqStat,
} from '../types.js';
import { getBranchTopicSynonyms } from './branchSyllabus.js';
import { addDays } from './dateUtils.js';
import { normalizeText } from './subjectMatch.js';

export const UNASSIGNED_CHAPTER_LABEL = 'Unassigned / General';

export interface ResolvedQuestionTarget {
  subjectId?: string;
  chapterId?: string;
  isUnassigned: boolean;
  quarantined: boolean;
}

export function getEffectiveQuestionDifficulty(
  q: PyqQuestion,
  db: Pick<AppDatabase, 'pyqDifficultyOverrides'>,
): { difficulty: PyqDifficulty; overridden: boolean } {
  const ov = db.pyqDifficultyOverrides?.[q.id];
  if (ov) return { difficulty: ov, overridden: true };
  return { difficulty: q.difficulty ?? 'untagged', overridden: false };
}

export function getEffectiveQuestionKey(
  q: PyqQuestion,
  db: Pick<AppDatabase, 'pyqAnswerOverrides'>,
): {
  answerKey?: string;
  hasKey: boolean;
  questionType: PyqQuestionType;
  marks: 1 | 2;
  overridden: boolean;
} {
  const ov = db.pyqAnswerOverrides?.[q.id];
  if (ov && ov.answerKey && ov.answerKey.trim()) {
    return {
      answerKey: ov.answerKey.trim(),
      hasKey: true,
      questionType: ov.questionType ?? q.questionType,
      marks: ov.marks ?? q.marks,
      overridden: true,
    };
  }
  return {
    answerKey: q.answerKey,
    hasKey: q.hasKey,
    questionType: q.questionType,
    marks: q.marks,
    overridden: false,
  };
}

function findSubjectByHint(
  hint: string,
  subjects: Subject[],
  synonyms: ReturnType<typeof getBranchTopicSynonyms>,
): Subject | undefined {
  const norm = normalizeText(hint);
  if (!norm) return undefined;

  // 1. Exact subject name or code match
  for (const s of subjects) {
    if (normalizeText(s.name) === norm || normalizeText(s.code) === norm) return s;
  }

  // 2. Branch syllabus aliases (e.g., "CO & Architecture" -> COA, "Programming in C" -> PDS)
  for (const syn of synonyms) {
    const candidates = [syn.name, syn.code, ...syn.aliases].map(normalizeText);
    if (candidates.some((c) => c && (norm === c || (c.length >= 4 && norm.includes(c))))) {
      const matched = subjects.find(
        (s) =>
          s.id === syn.subjectId ||
          normalizeText(s.name) === normalizeText(syn.name) ||
          normalizeText(s.code) === normalizeText(syn.code),
      );
      if (matched) return matched;
    }
  }

  // 3. Fuzzy substring fallback on subject name
  for (const s of subjects) {
    const sNorm = normalizeText(s.name);
    if (sNorm.length >= 5 && (norm.includes(sNorm) || sNorm.includes(norm))) return s;
  }

  return undefined;
}

function findChapterByHint(
  topicHint: string,
  subject: Subject,
  synonyms: ReturnType<typeof getBranchTopicSynonyms>,
): string | undefined {
  const norm = normalizeText(topicHint);
  if (!norm || norm === 'general' || norm === 'unassigned') return undefined;

  // Direct match against subject's chapters
  for (const ch of subject.chapters) {
    const chNorm = normalizeText(ch.title);
    if (!chNorm) continue;
    if (chNorm === norm || (chNorm.length >= 4 && norm.includes(chNorm)) || (norm.length >= 4 && chNorm.includes(norm))) {
      return ch.id;
    }
  }

  // Match via branch syllabus chapter aliases / topics
  const synSubj = synonyms.find(
    (x) =>
      x.subjectId === subject.id ||
      normalizeText(x.name) === normalizeText(subject.name) ||
      normalizeText(x.code) === normalizeText(subject.code),
  );
  if (synSubj) {
    for (const synCh of synSubj.chapters) {
      const terms = [synCh.title, ...synCh.aliases, ...synCh.topics].map(normalizeText);
      if (terms.some((t) => t && t.length >= 4 && (norm.includes(t) || t.includes(norm)))) {
        const realCh = subject.chapters.find(
          (c) => normalizeText(c.title) === normalizeText(synCh.title),
        );
        if (realCh) return realCh.id;
      }
    }
  }

  return undefined;
}

/**
 * Resolves a question to `{ subjectId, chapterId }` respecting manual topic mapping overrides first,
 * then branch-aware synonyms, then falling back to `"Unassigned / General"` at Subject level.
 */
export function resolveQuestionTarget(
  q: PyqQuestion,
  db: Pick<AppDatabase, 'subjects' | 'settings' | 'pyqTopicMappings'>,
  synonymsCache?: ReturnType<typeof getBranchTopicSynonyms>,
): ResolvedQuestionTarget {
  const override = db.pyqTopicMappings?.[q.topicSlug];
  if (override) {
    return {
      subjectId: override.subjectId || undefined,
      chapterId: override.chapterId || undefined,
      isUnassigned: !override.chapterId,
      quarantined: Boolean(override.quarantined),
    };
  }

  if (q.isQuarantinedGa) {
    return { isUnassigned: true, quarantined: true };
  }

  const branch: GateBranchCode = db.settings.examBranch ?? 'CSE';
  const synonyms =
    synonymsCache ?? getBranchTopicSynonyms(branch, db.settings.secondaryBranch);

  // Special case: route Discrete Math hints to DM if split out, else EM
  let hint = q.subjectHint;
  if (/discrete\s+math/i.test(hint)) {
    const hasDm = db.subjects.some((s) => s.id === 'gg-cs-dm' || s.code.toUpperCase() === 'DM');
    hint = hasDm ? 'Discrete Mathematics' : 'Engineering Mathematics';
  }

  const subject = findSubjectByHint(hint, db.subjects, synonyms);
  if (!subject) {
    return { isUnassigned: true, quarantined: false };
  }

  let chapterId = findChapterByHint(q.topicHint, subject, synonyms);
  // Multi-tag chapter rescue: when the single header topicHint falls through to Unassigned,
  // try matching every normalized PDF concept tag against the subject's chapters & synonyms.
  if (!chapterId && Array.isArray(q.tags) && q.tags.length > 0) {
    for (const tag of q.tags) {
      if (
        /^(easy|normal|difficult|hard|one-mark|two-marks|descriptive|numerical-answers|multiple-selects|gate\d|gate[a-z]+)/i.test(
          tag,
        )
      ) {
        continue;
      }
      chapterId = findChapterByHint(tag, subject, synonyms);
      if (chapterId) break;
    }
  }
  return {
    subjectId: subject.id,
    chapterId,
    isUnassigned: !chapterId,
    quarantined: false,
  };
}

export function classifyChapterPhase(
  subject: Subject,
  chapterId: string,
): ChapterPyqStat['phase'] {
  const ch = subject.chapters.find((c) => c.id === chapterId);
  if (!ch || ch.lectures.length === 0) return 'upcoming';
  const done = ch.lectures.filter((l) => l.completed).length;
  if (done >= ch.lectures.length) return 'completed';
  if (done > 0) return 'completing_now';
  return 'upcoming';
}

export function computeCurriculumPyqStats(
  index: PyqIndex | null,
  db: AppDatabase,
): Record<string, SubjectPyqStat> {
  const out: Record<string, SubjectPyqStat> = {};
  for (const subj of db.subjects) {
    const chapters: Record<string, ChapterPyqStat> = {};
    for (const ch of subj.chapters) {
      chapters[ch.id] = {
        chapterId: ch.id,
        subjectId: subj.id,
        total: 0,
        keyed: 0,
        solved: 0,
        graded: 0,
        correct: 0,
        accuracyPct: null,
        phase: classifyChapterPhase(subj, ch.id),
      };
    }
    out[subj.id] = {
      subjectId: subj.id,
      total: 0,
      keyed: 0,
      solved: 0,
      graded: 0,
      correct: 0,
      accuracyPct: null,
      unassignedCount: 0,
      chapters,
    };
  }

  if (!index) return out;
  const branch: GateBranchCode = db.settings.examBranch ?? 'CSE';
  const synonyms = getBranchTopicSynonyms(branch, db.settings.secondaryBranch);
  const attempts = db.pyqAttempts ?? {};

  for (const q of index.questions) {
    const target = resolveQuestionTarget(q, db, synonyms);
    if (target.quarantined && !db.settings.pyqSettings?.showQuarantinedGa) continue;
    if (!target.subjectId || !out[target.subjectId]) continue;

    const eff = getEffectiveQuestionKey(q, db);
    const rec = attempts[q.id];
    const subjStat = out[target.subjectId];
    subjStat.total += 1;
    if (eff.hasKey) subjStat.keyed += 1;
    if (rec?.solved) {
      subjStat.solved += 1;
      if (rec.latestCorrect === true) {
        subjStat.graded += 1;
        subjStat.correct += 1;
      } else if (rec.latestCorrect === false) {
        subjStat.graded += 1;
      }
    }

    if (target.chapterId && subjStat.chapters[target.chapterId]) {
      const chStat = subjStat.chapters[target.chapterId];
      chStat.total += 1;
      if (eff.hasKey) chStat.keyed += 1;
      if (rec?.solved) {
        chStat.solved += 1;
        if (rec.latestCorrect === true) {
          chStat.graded += 1;
          chStat.correct += 1;
        } else if (rec.latestCorrect === false) {
          chStat.graded += 1;
        }
      }
    } else {
      subjStat.unassignedCount += 1;
    }
  }

  for (const subjStat of Object.values(out)) {
    subjStat.accuracyPct =
      subjStat.graded > 0 ? Math.round((subjStat.correct / subjStat.graded) * 100) : null;
    for (const chStat of Object.values(subjStat.chapters)) {
      chStat.accuracyPct =
        chStat.graded > 0 ? Math.round((chStat.correct / chStat.graded) * 100) : null;
    }
  }

  return out;
}

export function computeDailyStreak(db: AppDatabase, today: string): number {
  const daily = db.pyqDailyChallenges ?? {};
  const completedDates = Object.values(daily)
    .filter((d) => Boolean(d.completedAt))
    .map((d) => d.date)
    .sort()
    .reverse();
  if (completedDates.length === 0) return 0;

  let streak = 0;
  let cursor = today;
  const completedSet = new Set(completedDates);
  // Allow streak to stay alive if today isn't completed yet but yesterday is
  if (!completedSet.has(cursor)) {
    cursor = addDays(cursor, -1);
  }
  while (completedSet.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function buildPyqOverview(
  index: PyqIndex | null,
  db: AppDatabase,
  today: string,
): PyqOverview {
  const attempts = db.pyqAttempts ?? {};
  let uniqueSolved = 0;
  let gradedCorrect = 0;
  let gradedTotal = 0;
  let totalAttempts = 0;
  let pendingSelfCheckCount = 0;

  for (const rec of Object.values(attempts)) {
    totalAttempts += rec.attempts.length;
    if (rec.solved) {
      uniqueSolved += 1;
      if (rec.latestCorrect === true) {
        gradedCorrect += 1;
        gradedTotal += 1;
      } else if (rec.latestCorrect === false) {
        gradedTotal += 1;
      } else {
        pendingSelfCheckCount += 1;
      }
    }
  }

  const fetchedPdfs = index?.pdfs.filter((p) => p.origin === 'fetched') ?? [];
  const localPdfs = index?.pdfs.filter((p) => p.origin === 'local') ?? [];

  return {
    hasIndex: Boolean(index && index.questions.length > 0),
    indexedAt: index?.indexedAt,
    totalQuestions: index?.questions.length ?? 0,
    keyedQuestions: index
      ? index.questions.filter((q) => getEffectiveQuestionKey(q, db).hasKey).length
      : 0,
    uniqueSolved,
    totalAttempts,
    accuracyPct: gradedTotal > 0 ? Math.round((gradedCorrect / gradedTotal) * 100) : null,
    fetchedPdfCount: fetchedPdfs.length,
    localPdfCount: localPdfs.length,
    fetchedBytes: fetchedPdfs.reduce((sum, p) => sum + p.sizeBytes, 0),
    paperCount: index?.papers.length ?? 0,
    warningCount: index?.warnings.length ?? 0,
    pendingSelfCheckCount,
    dailyStreak: computeDailyStreak(db, today),
    dailyToday: db.pyqDailyChallenges?.[today],
    activeBranch: db.settings.examBranch ?? 'CSE',
    ...(db.settings.secondaryBranch ? { secondaryBranch: db.settings.secondaryBranch } : {}),
  };
}
