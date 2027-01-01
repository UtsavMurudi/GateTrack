import { randomUUID } from 'node:crypto';
import type {
  AppDatabase,
  PyqAttemptEntry,
  PyqChapterCoverageSummary,
  PyqDifficulty,
  PyqIndex,
  PyqQuestion,
  PyqQuestionLink,
  PyqQuestionRecord,
  PyqQuestionType,
  PyqSeriesCollection,
  PyqSeriesPaperSlot,
  PyqTestItem,
  PyqTestSession,
} from '../types.js';
import { getBranchTopicSynonyms } from './branchSyllabus.js';
import { toLocalDateString } from './dateUtils.js';
import {
  getEffectiveQuestionDifficulty,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from './pyqMapper.js';
import { getQuestionListIdsMap } from './pyqLists.js';
import {
  hasNonEmptyResponse as sharedHasNonEmptyResponse,
  seededShuffle,
} from './pyqShared.js';

export interface GradeResult {
  correct: boolean | null;
  scoreDelta: number;
  skipped: boolean;
  selfChecked: boolean;
}

export const hasNonEmptyResponse = sharedHasNonEmptyResponse;

function parseNumericRange(key: string): { low: number; high: number } | null {
  const cleaned = key.trim().replace(/\s+/g, ' ');
  const rangeMatch = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*(?::|to|-|–)\s*(-?\d+(?:\.\d+)?)$/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { low: Math.min(a, b), high: Math.max(a, b) };
    }
  }
  const single = Number(cleaned);
  if (Number.isFinite(single)) {
    return { low: single - 0.01, high: single + 0.01 };
  }
  return null;
}

/**
 * Exact GATE scoring:
 * - MCQ: +marks correct, -marks/3 wrong
 * - MSQ: all-or-nothing exact option set, 0 negative marking
 * - NAT: numeric / inclusive range match, 0 negative marking
 * - Unkeyed: `correct: null, selfChecked: true, scoreDelta: 0`
 * - Skipped: `skipped: true, correct: null, scoreDelta: 0` (stays unsolved!)
 */
export function gradeQuestionResponse(
  response: string | string[] | undefined,
  answerKey: string | undefined,
  questionType: PyqQuestionType,
  marks: 1 | 2,
): GradeResult {
  if (!hasNonEmptyResponse(response)) {
    return { correct: null, scoreDelta: 0, skipped: true, selfChecked: false };
  }
  if (!answerKey || !answerKey.trim()) {
    return { correct: null, scoreDelta: 0, skipped: false, selfChecked: true };
  }

  const keyUpper = answerKey.trim().toUpperCase();
  if (questionType === 'MSQ') {
    const expected = [...new Set(keyUpper.split(/[;,/\s]+/).filter((x) => /^[A-D]$/.test(x)))].sort();
    const got = [
      ...new Set(
        (Array.isArray(response) ? response : response!.split(/[;,/\s]+/))
          .map((x) => x.trim().toUpperCase())
          .filter((x) => /^[A-D]$/.test(x)),
      ),
    ].sort();
    const correct =
      expected.length > 0 &&
      expected.length === got.length &&
      expected.every((val, idx) => val === got[idx]);
    return { correct, scoreDelta: correct ? marks : 0, skipped: false, selfChecked: false };
  }

  if (questionType === 'NAT') {
    const rawStr = Array.isArray(response) ? response[0] ?? '' : response ?? '';
    const gotNum = Number(rawStr.trim());
    const range = parseNumericRange(answerKey);
    if (!Number.isFinite(gotNum) || !range) {
      return { correct: false, scoreDelta: 0, skipped: false, selfChecked: false };
    }
    const correct = gotNum >= range.low - 1e-6 && gotNum <= range.high + 1e-6;
    return { correct, scoreDelta: correct ? marks : 0, skipped: false, selfChecked: false };
  }

  // MCQ (default)
  const gotStr = (Array.isArray(response) ? response[0] ?? '' : response ?? '').trim().toUpperCase();
  const correct = gotStr === keyUpper;
  const penalty = marks === 2 ? -2 / 3 : -1 / 3;
  return { correct, scoreDelta: correct ? marks : penalty, skipped: false, selfChecked: false };
}

function makeRecord(questionId: string, subjectId?: string, chapterId?: string): PyqQuestionRecord {
  return {
    questionId,
    ...(subjectId ? { subjectId } : {}),
    ...(chapterId ? { chapterId } : {}),
    attempts: [],
    solved: false,
    totalTimeSeconds: 0,
  };
}

function syncSubjectPyqRollups(db: AppDatabase, index: PyqIndex | null, subjectIds: Set<string>): void {
  if (!index || subjectIds.size === 0) return;
  const attempts = db.pyqAttempts ?? {};
  const synonyms = getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch);

  const uniqueSolvedBySubj = new Map<string, number>();
  const gradedTotalBySubj = new Map<string, number>();
  const gradedCorrectBySubj = new Map<string, number>();

  for (const q of index.questions) {
    const target = resolveQuestionTarget(q, db, synonyms);
    if (!target.subjectId || !subjectIds.has(target.subjectId)) continue;
    const rec = attempts[q.id];
    if (!rec || !rec.solved) continue;
    uniqueSolvedBySubj.set(target.subjectId, (uniqueSolvedBySubj.get(target.subjectId) ?? 0) + 1);
    if (rec.latestCorrect === true) {
      gradedTotalBySubj.set(target.subjectId, (gradedTotalBySubj.get(target.subjectId) ?? 0) + 1);
      gradedCorrectBySubj.set(target.subjectId, (gradedCorrectBySubj.get(target.subjectId) ?? 0) + 1);
    } else if (rec.latestCorrect === false) {
      gradedTotalBySubj.set(target.subjectId, (gradedTotalBySubj.get(target.subjectId) ?? 0) + 1);
    }
  }

  for (const subj of db.subjects) {
    if (!subjectIds.has(subj.id)) continue;
    const solved = uniqueSolvedBySubj.get(subj.id) ?? 0;
    const gTotal = gradedTotalBySubj.get(subj.id) ?? 0;
    const gCorrect = gradedCorrectBySubj.get(subj.id) ?? 0;
    subj.pyqSolved = solved;
    if (gTotal > 0) {
      subj.pyqAccuracyPct = Math.round((gCorrect / gTotal) * 100);
    } else {
      delete subj.pyqAccuracyPct;
    }
  }
}

function appendPyqLogDelta(
  db: AppDatabase,
  opts: {
    subjectId: string;
    chapterId?: string;
    date: string;
    count: number;
    correctCount?: number;
    minutesSpent?: number;
    source: 'gateoverflow' | 'gateoverflow_daily';
    note?: string;
    externalId?: string;
  },
): void {
  if (opts.count <= 0) return;
  const subj = db.subjects.find((s) => s.id === opts.subjectId);
  if (!subj) return;
  subj.pyqLogs.push({
    id: `pyqlog-${randomUUID().slice(0, 8)}`,
    subjectId: opts.subjectId,
    ...(opts.chapterId ? { chapterId: opts.chapterId } : {}),
    date: opts.date,
    count: opts.count,
    ...(opts.correctCount !== undefined ? { correctCount: opts.correctCount } : {}),
    ...(opts.minutesSpent !== undefined ? { minutesSpent: opts.minutesSpent } : {}),
    source: opts.source,
    ...(opts.note ? { note: opts.note } : {}),
    ...(opts.externalId ? { externalId: opts.externalId } : {}),
  });
}

