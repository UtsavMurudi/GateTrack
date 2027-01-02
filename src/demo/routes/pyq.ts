import type { GateBranchCode, PyqDifficulty, PyqStatusResponse } from '@shared/types';
import {
  applyBranchSyllabus,
  isValidBranchCode,
  listBranchSummaries,
} from '@shared/services/branchSyllabus';
import {
  buildPyqOverview,
  computeCurriculumPyqStats,
  getEffectiveQuestionDifficulty,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from '@shared/services/pyqMapper';
import {
  buildPyqTagSummary,
  buildTestSummaries,
  listAnswerOverrides,
  listEnrichedTopics,
  parseYearsParam,
  queryPyqQuestions,
} from '@shared/services/pyqQuery';
import {
  addQuestionsToListBulk,
  createPyqList,
  deletePyqList,
  getQuestionListIdsMap,
  listPyqLists,
  PyqListError,
  renamePyqList,
  setQuestionInList,
} from '@shared/services/pyqLists';
import { isValidDifficulty, isValidQuestionType } from '@shared/services/pyqShared';
import {
  needsDiscreteMathSplit,
  splitDiscreteMathFromEm,
} from '@shared/services/pyqMigrations';
import {
  autosaveTestSession,
  createCustomMockTest,
  createRegularMockTest,
  createRetakeWrongTest,
  createSeriesCollection,
  deleteAnswerOverrideAndRegrade,
  hydrateTestSession,
  recordSingleQuestionAttempt,
  regenerateSeriesCollection,
  saveAnswerOverrideAndRegrade,
  startSeriesPaper,
  submitTestSession,
  TestConflictError,
} from '@shared/services/pyqTestEngine';
import {
  getOrGenerateDailyChallenge,
  startDailyChallengeTest,
} from '@shared/services/pyqDailyChallenge';
import { recalculateFutureOnly } from '@shared/services/scheduler';
import { getDemoDatabase, getDemoTodayLocal, saveDemoDatabase } from '../demoStore';
import { getDemoPyqIndex } from '../samplePyqBank';
import {
  DEMO_NOTICE_LOCAL_ONLY,
  DemoHttpError,
  type DemoRouteContext,
  matchPath,
  NOT_HANDLED,
} from './shared';

export function handlePyqRoute(ctx: DemoRouteContext): unknown {
  const { method, pathname, query, b } = ctx;
  if (!pathname.startsWith('/pyq')) return NOT_HANDLED;

  const db = getDemoDatabase();
  const today = getDemoTodayLocal(db.settings.timezoneOffset);
  const index = getDemoPyqIndex();

  if (method === 'GET' && pathname === '/pyq/status') {
    const tests = db.pyqTests ?? [];
    const payload: PyqStatusResponse = {
      overview: buildPyqOverview(index, db, today),
      pdfs: index.pdfs,
      warnings: index.warnings,
      localDirConfigured: false,
      localDirExists: false,
      fetchedDirPath: 'Browser Demo Sandbox',
      fetchProgress: {
        state: 'idle',
        bytesDone: 0,
        bytesTotal: 0,
        updatedAt: new Date().toISOString(),
      },
      answerOverrideCount: Object.keys(db.pyqAnswerOverrides ?? {}).length,
      bookmarkCount: (db.pyqBookmarks ?? []).length,
      customListCount: (db.pyqLists ?? []).length,
      activeTests: tests.filter((t) => t.status === 'in_progress').length,
      completedTests: tests.filter((t) => t.status === 'completed').length,
      seriesCount: (db.pyqSeriesCollections ?? []).length,
      dmSplitNeeded: needsDiscreteMathSplit(db),
    };
    return payload;
  }

  if (method === 'GET' && pathname === '/pyq/branches') {
    return {
      activeBranch: db.settings.examBranch ?? 'CSE',
      secondaryBranch: db.settings.secondaryBranch,
      branches: listBranchSummaries(),
    };
  }

  if (method === 'POST' && pathname === '/pyq/apply-branch') {
    const primary = b.primaryBranch;
    if (!isValidBranchCode(primary)) throw new DemoHttpError('Invalid primaryBranch code.', 400);
    const secondary = isValidBranchCode(b.secondaryBranch) ? (b.secondaryBranch as GateBranchCode) : undefined;
    const mode = b.mode === 'replace' ? 'replace' : 'merge';
    const result = applyBranchSyllabus(db, { primaryBranch: primary, secondaryBranch: secondary, mode });
    if (result.replacedSubjects > 0) {
      recalculateFutureOnly(db, today, 13);
    }
    saveDemoDatabase(db);
    return result;
  }

  if (method === 'GET' && pathname === '/pyq/releases') {
    return {
      releases: [],
      cachedAt: new Date().toISOString(),
      source: 'cache',
      notice: DEMO_NOTICE_LOCAL_ONLY,
    };
  }

  if (method === 'POST' && pathname === '/pyq/fetch') {
    throw new DemoHttpError(DEMO_NOTICE_LOCAL_ONLY, 400);
  }

  if (method === 'DELETE' && pathname === '/pyq/pdfs') {
    return { ok: true, removedCount: 0, freedBytes: 0, notice: DEMO_NOTICE_LOCAL_ONLY };
  }

  if (method === 'GET' && matchPath('/pyq/pdfs/:pdfId', pathname)) {
    throw new DemoHttpError(DEMO_NOTICE_LOCAL_ONLY, 404);
  }

  if (method === 'POST' && pathname === '/pyq/index') {
    return {
      ok: true,
      questionCount: index.questions.length,
      pdfCount: index.pdfs.length,
      paperCount: index.papers.length,
      warningCount: 0,
      indexedAt: index.indexedAt,
    };
  }

  if (method === 'GET' && pathname === '/pyq/topics') {
    return { topics: listEnrichedTopics(index, db) };
  }

  const topicMatch = method === 'PUT' ? matchPath('/pyq/topics/:topicSlug', pathname) : null;
  if (topicMatch) {
    const subjectId = typeof b.subjectId === 'string' ? b.subjectId.trim() : '';
    if (!subjectId) throw new DemoHttpError('subjectId is required.', 400);
    const chapterId = typeof b.chapterId === 'string' && b.chapterId.trim() ? b.chapterId.trim() : undefined;
    const subject = db.subjects.find((s) => s.id === subjectId);
    if (!subject) throw new DemoHttpError('Target subject not found.', 404);
    if (chapterId && !subject.chapters.some((c) => c.id === chapterId)) {
      throw new DemoHttpError('Target chapter not found in subject.', 404);
    }
    if (!db.pyqTopicMappings) db.pyqTopicMappings = {};
    db.pyqTopicMappings[topicMatch.topicSlug] = {
      subjectId,
      ...(chapterId ? { chapterId } : {}),
      quarantined: Boolean(b.quarantined),
      updatedAt: new Date().toISOString(),
    };
    saveDemoDatabase(db);
    return { ok: true, topicSlug: topicMatch.topicSlug };
  }

  if (method === 'GET' && pathname === '/pyq/tags') {
    return buildPyqTagSummary(index, db);
  }

  if (method === 'GET' && pathname === '/pyq/questions') {
    return queryPyqQuestions(index, db, {
      subjectId: query.get('subjectId') || undefined,
      chapterId: query.get('chapterId') || undefined,
      topicSlug: query.get('topicSlug') || undefined,
      tag: query.get('tag') || undefined,
      difficulty: query.get('difficulty') || undefined,
      type: query.get('type') || undefined,
      exam: query.get('exam') || undefined,
      year: query.get('year') ? Number(query.get('year')) : undefined,
      years: parseYearsParam(query.get('years')),
      status: query.get('status') || undefined,
      onlyKeyed: query.get('onlyKeyed') === '1' || query.get('onlyKeyed') === 'true',
      bookmarked: query.get('bookmarked') === '1' || query.get('bookmarked') === 'true',
      listId: query.get('listId') || undefined,
      includeDescriptive: query.get('includeDescriptive') === '1' || query.get('includeDescriptive') === 'true',
      includeQuarantined: query.get('includeQuarantined') === '1' || query.get('includeQuarantined') === 'true',
      search: query.get('search') || undefined,
      page: query.get('page') ? Number(query.get('page')) : undefined,
      pageSize: query.get('pageSize') ? Number(query.get('pageSize')) : undefined,
    });
  }

  const qDetailMatch = method === 'GET' ? matchPath('/pyq/questions/:id', pathname) : null;
  if (qDetailMatch) {
    const q = index.questions.find((x) => x.id === qDetailMatch.id);
    if (!q) throw new DemoHttpError('Question not found.', 404);
    const eff = getEffectiveQuestionKey(q, db);
    const diff = getEffectiveQuestionDifficulty(q, db);
    const target = resolveQuestionTarget(q, db);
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
      bookmarked: (db.pyqBookmarks ?? []).includes(q.id),
      listIds: getQuestionListIdsMap(db).get(q.id) ?? [],
      record: db.pyqAttempts?.[q.id] ?? null,
    };
  }

  const qAttMatch = method === 'POST' ? matchPath('/pyq/questions/:id/attempt', pathname) : null;
  if (qAttMatch) {
    const res = recordSingleQuestionAttempt(db, index, qAttMatch.id, {
      response: (b.response as string | string[]) ?? '',
      timeSeconds: typeof b.timeSeconds === 'number' ? b.timeSeconds : undefined,
      mode: b.mode as 'bank' | undefined,
    });
    saveDemoDatabase(db);
    return res;
  }

  const qBmMatch = method === 'POST' ? matchPath('/pyq/questions/:id/bookmark', pathname) : null;
  if (qBmMatch) {
    const set = new Set(db.pyqBookmarks ?? []);
    if (set.has(qBmMatch.id)) set.delete(qBmMatch.id);
    else set.add(qBmMatch.id);
    db.pyqBookmarks = [...set];
    saveDemoDatabase(db);
    return { questionId: qBmMatch.id, bookmarked: set.has(qBmMatch.id) };
  }

  if (method === 'GET' && pathname === '/pyq/lists') {
    return { lists: listPyqLists(db) };
  }

  if (method === 'POST' && pathname === '/pyq/lists') {
    try {
      const list = createPyqList(db, b.name);
      saveDemoDatabase(db);
      return { list, lists: listPyqLists(db) };
    } catch (err) {
      throw new DemoHttpError(
        err instanceof Error ? err.message : 'Failed creating list.',
        err instanceof PyqListError ? err.status : 400,
      );
    }
  }

  const listRenameMatch = method === 'PATCH' ? matchPath('/pyq/lists/:id', pathname) : null;
  if (listRenameMatch) {
    try {
      const list = renamePyqList(db, listRenameMatch.id, b.name);
      if (!list) throw new DemoHttpError('List not found.', 404);
      saveDemoDatabase(db);
      return { list, lists: listPyqLists(db) };
    } catch (err) {
      if (err instanceof DemoHttpError) throw err;
      throw new DemoHttpError(
        err instanceof Error ? err.message : 'Failed renaming list.',
        err instanceof PyqListError ? err.status : 400,
      );
    }
  }

  const listDelMatch = method === 'DELETE' ? matchPath('/pyq/lists/:id', pathname) : null;
  if (listDelMatch) {
    const deleted = deletePyqList(db, listDelMatch.id);
    if (!deleted) throw new DemoHttpError('List not found.', 404);
    saveDemoDatabase(db);
    return { ok: true, lists: listPyqLists(db) };
  }

  const listBulkMatch = method === 'POST' ? matchPath('/pyq/lists/:id/questions/bulk', pathname) : null;
  if (listBulkMatch) {
    try {
      const out = addQuestionsToListBulk(db, listBulkMatch.id, b.questionIds);
      if (!out) throw new DemoHttpError('List not found.', 404);
      saveDemoDatabase(db);
      return {
        listId: out.list.id,
        addedCount: out.addedCount,
        questionCount: out.list.questionIds.length,
        lists: listPyqLists(db),
      };
    } catch (err) {
      if (err instanceof DemoHttpError) throw err;
      throw new DemoHttpError(
        err instanceof Error ? err.message : 'Failed updating list.',
        err instanceof PyqListError ? err.status : 400,
      );
    }
  }

  const listQMatch = method === 'POST' ? matchPath('/pyq/lists/:id/questions/:questionId', pathname) : null;
  if (listQMatch) {
    try {
      const member = typeof b.member === 'boolean' ? b.member : undefined;
      const out = setQuestionInList(db, listQMatch.id, listQMatch.questionId, member);
      if (!out) throw new DemoHttpError('List not found.', 404);
      saveDemoDatabase(db);
      return {
        listId: out.list.id,
        questionId: listQMatch.questionId,
        inList: out.inList,
        questionCount: out.list.questionIds.length,
        lists: listPyqLists(db),
      };
    } catch (err) {
      if (err instanceof DemoHttpError) throw err;
      throw new DemoHttpError(
        err instanceof Error ? err.message : 'Failed updating list.',
        err instanceof PyqListError ? err.status : 400,
      );
    }
  }

  if (method === 'GET' && pathname === '/pyq/answer-overrides') {
    return { overrides: listAnswerOverrides(index, db) };
  }

  const delOvMatch = method === 'DELETE' ? matchPath('/pyq/answer-overrides/:id', pathname) : null;
  if (delOvMatch) {
    const result = deleteAnswerOverrideAndRegrade(db, index, delOvMatch.id);
    if (!result.deleted) {
      throw new DemoHttpError('Verified key override not found.', 404);
    }
    saveDemoDatabase(db);
    return { ok: true, questionId: delOvMatch.id, regradedTests: result.regradedTests, regradedAttempts: result.regradedAttempts };
  }

  const qOvMatch = method === 'PUT' ? matchPath('/pyq/questions/:id/answer-override', pathname) : null;
  if (qOvMatch) {
    if (typeof b.answerKey !== 'string' || !b.answerKey.trim()) {
      throw new DemoHttpError('answerKey is required.', 400);
    }
    const res = saveAnswerOverrideAndRegrade(db, index, qOvMatch.id, {
      answerKey: b.answerKey,
      questionType: isValidQuestionType(b.questionType) ? b.questionType : undefined,
      marks: b.marks === 2 ? 2 : b.marks === 1 ? 1 : undefined,
      note: typeof b.note === 'string' ? b.note : undefined,
      savePermanent: b.savePermanent === undefined ? true : Boolean(b.savePermanent),
      testId: typeof b.testId === 'string' && b.testId.trim() ? b.testId.trim() : undefined,
    });
    saveDemoDatabase(db);
    return { ok: true, questionId: qOvMatch.id, ...res };
  }

  const qDiffMatch = method === 'PUT' ? matchPath('/pyq/questions/:id/difficulty-override', pathname) : null;
  if (qDiffMatch) {
    const diff = b.difficulty;
    if (diff !== null && diff !== '' && !isValidDifficulty(diff)) {
      throw new DemoHttpError('Invalid difficulty value.', 400);
    }
    if (!db.pyqDifficultyOverrides) db.pyqDifficultyOverrides = {};
    if (diff === null || diff === '') delete db.pyqDifficultyOverrides[qDiffMatch.id];
    else db.pyqDifficultyOverrides[qDiffMatch.id] = diff as PyqDifficulty;
    saveDemoDatabase(db);
    return { ok: true, questionId: qDiffMatch.id, difficulty: diff || null };
  }

  if (method === 'GET' && pathname === '/pyq/curriculum-stats') {
    return { stats: computeCurriculumPyqStats(index, db) };
  }

  if (method === 'GET' && pathname === '/pyq/papers') {
    const includePartial = query.get('includePartial') === '1' || query.get('includePartial') === 'true';
    const papers = includePartial ? index.papers : index.papers.filter((p) => !p.isPartial);
    return { papers, totalCount: index.papers.length };
  }

  if (method === 'GET' && pathname === '/pyq/series') {
    return { series: db.pyqSeriesCollections ?? [] };
  }

  if (method === 'POST' && pathname === '/pyq/series') {
    const created = createSeriesCollection(db, index, b as unknown as Parameters<typeof createSeriesCollection>[2]);
    saveDemoDatabase(db);
    return created;
  }

  const startSeriesMatch = method === 'POST' ? matchPath('/pyq/series/:id/papers/:index/start', pathname) : null;
  if (startSeriesMatch) {
    const session = startSeriesPaper(db, index, startSeriesMatch.id, Number(startSeriesMatch.index));
    saveDemoDatabase(db);
    return hydrateTestSession(session, index, db);
  }

  const regenSeriesMatch = method === 'POST' ? matchPath('/pyq/series/:id/regenerate', pathname) : null;
  if (regenSeriesMatch) {
    const updated = regenerateSeriesCollection(db, index, regenSeriesMatch.id);
    saveDemoDatabase(db);
    return updated;
  }

  const delSeriesMatch = method === 'DELETE' ? matchPath('/pyq/series/:id', pathname) : null;
  if (delSeriesMatch) {
    const before = db.pyqSeriesCollections?.length ?? 0;
    db.pyqSeriesCollections = (db.pyqSeriesCollections ?? []).filter((s) => s.id !== delSeriesMatch.id);
    if ((db.pyqSeriesCollections?.length ?? 0) === before) {
      throw new DemoHttpError('Series not found.', 404);
    }
    saveDemoDatabase(db);
    return { ok: true };
  }

  if (method === 'GET' && pathname === '/pyq/tests') {
    return { tests: buildTestSummaries(db.pyqTests) };
  }

  if (method === 'POST' && pathname === '/pyq/tests') {
    const session =
      b.mode === 'regular_mock' && typeof b.paperId === 'string'
        ? createRegularMockTest(db, index, b.paperId, {
            strictMode: Boolean(b.strictMode),
            scheduledBlockId: typeof b.scheduledBlockId === 'string' ? b.scheduledBlockId : undefined,
          })
        : createCustomMockTest(db, index, b as unknown as Parameters<typeof createCustomMockTest>[2]);
    saveDemoDatabase(db);
    return hydrateTestSession(session, index, db);
  }

  const submitMatch = method === 'POST' ? matchPath('/pyq/tests/:id/submit', pathname) : null;
  if (submitMatch) {
    const submitted = submitTestSession(db, index, submitMatch.id, {
      elapsedSeconds: typeof b.elapsedSeconds === 'number' ? b.elapsedSeconds : undefined,
    });
    saveDemoDatabase(db);
    return hydrateTestSession(submitted, index, db);
  }

  const retakeMatch = method === 'POST' ? matchPath('/pyq/tests/:id/retake-wrong', pathname) : null;
  if (retakeMatch) {
    const session = createRetakeWrongTest(db, index, retakeMatch.id);
    saveDemoDatabase(db);
    return hydrateTestSession(session, index, db);
  }

  const testGetMatch = method === 'GET' ? matchPath('/pyq/tests/:id', pathname) : null;
  if (testGetMatch) {
    const s = db.pyqTests?.find((t) => t.id === testGetMatch.id);
    if (!s) throw new DemoHttpError('Test session not found.', 404);
    return hydrateTestSession(s, index, db);
  }

  const testPatchMatch = method === 'PATCH' ? matchPath('/pyq/tests/:id', pathname) : null;
  if (testPatchMatch) {
    try {
      const updated = autosaveTestSession(db, testPatchMatch.id, b as unknown as Parameters<typeof autosaveTestSession>[2]);
      saveDemoDatabase(db);
      return { ok: true, updatedAt: updated.updatedAt, elapsedSeconds: updated.elapsedSeconds };
    } catch (err) {
      if (err instanceof TestConflictError) throw new DemoHttpError(err.message, 409);
      throw new DemoHttpError(err instanceof Error ? err.message : 'Autosave failed.', 404);
    }
  }

  const testDelMatch = method === 'DELETE' ? matchPath('/pyq/tests/:id', pathname) : null;
  if (testDelMatch) {
    const target = db.pyqTests?.find((t) => t.id === testDelMatch.id);
    if (!target) throw new DemoHttpError('Test session not found.', 404);
    if (target.status === 'completed') throw new DemoHttpError('Completed tests are retained.', 409);
    db.pyqTests = (db.pyqTests ?? []).filter((t) => t.id !== testDelMatch.id);
    saveDemoDatabase(db);
    return { ok: true };
  }

  if (method === 'GET' && pathname === '/pyq/daily') {
    const daily = getOrGenerateDailyChallenge(db, index, today);
    saveDemoDatabase(db);
    return { daily, overview: buildPyqOverview(index, db, today) };
  }

  if (method === 'POST' && pathname === '/pyq/daily/start') {
    const session = startDailyChallengeTest(db, index, today);
    saveDemoDatabase(db);
    return hydrateTestSession(session, index, db);
  }

  if (method === 'POST' && pathname === '/pyq/daily/regenerate') {
    const daily = getOrGenerateDailyChallenge(db, index, today, { forceRegenerate: true });
    saveDemoDatabase(db);
    return { daily };
  }

  const syncTargetMatch = method === 'POST' ? matchPath('/pyq/subjects/:id/sync-target', pathname) : null;
  if (syncTargetMatch) {
    const stats = computeCurriculumPyqStats(index, db);
    const st = stats[syncTargetMatch.id];
    if (!st) throw new DemoHttpError('Subject not found.', 404);
    const subj = db.subjects.find((s) => s.id === syncTargetMatch.id);
    if (subj) subj.pyqTarget = st.total;
    saveDemoDatabase(db);
    return { ok: true, subjectId: syncTargetMatch.id, pyqTarget: st.total };
  }

  if (method === 'POST' && pathname === '/pyq/migrate/split-dm') {
    const res = splitDiscreteMathFromEm(db);
    saveDemoDatabase(db);
    return res;
  }

  return NOT_HANDLED;
}
