import type { GateBranchCode, PyqDifficulty, PyqQuestionType, PyqStatusResponse } from '@shared/types';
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
  hasLegacyGateGrindPyqData,
  needsDiscreteMathSplit,
  resetLegacyGateGrindPyqCounts,
  splitDiscreteMathFromEm,
} from '@shared/services/pyqMigrations';
import {
  autosaveTestSession,
  createCustomMockTest,
  createRegularMockTest,
  createRetakeWrongTest,
  createSeriesCollection,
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
      activeTests: tests.filter((t) => t.status === 'in_progress').length,
      completedTests: tests.filter((t) => t.status === 'completed').length,
      seriesCount: (db.pyqSeriesCollections ?? []).length,
      legacyGateGrindDetected: hasLegacyGateGrindPyqData(db),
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
    const mappings = db.pyqTopicMappings ?? {};
    return {
      topics: index.topics.map((t) => ({ ...t, mapping: mappings[t.slug] ?? null })),
    };
  }

  const topicMatch = method === 'PUT' ? matchPath('/pyq/topics/:topicSlug', pathname) : null;
  if (topicMatch) {
    const subjectId = typeof b.subjectId === 'string' ? b.subjectId.trim() : '';
    if (!subjectId) throw new DemoHttpError('subjectId is required.', 400);
    if (!db.pyqTopicMappings) db.pyqTopicMappings = {};
    db.pyqTopicMappings[topicMatch.topicSlug] = {
      subjectId,
      ...(typeof b.chapterId === 'string' && b.chapterId.trim() ? { chapterId: b.chapterId.trim() } : {}),
      quarantined: Boolean(b.quarantined),
      updatedAt: new Date().toISOString(),
    };
    saveDemoDatabase(db);
    return { ok: true, topicSlug: topicMatch.topicSlug };
  }

  if (method === 'GET' && pathname === '/pyq/tags') {
    const counts = new Map<string, number>();
    const difficulties = { easy: 0, normal: 0, difficult: 0, untagged: 0 };
    let descriptiveCount = 0;
    for (const q of index.questions) {
      if (q.isDescriptive) descriptiveCount += 1;
      const { difficulty } = getEffectiveQuestionDifficulty(q, db);
      difficulties[difficulty] += 1;
      for (const t of q.tags ?? []) {
        counts.set(t, (counts.get(t) ?? 0) + 1);
      }
    }
    const tags = [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    return { tags, difficulties, descriptiveCount };
  }

  if (method === 'GET' && pathname === '/pyq/questions') {
    const subjectId = query.get('subjectId') || undefined;
    const chapterId = query.get('chapterId') || undefined;
    const topicSlug = query.get('topicSlug') || undefined;
    const tag = (query.get('tag') || '').trim().toLowerCase() || undefined;
    const difficulty = (query.get('difficulty') || '').trim().toLowerCase() || undefined;
    const qType = (query.get('type') as PyqQuestionType) || undefined;
    const exam = query.get('exam') || undefined;
    const year = query.get('year') ? Number(query.get('year')) : undefined;
    const status = query.get('status') || undefined;
    const onlyKeyed = query.get('onlyKeyed') === '1' || query.get('onlyKeyed') === 'true';
    const bookmarked = query.get('bookmarked') === '1' || query.get('bookmarked') === 'true';
    const includeDescriptive = query.get('includeDescriptive') === '1' || query.get('includeDescriptive') === 'true';
    const search = (query.get('search') || '').trim().toLowerCase();
    const page = Math.max(1, Number(query.get('page')) || 1);
    const pageSize = Math.max(1, Math.min(50, Number(query.get('pageSize')) || 20));
    const bookmarkSet = new Set(db.pyqBookmarks ?? []);
    const attempts = db.pyqAttempts ?? {};

    const filtered = index.questions.filter((q) => {
      const target = resolveQuestionTarget(q, db);
      if (q.isDescriptive && !includeDescriptive) return false;
      if (subjectId && target.subjectId !== subjectId) return false;
      if (chapterId && target.chapterId !== chapterId) return false;
      if (topicSlug && q.topicSlug !== topicSlug) return false;
      if (tag && !(q.tags ?? []).some((t) => t.toLowerCase() === tag)) return false;
      if (difficulty && getEffectiveQuestionDifficulty(q, db).difficulty !== difficulty) return false;
      if (exam) {
        if (exam === 'OTHER_GA') {
          const isOtherGa = q.subjectHint === 'General Aptitude' && !/^GATE\s+(CSE|IT|DA|GA)$/i.test(q.exam);
          if (!isOtherGa) return false;
        } else if (q.exam.toUpperCase() !== exam.toUpperCase()) {
          return false;
        }
      }
      if (year && q.examYear !== year) return false;
      if (bookmarked && !bookmarkSet.has(q.id)) return false;
      const eff = getEffectiveQuestionKey(q, db);
      if (onlyKeyed && !eff.hasKey) return false;
      if (qType && eff.questionType !== qType) return false;
      const rec = attempts[q.id];
      if (status === 'solved' && !rec?.solved) return false;
      if (status === 'unsolved' && rec?.solved) return false;
      if (status === 'wrong' && rec?.latestCorrect !== false) return false;
      if (status === 'self_check' && !(rec?.solved && rec.latestCorrect === null)) return false;
      if (search) {
        const hay = `${q.id} ${q.subjectHint} ${q.topicHint} ${q.exam} ${q.examYear ?? ''} ${(q.tags ?? []).join(' ')} ${q.previewText ?? ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
    const start = (page - 1) * pageSize;
    return {
      total: filtered.length,
      page,
      pageSize,
      items: filtered.slice(start, start + pageSize).map((q) => {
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
          bookmarked: bookmarkSet.has(q.id),
          record: attempts[q.id] ?? null,
        };
      }),
    };
  }

  const qDetailMatch = method === 'GET' ? matchPath('/pyq/questions/:id', pathname) : null;
  if (qDetailMatch) {
    const q = index.questions.find((x) => x.id === qDetailMatch.id);
    if (!q) throw new DemoHttpError('Question not found.', 404);
    const eff = getEffectiveQuestionKey(q, db);
    const target = resolveQuestionTarget(q, db);
    return {
      ...q,
      answerKey: eff.answerKey,
      hasKey: eff.hasKey,
      questionType: eff.questionType,
      marks: eff.marks,
      overridden: eff.overridden,
      subjectId: target.subjectId,
      chapterId: target.chapterId,
      bookmarked: (db.pyqBookmarks ?? []).includes(q.id),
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

  const qOvMatch = method === 'PUT' ? matchPath('/pyq/questions/:id/answer-override', pathname) : null;
  if (qOvMatch) {
    if (typeof b.answerKey !== 'string' || !b.answerKey.trim()) {
      throw new DemoHttpError('answerKey is required.', 400);
    }
    const res = saveAnswerOverrideAndRegrade(db, index, qOvMatch.id, {
      answerKey: b.answerKey,
      questionType: b.questionType as PyqQuestionType | undefined,
      marks: b.marks === 2 ? 2 : b.marks === 1 ? 1 : undefined,
      note: typeof b.note === 'string' ? b.note : undefined,
    });
    saveDemoDatabase(db);
    return { ok: true, questionId: qOvMatch.id, ...res };
  }

  const qDiffMatch = method === 'PUT' ? matchPath('/pyq/questions/:id/difficulty-override', pathname) : null;
  if (qDiffMatch) {
    const valid = new Set<PyqDifficulty>(['easy', 'normal', 'difficult', 'untagged']);
    const diff = b.difficulty;
    if (diff !== null && diff !== '' && !valid.has(diff as PyqDifficulty)) {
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
    return {
      tests: (db.pyqTests ?? []).map(({ items, ...summary }) => ({
        ...summary,
        questionCount: items.length,
        answeredCount: items.filter((it) => it.response !== undefined && it.response !== '').length,
      })),
    };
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

  if (method === 'POST' && pathname === '/pyq/migrate/reset-legacy-pyq') {
    const stats = computeCurriculumPyqStats(index, db);
    const targets: Record<string, number> = {};
    for (const [sid, st] of Object.entries(stats)) targets[sid] = st.total;
    const res = resetLegacyGateGrindPyqCounts(db, targets);
    saveDemoDatabase(db);
    return res;
  }

  return NOT_HANDLED;
}