export function recordSingleQuestionAttempt(
  db: AppDatabase,
  index: PyqIndex,
  questionId: string,
  input: {
    response: string | string[];
    timeSeconds?: number;
    mode?: PyqAttemptEntry['mode'];
  },
): {
  record: PyqQuestionRecord;
  grade: GradeResult;
  answerKey?: string;
  overridden: boolean;
} {
  const q = index.questions.find((x) => x.id === questionId);
  if (!q) throw new Error('Question not found.');
  const eff = getEffectiveQuestionKey(q, db);
  const grade = gradeQuestionResponse(input.response, eff.answerKey, eff.questionType, eff.marks);
  const target = resolveQuestionTarget(q, db);
  const nowIso = new Date().toISOString();
  const today = toLocalDateString(nowIso, db.settings.timezoneOffset);

  if (!db.pyqAttempts) db.pyqAttempts = {};
  const existing = db.pyqAttempts[questionId] ?? makeRecord(questionId, target.subjectId, target.chapterId);
  const wasSolved = existing.solved;
  const entry: PyqAttemptEntry = {
    id: `att-${randomUUID().slice(0, 8)}`,
    at: nowIso,
    mode: input.mode ?? 'bank',
    response: input.response,
    correct: grade.correct,
    skipped: grade.skipped,
    selfChecked: grade.selfChecked,
    ...(input.timeSeconds ? { timeSeconds: Math.max(0, Math.round(input.timeSeconds)) } : {}),
  };
  existing.attempts.push(entry);
  existing.latestAttemptAt = nowIso;
  existing.latestResponse = input.response;
  existing.latestSkipped = grade.skipped;
  if (!grade.skipped) {
    existing.solved = true;
    existing.latestCorrect = grade.correct;
  }
  existing.totalTimeSeconds += entry.timeSeconds ?? 0;
  existing.subjectId = target.subjectId;
  existing.chapterId = target.chapterId;
  db.pyqAttempts[questionId] = existing;

  if (target.subjectId) {
    syncSubjectPyqRollups(db, index, new Set([target.subjectId]));
    if (!grade.skipped && !wasSolved) {
      appendPyqLogDelta(db, {
        subjectId: target.subjectId,
        chapterId: target.chapterId,
        date: today,
        count: 1,
        correctCount: grade.correct === true ? 1 : 0,
        minutesSpent: entry.timeSeconds ? Math.max(1, Math.round(entry.timeSeconds / 60)) : undefined,
        source: 'gateoverflow',
        note: `Solved ${questionId}`,
      });
    }
  }

  return { record: existing, grade, answerKey: eff.answerKey, overridden: eff.overridden };
}

export interface HydratedTestItem {
  questionId: string;
  order: number;
  response?: string | string[];
  markedForReview?: boolean;
  skipped?: boolean;
  timeSeconds?: number;
  marks: 1 | 2;
  questionType: PyqQuestionType;
  examYear?: number;
  segments: PyqQuestion['segments'];
  croppedHeightWarning?: boolean;
  bookmarked?: boolean;
  listIds?: string[];
  // Post-submission review fields ONLY (strictly stripped during active tests!)
  correct?: boolean | null;
  selfChecked?: boolean;
  answerKey?: string;
  hasKey?: boolean;
  overridden?: boolean;
  exam?: string;
  examSet?: string;
  subjectHint?: string;
  topicHint?: string;
  subjectId?: string;
  chapterId?: string;
  links?: PyqQuestionLink[];
  tags?: string[];
  difficulty?: PyqDifficulty;
  difficultyOverridden?: boolean;
  isDescriptive?: boolean;
}

export interface HydratedTestSession extends Omit<PyqTestSession, 'items'> {
  items: HydratedTestItem[];
}

/**
 * Hydrates a test session for the client.
 * STRICT ANTI-SPOILER: while `status === 'in_progress'`, ONLY `examYear`, `questionType`, `marks`,
 * and crop `segments` are exposed. Branch/set, subject/topic, answer key, and ALL links are hidden!
 */
export function hydrateTestSession(
  test: PyqTestSession,
  index: PyqIndex | null,
  db: AppDatabase,
): HydratedTestSession {
  const qMap = new Map((index?.questions ?? []).map((q) => [q.id, q]));
  const bookmarkSet = new Set(db.pyqBookmarks ?? []);
  const questionListMap = getQuestionListIdsMap(db);
  const isReview = test.status === 'completed';
  const synonyms = isReview
    ? getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch)
    : undefined;

  const items: HydratedTestItem[] = test.items.map((item) => {
    const q = qMap.get(item.questionId);
    const eff = q ? getEffectiveQuestionKey(q, db) : undefined;
    const base: HydratedTestItem = {
      questionId: item.questionId,
      order: item.order,
      response: item.response,
      markedForReview: item.markedForReview,
      skipped: item.skipped,
      timeSeconds: item.timeSeconds,
      marks: eff?.marks ?? item.marks,
      questionType: eff?.questionType ?? item.questionType,
      examYear: q?.examYear ?? item.examYear,
      segments: q?.segments ?? [],
      ...(q?.croppedHeightWarning ? { croppedHeightWarning: true } : {}),
      bookmarked: bookmarkSet.has(item.questionId),
      listIds: questionListMap.get(item.questionId) ?? [],
    };
    if (!isReview) {
      return base;
    }
    const target = q ? resolveQuestionTarget(q, db, synonyms) : undefined;
    const diff = q ? getEffectiveQuestionDifficulty(q, db) : { difficulty: 'untagged' as PyqDifficulty, overridden: false };
    return {
      ...base,
      correct: item.correct,
      selfChecked: item.selfChecked,
      answerKey: eff?.answerKey ?? item.answerKeySnapshot,
      hasKey: Boolean(eff?.hasKey || item.answerKeySnapshot),
      overridden: eff?.overridden ?? false,
      exam: q?.exam,
      examSet: q?.examSet,
      subjectHint: q?.subjectHint,
      topicHint: q?.topicHint,
      subjectId: target?.subjectId,
      chapterId: target?.chapterId,
      links: q?.links ?? [],
      tags: q?.tags ?? [],
      difficulty: diff.difficulty,
      difficultyOverridden: diff.overridden,
      ...(q?.isDescriptive ? { isDescriptive: true } : {}),
    };
  });

  return {
    ...test,
    ...(test.chapterCoverage
      ? {
          chapterCoverage: isReview
            ? test.chapterCoverage
            : {
                totalChapters: test.chapterCoverage.totalChapters,
                eligibleChapters: test.chapterCoverage.eligibleChapters,
                coveredChapters: test.chapterCoverage.coveredChapters,
              },
        }
      : {}),
    items,
  };
}

function buildTestItems(questions: PyqQuestion[], db: AppDatabase): { items: PyqTestItem[]; totalMarks: number } {
  let totalMarks = 0;
  const items: PyqTestItem[] = questions.map((q, idx) => {
    const eff = getEffectiveQuestionKey(q, db);
    totalMarks += eff.marks;
    return {
      questionId: q.id,
      order: idx + 1,
      marks: eff.marks,
      questionType: eff.questionType,
      examYear: q.examYear,
    };
  });
  return { items, totalMarks };
}

