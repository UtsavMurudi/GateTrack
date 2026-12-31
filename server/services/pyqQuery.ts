import type {
  AppDatabase,
  PyqDifficulty,
  PyqIndex,
  PyqQuestion,
  PyqQuestionType,
  PyqTestSession,
} from '../types.js';
import { getBranchTopicSynonyms } from './branchSyllabus.js';
import {
  getEffectiveQuestionDifficulty,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from './pyqMapper.js';
import { getQuestionListIdsMap } from './pyqLists.js';
import {
  countAnsweredItems,
  EXAM_FILTER_OTHER_GA,
  isValidDifficulty,
  isValidQuestionType,
} from './pyqShared.js';

export interface PyqTagSummaryResponse {
  tags: Array<{ tag: string; count: number }>;
  difficulties: Record<PyqDifficulty, number>;
  descriptiveCount: number;
  years: number[];
}

export function buildPyqTagSummary(index: PyqIndex | null, db: AppDatabase): PyqTagSummaryResponse {
  const difficulties: Record<PyqDifficulty, number> = {
    easy: 0,
    normal: 0,
    difficult: 0,
    untagged: 0,
  };
  if (!index) {
    return { tags: [], difficulties, descriptiveCount: 0, years: [] };
  }
  const counts = new Map<string, number>();
  const yearSet = new Set<number>();
  let descriptiveCount = 0;
  for (const q of index.questions) {
    if (q.isDescriptive) descriptiveCount += 1;
    if (q.examYear) yearSet.add(q.examYear);
    const { difficulty } = getEffectiveQuestionDifficulty(q, db);
    difficulties[difficulty] += 1;
    for (const t of q.tags ?? []) {
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  const tags = [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  const years = [...yearSet].sort((a, b) => b - a);
  return { tags, difficulties, descriptiveCount, years };
}

export function parseYearsParam(raw: string | null | undefined): number[] | undefined {
  if (!raw) return undefined;
  const nums = raw
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1980 && n <= 2100);
  return nums.length > 0 ? [...new Set(nums)] : undefined;
}

export interface PyqQuestionQueryParams {
  subjectId?: string;
  chapterId?: string;
  topicSlug?: string;
  tag?: string;
  difficulty?: string;
  type?: string;
  exam?: string;
  year?: number;
  years?: number[];
  status?: string;
  onlyKeyed?: boolean;
  bookmarked?: boolean;
  listId?: string;
  includeDescriptive?: boolean;
  includeQuarantined?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
}

export function queryPyqQuestions(
  index: PyqIndex | null,
  db: AppDatabase,
  params: PyqQuestionQueryParams,
) {
  const page = Math.max(1, Number(params.page) || 1);
  const pageSize = Math.max(1, Math.min(50, Number(params.pageSize) || 20));
  if (!index) {
    return { total: 0, page, pageSize, items: [] };
  }

  const tag = params.tag?.trim().toLowerCase() || undefined;
  const difficulty: PyqDifficulty | undefined = isValidDifficulty(params.difficulty?.trim().toLowerCase())
    ? (params.difficulty!.trim().toLowerCase() as PyqDifficulty)
    : undefined;
  const qType: PyqQuestionType | undefined = isValidQuestionType(params.type)
    ? params.type
    : undefined;
  const yearSet = new Set<number>();
  if (params.year && Number.isFinite(params.year)) yearSet.add(params.year);
  for (const yr of params.years ?? []) {
    if (Number.isFinite(yr)) yearSet.add(yr);
  }
  const hasYearFilter = yearSet.size > 0;
  const search = (params.search || '').trim().toLowerCase();
  const includeQuarantined =
    Boolean(params.includeQuarantined) || Boolean(db.settings.pyqSettings?.showQuarantinedGa);

  const bookmarkSet = new Set(db.pyqBookmarks ?? []);
  const questionListMap = getQuestionListIdsMap(db);
  let activeListOrder: Map<string, number> | null = null;
  if (params.listId) {
    const matchedList = (db.pyqLists ?? []).find((l) => l.id === params.listId);
    if (!matchedList) {
      return { total: 0, page, pageSize, items: [] };
    }
    activeListOrder = new Map(matchedList.questionIds.map((id, i) => [id, i]));
  }
  const attempts = db.pyqAttempts ?? {};
  const synonyms = getBranchTopicSynonyms(
    db.settings.examBranch ?? 'CSE',
    db.settings.secondaryBranch,
  );

  const filtered = index.questions.filter((q) => {
    const target = resolveQuestionTarget(q, db, synonyms);
    if ((q.isQuarantinedGa || target.quarantined) && !includeQuarantined) return false;
    if (q.isDescriptive && !params.includeDescriptive) return false;
    if (params.subjectId && target.subjectId !== params.subjectId) return false;
    if (params.chapterId && target.chapterId !== params.chapterId) return false;
    if (params.topicSlug && q.topicSlug !== params.topicSlug) return false;
    if (tag && !(q.tags ?? []).some((t) => t.toLowerCase() === tag)) return false;
    if (difficulty && getEffectiveQuestionDifficulty(q, db).difficulty !== difficulty) return false;
    if (params.exam) {
      if (params.exam === EXAM_FILTER_OTHER_GA) {
        const isOtherGa = q.subjectHint === 'General Aptitude' && !/^GATE\s+(CSE|IT|DA|GA)$/i.test(q.exam);
        if (!isOtherGa) return false;
      } else if (q.exam.toUpperCase() !== params.exam.toUpperCase()) {
        return false;
      }
    }
    if (hasYearFilter && (!q.examYear || !yearSet.has(q.examYear))) return false;
    if (params.bookmarked && !bookmarkSet.has(q.id)) return false;
    if (activeListOrder && !activeListOrder.has(q.id)) return false;
    const eff = getEffectiveQuestionKey(q, db);
    if (params.onlyKeyed && !eff.hasKey) return false;
    if (qType && eff.questionType !== qType) return false;
    const rec = attempts[q.id];
    if (params.status === 'solved' && !rec?.solved) return false;
    if (params.status === 'unsolved' && rec?.solved) return false;
    if (params.status === 'wrong' && rec?.latestCorrect !== false) return false;
    if (params.status === 'self_check' && !(rec?.solved && rec.latestCorrect === null)) return false;
    if (search) {
      const hay = `${q.id} ${q.subjectHint} ${q.topicHint} ${q.exam} ${q.examYear ?? ''} ${(q.tags ?? []).join(' ')} ${q.previewText ?? ''}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  if (activeListOrder) {
    filtered.sort(
      (a, b) => (activeListOrder.get(a.id) ?? Infinity) - (activeListOrder.get(b.id) ?? Infinity),
    );
  }

  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize).map((q) => {
    const eff = getEffectiveQuestionKey(q, db);
    const diff = getEffectiveQuestionDifficulty(q, db);
    const target = resolveQuestionTarget(q, db, synonyms);
    return {
      ...q,
      answerKey: eff.answerKey,
      hasKey: eff.hasKey,
      questionType: eff.questionType,
      marks: eff.marks,
      overridden: eff.overridden,
      difficulty: diff.difficulty,
      difficultyOverridden: diff.overridden,
      subjectId: target.subjectId,
      chapterId: target.chapterId,
      bookmarked: bookmarkSet.has(q.id),
      listIds: questionListMap.get(q.id) ?? [],
      record: attempts[q.id] ?? null,
    };
  });

  return { total: filtered.length, page, pageSize, items };
}

export function buildTestSummaries(tests: PyqTestSession[] | undefined) {
  return (tests ?? []).map(({ items, ...summary }) => ({
    ...summary,
    questionCount: items.length,
    answeredCount: countAnsweredItems(items),
  }));
}

export function listAnswerOverrides(index: PyqIndex | null, db: AppDatabase) {
  const qMap = new Map((index?.questions ?? []).map((q) => [q.id, q]));
  return Object.entries(db.pyqAnswerOverrides ?? {})
    .map(([questionId, ov]) => {
      const q = qMap.get(questionId);
      return {
        questionId,
        answerKey: ov.answerKey,
        questionType: ov.questionType ?? q?.questionType ?? 'UNKNOWN',
        marks: ov.marks ?? q?.marks ?? 1,
        updatedAt: ov.updatedAt,
        note: ov.note,
        exam: q?.exam,
        examYear: q?.examYear,
        subjectHint: q?.subjectHint,
        topicHint: q?.topicHint,
        originalKey: q?.answerKey,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function listEnrichedTopics(index: PyqIndex | null, db: AppDatabase) {
  if (!index) return [];
  const mappings = db.pyqTopicMappings ?? {};
  const synonyms = getBranchTopicSynonyms(
    db.settings.examBranch ?? 'CSE',
    db.settings.secondaryBranch,
  );
  // Sample one question per topic slug to resolve the auto-mapped fallback subject/chapter
  const sampleBySlug = new Map<string, PyqQuestion>();
  for (const q of index.questions) {
    if (!sampleBySlug.has(q.topicSlug)) sampleBySlug.set(q.topicSlug, q);
  }
  return index.topics.map((t) => {
    const sample = sampleBySlug.get(t.slug);
    const resolved = sample ? resolveQuestionTarget(sample, db, synonyms) : undefined;
    return {
      ...t,
      mapping: mappings[t.slug] ?? null,
      resolvedSubjectId: resolved?.subjectId,
      resolvedChapterId: resolved?.chapterId,
      isAutoUnassigned: Boolean(resolved?.isUnassigned),
    };
  });
}