export function createRegularMockTest(
  db: AppDatabase,
  index: PyqIndex,
  paperId: string,
  opts?: { strictMode?: boolean; scheduledBlockId?: string },
): PyqTestSession {
  const paper = index.papers.find((p) => p.id === paperId);
  if (!paper) throw new Error('Paper not found in index.');
  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  const qs = paper.questionIds.map((id) => qMap.get(id)).filter((q): q is PyqQuestion => Boolean(q));
  if (qs.length === 0) throw new Error('Paper has no indexed questions.');

  const nowIso = new Date().toISOString();
  const { items, totalMarks } = buildTestItems(qs, db);
  const session: PyqTestSession = {
    id: `test-${randomUUID().slice(0, 8)}`,
    title: paper.title,
    mode: 'regular_mock',
    status: 'in_progress',
    strictMode: Boolean(opts?.strictMode),
    paperId: paper.id,
    durationMinutes: paper.recommendedMinutes,
    elapsedSeconds: 0,
    totalMarks,
    startedAt: nowIso,
    updatedAt: nowIso,
    ...(opts?.scheduledBlockId ? { scheduledBlockId: opts.scheduledBlockId } : {}),
    items,
  };

  if (!db.pyqTests) db.pyqTests = [];
  db.pyqTests.unshift(session);
  return session;
}

interface TargetChapterRef {
  key: string;
  subjectId: string;
  chapterId: string;
}

const UNASSIGNED_BUCKET_SUFFIX = '::__unassigned__';

function collectTargetChapters(
  db: AppDatabase,
  subjectSet: Set<string>,
  chapterSet: Set<string> | null,
): TargetChapterRef[] {
  const refs: TargetChapterRef[] = [];
  for (const subj of db.subjects) {
    if (!subjectSet.has(subj.id)) continue;
    for (const ch of subj.chapters) {
      if (chapterSet && !chapterSet.has(ch.id)) continue;
      refs.push({
        key: `${subj.id}::${ch.id}`,
        subjectId: subj.id,
        chapterId: ch.id,
      });
    }
  }
  return refs;
}

/**
 * Proportional weightage selector with real-chapter Round 1 guarantee:
 * - Round 1a: Deals 1 primary Q per eligible real chapter across ALL papers before any fill.
 * - Round 1b: When padPool is present (fillUntaggedOnShortfall), covers missing real chapters.
 * - Round 2a/2b: Shortest-paper-first proportional fill weighted by each bucket's initial share
 *   of the matching PYQ pool (`deficit = targetShare * (len + 1) - assignedCount`), including
 *   each subject's `Unassigned / General` peer bucket. Strictly non-overlapping across papers.
 * - Pass 3: Anti-spoiler reshuffle so questions are never grouped by chapter.
 * - Coverage summaries (`totalChapters`, `eligibleChapters`, `coveredChapters`) count real
 *   syllabus chapters only.
 */
function buildWeightedCoverageResult(
  primaryPool: PyqQuestion[],
  padPool: PyqQuestion[],
  slotCount: number,
  questionsPerPaper: number,
  targetChapters: TargetChapterRef[],
  resolveTarget: (q: PyqQuestion) => { subjectId?: string; chapterId?: string },
  seed: string,
): {
  papers: PyqQuestion[][];
  paperCoverages: PyqChapterCoverageSummary[];
  seriesCoverage: PyqChapterCoverageSummary;
} {
  const realKeySet = new Set(targetChapters.map((c) => c.key));
  const resolvedKeyCache = new Map<string, { bucketKey: string; isReal: boolean }>();

  const classify = (q: PyqQuestion): { bucketKey: string; isReal: boolean } => {
    const cached = resolvedKeyCache.get(q.id);
    if (cached) return cached;
    const t = resolveTarget(q);
    const chKey = t.subjectId && t.chapterId ? `${t.subjectId}::${t.chapterId}` : null;
    const entry =
      chKey && realKeySet.has(chKey)
        ? { bucketKey: chKey, isReal: true }
        : { bucketKey: `${t.subjectId ?? 'unknown'}${UNASSIGNED_BUCKET_SUFFIX}`, isReal: false };
    resolvedKeyCache.set(q.id, entry);
    return entry;
  };

  const bucketize = (pool: PyqQuestion[], tag: string): Map<string, PyqQuestion[]> => {
    const map = new Map<string, PyqQuestion[]>();
    for (const q of pool) {
      const { bucketKey } = classify(q);
      const list = map.get(bucketKey) ?? [];
      list.push(q);
      map.set(bucketKey, list);
    }
    for (const [k, list] of map.entries()) {
      map.set(k, seededShuffle(list, `${seed}:${tag}:${k}`));
    }
    return map;
  };

  const primaryBuckets = bucketize(primaryPool, 'pri');
  const padBuckets = padPool.length > 0 ? bucketize(padPool, 'pad') : new Map<string, PyqQuestion[]>();

  // Snapshot initial bucket sizes before Round 1 shifts items out so proportional weights stay accurate.
  const snapshotWeights = (buckets: Map<string, PyqQuestion[]>) => {
    const weights = new Map<string, number>();
    let total = 0;
    for (const [k, list] of buckets.entries()) {
      weights.set(k, list.length);
      total += list.length;
    }
    return { weights, total };
  };
  const combinedBuckets = new Map<string, number>();
  let totalCombinedWeight = 0;
  for (const [k, list] of primaryBuckets.entries()) {
    combinedBuckets.set(k, (combinedBuckets.get(k) ?? 0) + list.length);
    totalCombinedWeight += list.length;
  }
  for (const [k, list] of padBuckets.entries()) {
    combinedBuckets.set(k, (combinedBuckets.get(k) ?? 0) + list.length);
    totalCombinedWeight += list.length;
  }
  const primarySnapshot = padPool.length > 0
    ? { weights: combinedBuckets, total: totalCombinedWeight }
    : snapshotWeights(primaryBuckets);
  const padSnapshot = snapshotWeights(padBuckets);

  const papers: PyqQuestion[][] = Array.from({ length: slotCount }, () => []);
  const coveredRealPerPaper: Array<Set<string>> = Array.from({ length: slotCount }, () => new Set());
  const bucketCountsPerPaper: Array<Map<string, number>> = Array.from({ length: slotCount }, () => new Map());
  const usedIds = new Set<string>();

  const takeOne = (q: PyqQuestion, pIdx: number, bucketKey: string, isReal: boolean) => {
    papers[pIdx].push(q);
    usedIds.add(q.id);
    bucketCountsPerPaper[pIdx].set(bucketKey, (bucketCountsPerPaper[pIdx].get(bucketKey) ?? 0) + 1);
    if (isReal) coveredRealPerPaper[pIdx].add(bucketKey);
  };

  const shiftUnused = (buckets: Map<string, PyqQuestion[]>, key: string): PyqQuestion | undefined => {
    const list = buckets.get(key);
    while (list && list.length > 0) {
      const candidate = list.shift()!;
      if (!usedIds.has(candidate.id)) return candidate;
    }
    return undefined;
  };

  // Round 1a: Guarantee 1 primary question per eligible REAL chapter across ALL papers.
  for (let pIdx = 0; pIdx < slotCount; pIdx += 1) {
    const keys = seededShuffle(
      [...primaryBuckets.keys()].filter((k) => realKeySet.has(k) && (primaryBuckets.get(k)?.length ?? 0) > 0),
      `${seed}:r1a:${pIdx}`,
    );
    for (const k of keys) {
      if (papers[pIdx].length >= questionsPerPaper) break;
      const q = shiftUnused(primaryBuckets, k);
      if (q) takeOne(q, pIdx, k, true);
    }
  }

  // Round 1b: Cover still-missing real chapters with pad questions when allowed.
  if (padPool.length > 0) {
    for (let pIdx = 0; pIdx < slotCount; pIdx += 1) {
      if (papers[pIdx].length >= questionsPerPaper) continue;
      const keys = seededShuffle(
        [...padBuckets.keys()].filter(
          (k) =>
            realKeySet.has(k) &&
            !coveredRealPerPaper[pIdx].has(k) &&
            (padBuckets.get(k)?.length ?? 0) > 0,
        ),
        `${seed}:r1b:${pIdx}`,
      );
      for (const k of keys) {
        if (papers[pIdx].length >= questionsPerPaper) break;
        const q = shiftUnused(padBuckets, k);
        if (q) takeOne(q, pIdx, k, true);
      }
    }
  }

  // Round 2a / 2b: Shortest-paper-first proportional fill weighted by initial PYQ pool share.
  // Advancing the shortest incomplete paper ensures a paper missing a scarce chapter catches up
  // before other papers drain remaining buckets.
  const runWeightedFill = (
    buckets: Map<string, PyqQuestion[]>,
    weights: Map<string, number>,
    totalWeight: number,
    salt: string,
  ) => {
    if (totalWeight <= 0) return;
    let step = 0;
    while (true) {
      let bestPIdx = -1;
      let bestLen = Infinity;
      for (let pIdx = 0; pIdx < slotCount; pIdx += 1) {
        const len = papers[pIdx].length;
        if (len >= questionsPerPaper) continue;
        if (len < bestLen) {
          bestLen = len;
          bestPIdx = pIdx;
        }
      }
      if (bestPIdx === -1) return;

      const active = [...buckets.keys()].filter((k) => (buckets.get(k)?.length ?? 0) > 0);
      if (active.length === 0) return;

      const counts = bucketCountsPerPaper[bestPIdx];
      const nextLen = papers[bestPIdx].length + 1;
      let maxDeficit = -Infinity;
      const deficits = new Map<string, number>();
      for (const k of active) {
        const share = (weights.get(k) ?? 0) / totalWeight;
        const deficit = share * nextLen - (counts.get(k) ?? 0);
        deficits.set(k, deficit);
        if (deficit > maxDeficit) maxDeficit = deficit;
      }
      const candidates = active.filter((k) => (deficits.get(k) ?? -Infinity) >= maxDeficit - 1e-9);
      const chosenKey = seededShuffle(candidates, `${seed}:${salt}:${step}:${bestPIdx}`)[0];
      const q = shiftUnused(buckets, chosenKey);
      if (q) {
        takeOne(q, bestPIdx, chosenKey, realKeySet.has(chosenKey));
      }
      step += 1;
    }
  };

  runWeightedFill(primaryBuckets, primarySnapshot.weights, primarySnapshot.total, 'wt-pri');
  if (padPool.length > 0) {
    runWeightedFill(padBuckets, padSnapshot.weights, padSnapshot.total, 'wt-pad');
  }

  // Coverage summaries count REAL syllabus chapters only.
  const eligibleRealKeys = new Set<string>();
  for (const k of primaryBuckets.keys()) {
    if (realKeySet.has(k)) eligibleRealKeys.add(k);
  }
  for (const k of padBuckets.keys()) {
    if (realKeySet.has(k)) eligibleRealKeys.add(k);
  }

  const emptyChapterIds = targetChapters.filter((c) => !eligibleRealKeys.has(c.key)).map((c) => c.chapterId);
  const unionCovered = new Set<string>();
  const nonEmptyPapers: PyqQuestion[][] = [];
  const paperCoverages: PyqChapterCoverageSummary[] = [];

  for (let pIdx = 0; pIdx < slotCount; pIdx += 1) {
    if (papers[pIdx].length === 0) continue;
    // Pass 3: Anti-spoiler reshuffle so questions are never grouped by chapter or round-robin order.
    nonEmptyPapers.push(seededShuffle(papers[pIdx], `${seed}:order:${pIdx}`));
    const cov = coveredRealPerPaper[pIdx];
    for (const k of cov) unionCovered.add(k);
    const overflowChapterIds = targetChapters
      .filter((c) => eligibleRealKeys.has(c.key) && !cov.has(c.key))
      .map((c) => c.chapterId);
    paperCoverages.push({
      totalChapters: targetChapters.length,
      eligibleChapters: eligibleRealKeys.size,
      coveredChapters: cov.size,
      emptyChapterIds,
      overflowChapterIds,
    });
  }

  const seriesOverflowIds = targetChapters
    .filter((c) => eligibleRealKeys.has(c.key) && !unionCovered.has(c.key))
    .map((c) => c.chapterId);

  return {
    papers: nonEmptyPapers,
    paperCoverages,
    seriesCoverage: {
      totalChapters: targetChapters.length,
      eligibleChapters: eligibleRealKeys.size,
      coveredChapters: unionCovered.size,
      emptyChapterIds,
      overflowChapterIds: seriesOverflowIds,
    },
  };
}

export interface CustomMockFilterInput {
  title?: string;
  count: number;
  subjectIds?: string[];
  chapterIds?: string[];
  questionTypes?: PyqQuestionType[];
  years?: number[];
  marks?: Array<1 | 2>;
  difficulties?: PyqDifficulty[];
  tags?: string[];
  fillUntaggedOnShortfall?: boolean;
  includeDescriptive?: boolean;
  onlyUnattempted?: boolean;
  onlyWrong?: boolean;
  onlyKeyed?: boolean;
  listId?: string;
  bookmarkedOnly?: boolean;
  preserveOrder?: boolean;
  untimed?: boolean;
  ensureChapterCoverage?: boolean;
  seed?: string;
}

export function createCustomMockTest(
  db: AppDatabase,
  index: PyqIndex,
  input: CustomMockFilterInput,
): PyqTestSession {
  const count = Math.max(1, Math.min(100, Math.round(input.count)));
  const subjectSet = input.subjectIds?.length ? new Set(input.subjectIds) : null;
  const chapterSet = input.chapterIds?.length ? new Set(input.chapterIds) : null;
  const typeSet = input.questionTypes?.length ? new Set(input.questionTypes) : null;
  const yearSet = input.years?.length ? new Set(input.years) : null;
  const markSet = input.marks?.length ? new Set(input.marks) : null;
  const diffSet = input.difficulties?.length ? new Set(input.difficulties) : null;
  const tagSet = input.tags?.length ? new Set(input.tags.map((t) => t.trim().toLowerCase()).filter(Boolean)) : null;
  const bookmarkSet = input.bookmarkedOnly ? new Set(db.pyqBookmarks ?? []) : null;
  let listOrderMap: Map<string, number> | null = null;
  if (input.listId) {
    const targetList = (db.pyqLists ?? []).find((l) => l.id === input.listId);
    if (!targetList) throw new Error('Custom list not found.');
    listOrderMap = new Map(targetList.questionIds.map((id, i) => [id, i]));
  }
  const synonyms = getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch);
  const attempts = db.pyqAttempts ?? {};

  const matchesBaseFilters = (q: PyqQuestion): boolean => {
    if (bookmarkSet && !bookmarkSet.has(q.id)) return false;
    if (listOrderMap && !listOrderMap.has(q.id)) return false;
    if (q.isQuarantinedGa && !db.settings.pyqSettings?.showQuarantinedGa) return false;
    if (q.isDescriptive && !input.includeDescriptive) return false;
    const eff = getEffectiveQuestionKey(q, db);
    if (input.onlyKeyed && !eff.hasKey) return false;
    if (typeSet && !typeSet.has(eff.questionType)) return false;
    if (yearSet && (!q.examYear || !yearSet.has(q.examYear))) return false;
    if (markSet && !markSet.has(eff.marks)) return false;
    if (tagSet && !(q.tags ?? []).some((t) => tagSet.has(t.toLowerCase()))) return false;
    if (subjectSet || chapterSet) {
      const target = resolveQuestionTarget(q, db, synonyms);
      if (subjectSet && (!target.subjectId || !subjectSet.has(target.subjectId))) return false;
      if (chapterSet && (!target.chapterId || !chapterSet.has(target.chapterId))) return false;
    }
    const rec = attempts[q.id];
    if (input.onlyUnattempted && rec?.solved) return false;
    if (input.onlyWrong && rec?.latestCorrect !== false) return false;
    return true;
  };

  const basePool = index.questions.filter(matchesBaseFilters);
  if (listOrderMap && input.preserveOrder) {
    basePool.sort(
      (a, b) => (listOrderMap.get(a.id) ?? Infinity) - (listOrderMap.get(b.id) ?? Infinity),
    );
  }
  const seed = input.seed || randomUUID();
  const orderItems = (pool: PyqQuestion[], salt = ''): PyqQuestion[] =>
    listOrderMap && input.preserveOrder ? pool : seededShuffle(pool, salt ? `${seed}:${salt}` : seed);
  const primaryPool = diffSet
    ? basePool.filter((q) => diffSet.has(getEffectiveQuestionDifficulty(q, db).difficulty))
    : basePool;
  const padPool =
    diffSet && input.fillUntaggedOnShortfall && !diffSet.has('untagged')
      ? basePool.filter((q) => getEffectiveQuestionDifficulty(q, db).difficulty === 'untagged')
      : [];

  const targetChapters =
    input.ensureChapterCoverage &&
    subjectSet &&
    !(chapterSet && chapterSet.size === 1) &&
    !(listOrderMap && input.preserveOrder)
      ? collectTargetChapters(db, subjectSet, chapterSet)
      : [];

  let picked: PyqQuestion[];
  let chapterCoverage: PyqChapterCoverageSummary | undefined;

  if (targetChapters.length > 1) {
    const covResult = buildWeightedCoverageResult(
      primaryPool,
      padPool,
      1,
      count,
      targetChapters,
      (q) => resolveQuestionTarget(q, db, synonyms),
      seed,
    );
    picked = covResult.papers[0] ?? [];
    chapterCoverage = covResult.paperCoverages[0];
  } else if (diffSet) {
    if (padPool.length > 0 && primaryPool.length < count) {
      picked = [
        ...orderItems(primaryPool),
        ...orderItems(padPool, 'pad'),
      ].slice(0, count);
    } else {
      picked = orderItems(primaryPool).slice(0, count);
    }
  } else {
    picked = orderItems(primaryPool).slice(0, count);
  }

  if (picked.length === 0) {
    throw new Error('No indexed questions match those filters.');
  }
  const { items, totalMarks } = buildTestItems(picked, db);
  const durationMinutes = Math.max(10, Math.round(totalMarks * 1.8));
  const nowIso = new Date().toISOString();

  const session: PyqTestSession = {
    id: `test-${randomUUID().slice(0, 8)}`,
    title: input.title?.trim() || `Custom Mock · ${picked.length} Qs`,
    mode: 'custom_mock',
    status: 'in_progress',
    untimed: Boolean(input.untimed),
    durationMinutes,
    elapsedSeconds: 0,
    totalMarks,
    startedAt: nowIso,
    updatedAt: nowIso,
    ...(chapterCoverage ? { chapterCoverage } : {}),
    items,
  };

  if (!db.pyqTests) db.pyqTests = [];
  db.pyqTests.unshift(session);
  return session;
}

function buildSeriesPaperSlots(
  pool: PyqQuestion[],
  questionsPerPaper: number,
  paperCount: number,
  seed: string,
  coverage?: {
    targetChapters: TargetChapterRef[];
    resolveTarget: (q: PyqQuestion) => { subjectId?: string; chapterId?: string };
  },
): { slots: PyqSeriesPaperSlot[]; seriesCoverage?: PyqChapterCoverageSummary } {
  if (coverage && coverage.targetChapters.length > 1) {
    const result = buildWeightedCoverageResult(
      pool,
      [],
      paperCount,
      questionsPerPaper,
      coverage.targetChapters,
      coverage.resolveTarget,
      seed,
    );
    const slots: PyqSeriesPaperSlot[] = result.papers.map((qs, idx) => ({
      index: idx + 1,
      label: `Paper ${idx + 1}`,
      questionIds: qs.map((q) => q.id),
      status: 'ready',
      chapterCoverage: result.paperCoverages[idx],
    }));
    return { slots, seriesCoverage: result.seriesCoverage };
  }

  const shuffled = seededShuffle(pool, seed);
  const slots: PyqSeriesPaperSlot[] = [];
  let cursor = 0;
  for (let i = 0; i < paperCount; i += 1) {
    const slice = shuffled.slice(cursor, cursor + questionsPerPaper);
    if (slice.length === 0) break;
    cursor += slice.length;
    slots.push({
      index: i + 1,
      label: `Paper ${i + 1}`,
      questionIds: slice.map((q) => q.id),
      status: 'ready',
    });
  }
  return { slots };
}

export function createSeriesCollection(
  db: AppDatabase,
  index: PyqIndex,
  input: {
    name: string;
    subjectIds: string[];
    chapterIds?: string[];
    questionsPerPaper: number;
    paperCount: number;
    onlyKeyed?: boolean;
    questionTypes?: PyqQuestionType[];
    ensureChapterCoverage?: boolean;
    seed?: string;
  },
): PyqSeriesCollection {
  if (!input.subjectIds.length) {
    throw new Error('Select at least one subject for the test series.');
  }
  const questionsPerPaper = Math.max(5, Math.min(100, Math.round(input.questionsPerPaper)));
  const paperCount = Math.max(1, Math.min(10, Math.round(input.paperCount)));
  const subjectSet = new Set(input.subjectIds);
  const chapterSet = input.chapterIds?.length ? new Set(input.chapterIds) : null;
  const typeSet = input.questionTypes?.length ? new Set(input.questionTypes) : null;
  const synonyms = getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch);

  const pool = index.questions.filter((q) => {
    if (q.isQuarantinedGa && !db.settings.pyqSettings?.showQuarantinedGa) return false;
    if (q.isDescriptive) return false;
    const eff = getEffectiveQuestionKey(q, db);
    if (input.onlyKeyed && !eff.hasKey) return false;
    if (typeSet && !typeSet.has(eff.questionType)) return false;
    const target = resolveQuestionTarget(q, db, synonyms);
    if (!target.subjectId || !subjectSet.has(target.subjectId)) return false;
    if (chapterSet && (!target.chapterId || !chapterSet.has(target.chapterId))) return false;
    return true;
  });

  if (pool.length === 0) {
    throw new Error('No questions found for the selected subjects.');
  }

  const useCoverage = Boolean(input.ensureChapterCoverage) && !(chapterSet && chapterSet.size === 1);
  const { slots, seriesCoverage } = buildSeriesPaperSlots(
    pool,
    questionsPerPaper,
    paperCount,
    input.seed || randomUUID(),
    useCoverage
      ? {
          targetChapters: collectTargetChapters(db, subjectSet, chapterSet),
          resolveTarget: (q) => resolveQuestionTarget(q, db, synonyms),
        }
      : undefined,
  );
  const series: PyqSeriesCollection = {
    id: `series-${randomUUID().slice(0, 8)}`,
    name: input.name.trim() || 'Subject Test Series',
    subjectIds: [...subjectSet],
    ...(chapterSet ? { chapterIds: [...chapterSet] } : {}),
    questionsPerPaper,
    paperCount: slots.length,
    onlyKeyed: Boolean(input.onlyKeyed),
    ...(typeSet ? { questionTypes: [...typeSet] } : {}),
    ...(useCoverage ? { ensureChapterCoverage: true } : {}),
    ...(seriesCoverage ? { chapterCoverage: seriesCoverage } : {}),
    createdAt: new Date().toISOString(),
    papers: slots,
  };

  if (!db.pyqSeriesCollections) db.pyqSeriesCollections = [];
  db.pyqSeriesCollections.unshift(series);
  return series;
}

export function startSeriesPaper(
  db: AppDatabase,
  index: PyqIndex,
  seriesId: string,
  paperIndex: number,
): PyqTestSession {
  const series = db.pyqSeriesCollections?.find((s) => s.id === seriesId);
  if (!series) throw new Error('Series collection not found.');
  const slot = series.papers.find((p) => p.index === paperIndex);
  if (!slot) throw new Error('Series paper not found.');

  if (slot.testId) {
    const existing = db.pyqTests?.find((t) => t.id === slot.testId);
    if (existing) return existing;
  }

  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  const qs = slot.questionIds.map((id) => qMap.get(id)).filter((q): q is PyqQuestion => Boolean(q));
  const { items, totalMarks } = buildTestItems(qs, db);
  const nowIso = new Date().toISOString();

  const session: PyqTestSession = {
    id: `test-${randomUUID().slice(0, 8)}`,
    title: `${series.name} · ${slot.label}`,
    mode: 'subject_series',
    status: 'in_progress',
    seriesId: series.id,
    seriesPaperIndex: slot.index,
    durationMinutes: Math.max(15, Math.round(totalMarks * 1.8)),
    elapsedSeconds: 0,
    totalMarks,
    startedAt: nowIso,
    updatedAt: nowIso,
    ...(slot.chapterCoverage ? { chapterCoverage: slot.chapterCoverage } : {}),
    items,
  };

  if (!db.pyqTests) db.pyqTests = [];
  db.pyqTests.unshift(session);
  slot.testId = session.id;
  slot.status = 'in_progress';
  return session;
}

/**
 * Regenerates papers for a series NON-DESTRUCTIVELY:
 * completed tests remain permanently in `db.pyqTests` History and `pyqSolved` never drops.
 */
export function regenerateSeriesCollection(
  db: AppDatabase,
  index: PyqIndex,
  seriesId: string,
): PyqSeriesCollection {
  const series = db.pyqSeriesCollections?.find((s) => s.id === seriesId);
  if (!series) throw new Error('Series collection not found.');
  const subjectSet = new Set(series.subjectIds);
  const chapterSet = series.chapterIds?.length ? new Set(series.chapterIds) : null;
  const typeSet = series.questionTypes?.length ? new Set(series.questionTypes) : null;
  const synonyms = getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch);

  const pool = index.questions.filter((q) => {
    if (q.isQuarantinedGa && !db.settings.pyqSettings?.showQuarantinedGa) return false;
    if (q.isDescriptive) return false;
    const eff = getEffectiveQuestionKey(q, db);
    if (series.onlyKeyed && !eff.hasKey) return false;
    if (typeSet && !typeSet.has(eff.questionType)) return false;
    const target = resolveQuestionTarget(q, db, synonyms);
    if (!target.subjectId || !subjectSet.has(target.subjectId)) return false;
    if (chapterSet && (!target.chapterId || !chapterSet.has(target.chapterId))) return false;
    return true;
  });

  if (pool.length === 0) throw new Error('No matching questions available to regenerate.');
  const useCoverage = Boolean(series.ensureChapterCoverage) && !(chapterSet && chapterSet.size === 1);
  const { slots, seriesCoverage } = buildSeriesPaperSlots(
    pool,
    series.questionsPerPaper,
    series.paperCount,
    randomUUID(),
    useCoverage
      ? {
          targetChapters: collectTargetChapters(db, subjectSet, chapterSet),
          resolveTarget: (q) => resolveQuestionTarget(q, db, synonyms),
        }
      : undefined,
  );
  series.papers = slots;
  if (seriesCoverage) series.chapterCoverage = seriesCoverage;
  else delete series.chapterCoverage;
  series.regeneratedAt = new Date().toISOString();
  return series;
}

export class TestConflictError extends Error {
  readonly status = 409;
  constructor(message: string) {
    super(message);
    this.name = 'TestConflictError';
  }
}

export function autosaveTestSession(
  db: AppDatabase,
  testId: string,
  patch: {
    elapsedSeconds?: number;
    items?: Array<{
      questionId: string;
      response?: string | string[];
      markedForReview?: boolean;
      skipped?: boolean;
      timeSeconds?: number;
    }>;
  },
): PyqTestSession {
  const session = db.pyqTests?.find((t) => t.id === testId);
  if (!session) throw new Error('Test session not found.');
  if (session.status === 'completed') {
    throw new TestConflictError('Test is already completed and cannot be autosaved.');
  }

  const nowIso = new Date().toISOString();
  if (typeof patch.elapsedSeconds === 'number' && Number.isFinite(patch.elapsedSeconds)) {
    session.elapsedSeconds = Math.max(0, Math.round(patch.elapsedSeconds));
  }
  if (Array.isArray(patch.items)) {
    const byId = new Map(session.items.map((it) => [it.questionId, it]));
    for (const upd of patch.items) {
      const target = byId.get(upd.questionId);
      if (!target) continue;
      if (upd.response !== undefined) target.response = upd.response;
      if (upd.markedForReview !== undefined) target.markedForReview = Boolean(upd.markedForReview);
      if (upd.skipped !== undefined) target.skipped = Boolean(upd.skipped);
      if (typeof upd.timeSeconds === 'number' && Number.isFinite(upd.timeSeconds)) {
        target.timeSeconds = Math.max(0, Math.round(upd.timeSeconds));
      }
    }
  }
  session.updatedAt = nowIso;
  session.lastAutosavedAt = nowIso;
  return session;
}

/**
 * Strictly idempotent submit:
 * - Calling submit on an already completed test returns the existing graded session without
 *   duplicating `pyqLogs`, `attempts`, or `studySessions`.
 * - Logs ONE valid-ISO `studySession` (`kind: 'test'`) unless already tracked by a Focus Drawer stopwatch.
 */
export function submitTestSession(
  db: AppDatabase,
  index: PyqIndex,
  testId: string,
  opts?: { elapsedSeconds?: number },
): PyqTestSession {
  const session = db.pyqTests?.find((t) => t.id === testId);
  if (!session) throw new Error('Test session not found.');
  if (session.status === 'completed') {
    return session;
  }

  if (typeof opts?.elapsedSeconds === 'number' && Number.isFinite(opts.elapsedSeconds)) {
    session.elapsedSeconds = Math.max(session.elapsedSeconds, Math.round(opts.elapsedSeconds));
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const today = toLocalDateString(nowIso, db.settings.timezoneOffset);
  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  const synonyms = getBranchTopicSynonyms(db.settings.examBranch ?? 'CSE', db.settings.secondaryBranch);

  if (!db.pyqAttempts) db.pyqAttempts = {};
  let score = 0;
  let maxScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;
  let pendingSelfCheckCount = 0;
  const touchedSubjects = new Set<string>();
  const deltaBySubject = new Map<string, { count: number; correct: number; seconds: number }>();

  for (const item of session.items) {
    const q = qMap.get(item.questionId);
    const eff = q
      ? getEffectiveQuestionKey(q, db)
      : { answerKey: item.answerKeySnapshot, hasKey: Boolean(item.answerKeySnapshot), questionType: item.questionType, marks: item.marks, overridden: false };

    const grade = gradeQuestionResponse(item.response, eff.answerKey, eff.questionType, eff.marks);
    item.marks = eff.marks;
    item.questionType = eff.questionType;
    item.answerKeySnapshot = eff.answerKey;
    item.correct = grade.correct;
    item.skipped = grade.skipped;
    item.selfChecked = grade.selfChecked;

    maxScore += eff.marks;
    score += grade.scoreDelta;
    if (grade.skipped) skippedCount += 1;
    else if (grade.selfChecked) pendingSelfCheckCount += 1;
    else if (grade.correct) correctCount += 1;
    else wrongCount += 1;

    if (!q) continue;
    const target = resolveQuestionTarget(q, db, synonyms);
    const existing = db.pyqAttempts[q.id] ?? makeRecord(q.id, target.subjectId, target.chapterId);
    const wasSolved = existing.solved;

    const entry: PyqAttemptEntry = {
      id: `att-${randomUUID().slice(0, 8)}`,
      at: nowIso,
      mode: session.mode,
      testId: session.id,
      response: item.response ?? '',
      correct: grade.correct,
      skipped: grade.skipped,
      selfChecked: grade.selfChecked,
      ...(item.timeSeconds ? { timeSeconds: item.timeSeconds } : {}),
    };
    existing.attempts.push(entry);
    existing.latestAttemptAt = nowIso;
    existing.latestResponse = entry.response;
    existing.latestSkipped = grade.skipped;
    if (!grade.skipped) {
      existing.solved = true;
      existing.latestCorrect = grade.correct;
    }
    existing.totalTimeSeconds += item.timeSeconds ?? 0;
    existing.subjectId = target.subjectId;
    existing.chapterId = target.chapterId;
    db.pyqAttempts[q.id] = existing;

    if (target.subjectId) {
      touchedSubjects.add(target.subjectId);
      if (!grade.skipped && !wasSolved) {
        const d = deltaBySubject.get(target.subjectId) ?? { count: 0, correct: 0, seconds: 0 };
        d.count += 1;
        if (grade.correct === true) d.correct += 1;
        d.seconds += item.timeSeconds ?? 0;
        deltaBySubject.set(target.subjectId, d);
      }
    }
  }

  const gradedTotal = correctCount + wrongCount;
  session.status = 'completed';
  session.completedAt = nowIso;
  session.updatedAt = nowIso;
  session.score = Math.round(score * 100) / 100;
  session.maxScore = maxScore;
  session.correctCount = correctCount;
  session.wrongCount = wrongCount;
  session.skippedCount = skippedCount;
  session.pendingSelfCheckCount = pendingSelfCheckCount;
  session.accuracyPct = gradedTotal > 0 ? Math.round((correctCount / gradedTotal) * 100) : undefined;

  // Roll up subject pyqSolved + pyqAccuracyPct and log exact deltas
  syncSubjectPyqRollups(db, index, touchedSubjects);
  for (const [subjectId, delta] of deltaBySubject.entries()) {
    appendPyqLogDelta(db, {
      subjectId,
      date: today,
      count: delta.count,
      correctCount: delta.correct,
      minutesSpent: delta.seconds > 0 ? Math.max(1, Math.round(delta.seconds / 60)) : undefined,
      source: session.mode === 'daily_15' ? 'gateoverflow_daily' : 'gateoverflow',
      note: session.title,
      externalId: session.id,
    });
  }

  // Update series slot status if part of a series
  if (session.seriesId && session.seriesPaperIndex !== undefined) {
    const slot = db.pyqSeriesCollections
      ?.find((s) => s.id === session.seriesId)
      ?.papers.find((p) => p.index === session.seriesPaperIndex);
    if (slot) {
      slot.status = 'completed';
      slot.score = session.score;
      slot.maxScore = session.maxScore;
    }
  }

  // Update Daily Challenge completion record
  if (session.mode === 'daily_15') {
    const daily = Object.values(db.pyqDailyChallenges ?? {}).find((d) => d.testId === session.id);
    if (daily) {
      daily.completedAt = nowIso;
      daily.score = session.score;
      daily.maxScore = session.maxScore;
      daily.accuracyPct = session.accuracyPct;
    }
  }

  // Log ONE valid-ISO studySession (skipped if Focus Drawer stopwatch already tracked that block)
  const durationMinutes = Math.max(1, Math.round((session.elapsedSeconds || 60) / 60));
  const alreadyStopwatchTracked = Boolean(
    session.scheduledBlockId &&
      (db.studySessions ?? []).some((s) => s.blockId === session.scheduledBlockId),
  );
  if (!session.studySessionLogged && !alreadyStopwatchTracked) {
    if (!db.studySessions) db.studySessions = [];
    const endIso = nowIso;
    const startIso = new Date(Math.max(0, nowMs - durationMinutes * 60 * 1000)).toISOString();
    db.studySessions.push({
      id: `ss-pyq-${session.id}`,
      source: 'stopwatch',
      ...(session.scheduledBlockId ? { blockId: session.scheduledBlockId } : {}),
      kind: 'test',
      title: session.title,
      startTime: startIso,
      endTime: endIso,
      durationMinutes,
      date: today,
    });
    session.studySessionLogged = true;
  }

  return session;
}

function regradeSessionSummary(
  session: PyqTestSession,
  qMap: Map<string, PyqQuestion>,
  db: AppDatabase,
  nowIso: string,
  perTestOverride?: { questionId: string; answerKey: string; questionType?: PyqQuestionType; marks?: 1 | 2 },
): void {
  let score = 0;
  let maxScore = 0;
  let correctCount = 0;
  let wrongCount = 0;
  let skippedCount = 0;
  let pendingSelfCheckCount = 0;
  for (const it of session.items) {
    const q = qMap.get(it.questionId);
    const baseEff = q
      ? getEffectiveQuestionKey(q, db)
      : { answerKey: it.answerKeySnapshot, questionType: it.questionType, marks: it.marks };
    const eff =
      perTestOverride && it.questionId === perTestOverride.questionId
        ? {
            answerKey: perTestOverride.answerKey,
            questionType: perTestOverride.questionType ?? baseEff.questionType,
            marks: perTestOverride.marks ?? baseEff.marks,
          }
        : baseEff;
    const grade = gradeQuestionResponse(it.response, eff.answerKey, eff.questionType, eff.marks);
    it.marks = eff.marks;
    it.questionType = eff.questionType;
    it.answerKeySnapshot = eff.answerKey;
    it.correct = grade.correct;
    it.skipped = grade.skipped;
    it.selfChecked = grade.selfChecked;
    maxScore += eff.marks;
    score += grade.scoreDelta;
    if (grade.skipped) skippedCount += 1;
    else if (grade.selfChecked) pendingSelfCheckCount += 1;
    else if (grade.correct) correctCount += 1;
    else wrongCount += 1;
  }
  const gradedTotal = correctCount + wrongCount;
  session.score = Math.round(score * 100) / 100;
  session.maxScore = maxScore;
  session.correctCount = correctCount;
  session.wrongCount = wrongCount;
  session.skippedCount = skippedCount;
  session.pendingSelfCheckCount = pendingSelfCheckCount;
  session.accuracyPct = gradedTotal > 0 ? Math.round((correctCount / gradedTotal) * 100) : undefined;
  session.updatedAt = nowIso;

  if (session.seriesId && session.seriesPaperIndex !== undefined) {
    const slot = db.pyqSeriesCollections
      ?.find((s) => s.id === session.seriesId)
      ?.papers.find((p) => p.index === session.seriesPaperIndex);
    if (slot) {
      slot.score = session.score;
      slot.maxScore = session.maxScore;
    }
  }

  if (session.mode === 'daily_15') {
    const daily = Object.values(db.pyqDailyChallenges ?? {}).find((d) => d.testId === session.id);
    if (daily) {
      daily.score = session.score;
      daily.maxScore = session.maxScore;
      daily.accuracyPct = session.accuracyPct;
    }
  }
}

function regradeQuestionAttemptsAndTests(
  db: AppDatabase,
  index: PyqIndex | null,
  questionId: string,
  nowIso: string,
): { regradedTests: number; regradedAttempts: number } {
  const qMap = new Map((index?.questions ?? []).map((q) => [q.id, q]));
  const q = qMap.get(questionId);

  let regradedAttempts = 0;
  const touchedSubjects = new Set<string>();
  const rec = db.pyqAttempts?.[questionId];
  if (rec) {
    const eff = q
      ? getEffectiveQuestionKey(q, db)
      : { answerKey: undefined, hasKey: false, questionType: 'UNKNOWN' as PyqQuestionType, marks: 1 as const, overridden: false };
    for (const att of rec.attempts) {
      if (att.skipped) continue;
      const grade = gradeQuestionResponse(att.response, eff.answerKey, eff.questionType, eff.marks);
      att.correct = grade.correct;
      att.selfChecked = grade.selfChecked;
      regradedAttempts += 1;
    }
    if (rec.solved && rec.attempts.length > 0) {
      const lastNonSkipped = [...rec.attempts].reverse().find((a) => !a.skipped);
      if (lastNonSkipped) rec.latestCorrect = lastNonSkipped.correct;
    }
    if (rec.subjectId) touchedSubjects.add(rec.subjectId);
  }

  let regradedTests = 0;
  for (const session of db.pyqTests ?? []) {
    if (session.status !== 'completed') continue;
    const hasItem = session.items.some((it) => it.questionId === questionId);
    if (!hasItem) continue;
    regradeSessionSummary(session, qMap, db, nowIso);
    regradedTests += 1;
  }

  syncSubjectPyqRollups(db, index, touchedSubjects);
  return { regradedTests, regradedAttempts };
}

/**
 * Deletes a permanent verified answer key override and regrades affected attempts,
 * completed tests, and subject accuracy rollups back to the index's original key.
 */
export function deleteAnswerOverrideAndRegrade(
  db: AppDatabase,
  index: PyqIndex | null,
  questionId: string,
): { deleted: boolean; regradedTests: number; regradedAttempts: number } {
  if (!db.pyqAnswerOverrides || !(questionId in db.pyqAnswerOverrides)) {
    return { deleted: false, regradedTests: 0, regradedAttempts: 0 };
  }
  delete db.pyqAnswerOverrides[questionId];
  const { regradedTests, regradedAttempts } = regradeQuestionAttemptsAndTests(
    db,
    index,
    questionId,
    new Date().toISOString(),
  );
  return { deleted: true, regradedTests, regradedAttempts };
}

/**
 * Saves a verified answer key permanently in `db.pyqAnswerOverrides[questionId]` (when
 * `savePermanent !== false`) and auto-regrades matching completed tests + question attempts.
 * When `savePermanent === false` and `testId` is provided, regrades ONLY that test session.
 */
export function saveAnswerOverrideAndRegrade(
  db: AppDatabase,
  index: PyqIndex,
  questionId: string,
  override: {
    answerKey: string;
    questionType?: PyqQuestionType;
    marks?: 1 | 2;
    note?: string;
    savePermanent?: boolean;
    testId?: string;
  },
): { regradedTests: number; regradedAttempts: number; savedPermanently: boolean } {
  const cleaned = override.answerKey.trim();
  if (!cleaned) throw new Error('Answer key is required.');
  const nowIso = new Date().toISOString();
  const savePermanent = override.savePermanent !== false;
  const qMap = new Map(index.questions.map((q) => [q.id, q]));

  if (!savePermanent) {
    let regradedTests = 0;
    for (const session of db.pyqTests ?? []) {
      if (session.status !== 'completed') continue;
      if (override.testId && session.id !== override.testId) continue;
      if (!session.items.some((it) => it.questionId === questionId)) continue;
      regradeSessionSummary(session, qMap, db, nowIso, {
        questionId,
        answerKey: cleaned,
        questionType: override.questionType,
        marks: override.marks,
      });
      regradedTests += 1;
    }
    return { regradedTests, regradedAttempts: 0, savedPermanently: false };
  }

  if (!db.pyqAnswerOverrides) db.pyqAnswerOverrides = {};
  db.pyqAnswerOverrides[questionId] = {
    answerKey: cleaned,
    ...(override.questionType ? { questionType: override.questionType } : {}),
    ...(override.marks ? { marks: override.marks } : {}),
    ...(override.note ? { note: override.note } : {}),
    updatedAt: nowIso,
  };

  const { regradedTests, regradedAttempts } = regradeQuestionAttemptsAndTests(
    db,
    index,
    questionId,
    nowIso,
  );
  return { regradedTests, regradedAttempts, savedPermanently: true };
}

export function createRetakeWrongTest(
  db: AppDatabase,
  index: PyqIndex,
  sourceTestId: string,
): PyqTestSession {
  const source = db.pyqTests?.find((t) => t.id === sourceTestId);
  if (!source) throw new Error('Source test not found.');
  const targetIds = source.items
    .filter((it) => it.skipped || it.correct === false)
    .map((it) => it.questionId);
  if (targetIds.length === 0) {
    throw new Error('No wrong or skipped questions to retake.');
  }
  const qMap = new Map(index.questions.map((q) => [q.id, q]));
  const qs = targetIds.map((id) => qMap.get(id)).filter((q): q is PyqQuestion => Boolean(q));
  const { items, totalMarks } = buildTestItems(qs, db);
  const nowIso = new Date().toISOString();

  const session: PyqTestSession = {
    id: `test-${randomUUID().slice(0, 8)}`,
    title: `Retake Wrong/Skipped · ${source.title}`,
    mode: 'custom_mock',
    status: 'in_progress',
    durationMinutes: Math.max(10, Math.round(totalMarks * 1.8)),
    elapsedSeconds: 0,
    totalMarks,
    startedAt: nowIso,
    updatedAt: nowIso,
    items,
  };
  if (!db.pyqTests) db.pyqTests = [];
  db.pyqTests.unshift(session);
  return session;
}
