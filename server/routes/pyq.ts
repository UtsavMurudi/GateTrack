import fs from 'node:fs';
import { Router } from 'express';
import type { GateBranchCode, PyqDifficulty, PyqStatusResponse } from '../types.js';
import { createBackup, getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import {
  applyBranchSyllabus,
  isValidBranchCode,
  listBranchSummaries,
} from '../services/branchSyllabus.js';
import {
  clearDownloadedPdfs,
  commitStagedPdfDownloads,
  discardStagedPdfDownloads,
  fetchGoPdfReleases,
  getPyqFetchProgress,
  getPyqPdfsDir,
  resolveLocalResourcesDir,
  setPyqFetchProgressStatus,
  stageGoPdfDownloads,
} from '../services/pyqFetcher.js';
import {
  buildCandidatesWithStaged,
  loadPyqIndex,
  pruneFetchedFromPyqIndex,
  rebuildPyqIndex,
  resolveIndexedPdfPath,
  savePyqIndex,
} from '../services/pyqIndexer.js';
import {
  buildPyqOverview,
  computeCurriculumPyqStats,
  getEffectiveQuestionDifficulty,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from '../services/pyqMapper.js';
import {
  buildPyqTagSummary,
  buildTestSummaries,
  listAnswerOverrides,
  listEnrichedTopics,
  parseYearsParam,
  queryPyqQuestions,
} from '../services/pyqQuery.js';
import {
  addQuestionsToListBulk,
  createPyqList,
  deletePyqList,
  getQuestionListIdsMap,
  listPyqLists,
  PyqListError,
  renamePyqList,
  setQuestionInList,
} from '../services/pyqLists.js';
import { isValidDifficulty, isValidQuestionType } from '../services/pyqShared.js';
import {
  needsDiscreteMathSplit,
  splitDiscreteMathFromEm,
} from '../services/pyqMigrations.js';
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
  TestValidationError,
} from '../services/pyqTestEngine.js';
import {
  getOrGenerateDailyChallenge,
  startDailyChallengeTest,
} from '../services/pyqDailyChallenge.js';
import { recalculateFutureOnly } from '../services/scheduler.js';

export const pyqRouter = Router();

let pyqJobInFlight = false;
const RESERVED_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

pyqRouter.get('/status', (_req, res) => {
  const db = getDatabase();
  const today = getTodayLocal(db.settings.timezoneOffset);
  const index = loadPyqIndex();
  const local = resolveLocalResourcesDir();
  const tests = db.pyqTests ?? [];
  const payload: PyqStatusResponse = {
    overview: buildPyqOverview(index, db, today),
    pdfs: index?.pdfs ?? [],
    warnings: index?.warnings ?? [],
    localDirConfigured: local.configured,
    localDirExists: local.exists,
    ...(local.dirPath ? { localDirPath: local.dirPath } : {}),
    fetchedDirPath: getPyqPdfsDir(),
    fetchProgress: getPyqFetchProgress(),
    answerOverrideCount: Object.keys(db.pyqAnswerOverrides ?? {}).length,
    bookmarkCount: (db.pyqBookmarks ?? []).length,
    customListCount: (db.pyqLists ?? []).length,
    activeTests: tests.filter((t) => t.status === 'in_progress').length,
    completedTests: tests.filter((t) => t.status === 'completed').length,
    seriesCount: (db.pyqSeriesCollections ?? []).length,
    dmSplitNeeded: needsDiscreteMathSplit(db),
  };
  res.json(payload);
});

pyqRouter.get('/branches', (_req, res) => {
  const db = getDatabase();
  res.json({
    activeBranch: db.settings.examBranch ?? 'CSE',
    secondaryBranch: db.settings.secondaryBranch,
    branches: listBranchSummaries(),
  });
});

pyqRouter.post('/apply-branch', (req, res) => {
  const { primaryBranch, secondaryBranch, mode } = req.body ?? {};
  if (!isValidBranchCode(primaryBranch)) {
    res.status(400).json({ error: 'Invalid primaryBranch code.' });
    return;
  }
  const sec: GateBranchCode | undefined = isValidBranchCode(secondaryBranch)
    ? secondaryBranch
    : undefined;
  const applyMode: 'merge' | 'replace' = mode === 'replace' ? 'replace' : 'merge';

  const backup = createBackup('pre-branch', false);
  const result = mutateDatabase((db) => {
    const applied = applyBranchSyllabus(db, {
      primaryBranch,
      secondaryBranch: sec,
      mode: applyMode,
    });
    if (applied.replacedSubjects > 0) {
      recalculateFutureOnly(db, getTodayLocal(db.settings.timezoneOffset), 13);
    }
    return applied;
  });
  res.json({ ...result, backupFilename: backup.filename });
});

pyqRouter.get('/releases', async (req, res) => {
  const db = getDatabase();
  const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
  try {
    const result = await fetchGoPdfReleases({
      primaryBranch: db.settings.examBranch ?? 'CSE',
      secondaryBranch: db.settings.secondaryBranch,
      includeSolutionsPdfs: Boolean(db.settings.pyqSettings?.includeSolutionsPdfs),
      forceRefresh,
    });
    res.json(result);
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to fetch GO-PDFs releases.',
    });
  }
});

pyqRouter.post('/fetch', async (req, res) => {
  const { assets } = req.body ?? {};
  if (!Array.isArray(assets) || assets.length === 0) {
    res.status(400).json({ error: 'Provide a non-empty assets array to fetch.' });
    return;
  }
  if (pyqJobInFlight) {
    res.status(409).json({ error: 'A PDF fetch or re-index job is already running.' });
    return;
  }
  pyqJobInFlight = true;
  let staged: Awaited<ReturnType<typeof stageGoPdfDownloads>> = [];
  try {
    staged = await stageGoPdfDownloads(assets);
    setPyqFetchProgressStatus({ state: 'indexing', message: 'Validating and indexing staged PDFs…' });
    const db = getDatabase();
    // Strict atomic swap: index staged `.tmp-*` PDFs BEFORE committing finals or deleting old releases
    const stagedCandidates = buildCandidatesWithStaged(staged);
    const index = await rebuildPyqIndex({
      branchHint: db.settings.examBranch ?? 'CSE',
      candidates: stagedCandidates,
      persist: false,
      onProgress: (message) => setPyqFetchProgressStatus({ state: 'indexing', message }),
    });
    const removed = commitStagedPdfDownloads(staged);
    savePyqIndex(index);
    setPyqFetchProgressStatus({
      state: 'done',
      message: `Indexed ${index.questions.length} questions from ${index.pdfs.length} PDF(s).`,
      error: undefined,
    });
    res.json({
      ok: true,
      downloaded: staged.map((s) => s.filename),
      supersededRemoved: removed,
      questionCount: index.questions.length,
      pdfCount: index.pdfs.length,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to download and index PDFs.';
    if (staged.length > 0) {
      discardStagedPdfDownloads(staged, msg);
    }
    res.status(400).json({ error: msg });
  } finally {
    pyqJobInFlight = false;
  }
});

pyqRouter.delete('/pdfs', (_req, res) => {
  if (pyqJobInFlight) {
    res.status(409).json({ error: 'A PDF fetch or re-index job is already running.' });
    return;
  }
  const cleared = clearDownloadedPdfs();
  const pruned = pruneFetchedFromPyqIndex();
  res.json({ ok: true, ...cleared, ...pruned });
});

pyqRouter.get('/pdfs/:pdfId', (req, res) => {
  const resolved = resolveIndexedPdfPath(req.params.pdfId);
  if (!resolved) {
    res.status(404).json({ error: 'Indexed PDF not found.' });
    return;
  }
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved.path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      res.status(404).json({ error: 'Indexed PDF file not found.' });
    } else if (code === 'EACCES' || code === 'EPERM') {
      res.status(403).json({ error: 'Indexed PDF file is not readable.' });
    } else {
      res.status(500).json({ error: 'Failed to read indexed PDF.' });
    }
    return;
  }
  const total = stat.size;
  const range = req.headers.range;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  const sendStream = (stream: fs.ReadStream) => {
    res.on('close', () => {
      if (!stream.destroyed) stream.destroy();
    });
    stream.on('error', (err) => {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (!res.headersSent) {
        if (code === 'ENOENT') {
          res.status(404).json({ error: 'Indexed PDF file not found.' });
        } else if (code === 'EACCES' || code === 'EPERM') {
          res.status(403).json({ error: 'Indexed PDF file is not readable.' });
        } else {
          res.status(500).json({ error: 'Failed to stream indexed PDF.' });
        }
        return;
      }
      if (!res.writableEnded) res.destroy();
    });
    stream.pipe(res);
  };

  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!m || (!m[1] && !m[2]) || total === 0) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    let start: number;
    let end: number;
    if (!m[1] && m[2]) {
      const suffix = Number(m[2]);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = Number(m[1]);
      end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', end - start + 1);
    sendStream(fs.createReadStream(resolved.path, { start, end }));
    return;
  }

  res.setHeader('Content-Length', total);
  sendStream(fs.createReadStream(resolved.path));
});

pyqRouter.post('/index', async (_req, res) => {
  if (pyqJobInFlight) {
    res.status(409).json({ error: 'A PDF fetch or re-index job is already running.' });
    return;
  }
  pyqJobInFlight = true;
  try {
    const db = getDatabase();
    setPyqFetchProgressStatus({ state: 'indexing', message: 'Scanning PDFs…' });
    const index = await rebuildPyqIndex({
      branchHint: db.settings.examBranch ?? 'CSE',
      onProgress: (message) => setPyqFetchProgressStatus({ state: 'indexing', message }),
    });
    setPyqFetchProgressStatus({
      state: 'done',
      message: `Indexed ${index.questions.length} questions.`,
    });
    res.json({
      ok: true,
      questionCount: index.questions.length,
      pdfCount: index.pdfs.length,
      paperCount: index.papers.length,
      warningCount: index.warnings.length,
      indexedAt: index.indexedAt,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'PDF indexing failed.';
    setPyqFetchProgressStatus({ state: 'error', error: msg, message: 'PDF indexing failed.' });
    res.status(500).json({ error: msg });
  } finally {
    pyqJobInFlight = false;
  }
});

pyqRouter.get('/topics', (_req, res) => {
  const index = loadPyqIndex();
  const db = getDatabase();
  res.json({ topics: listEnrichedTopics(index, db) });
});

pyqRouter.put('/topics/:topicSlug', (req, res) => {
  const slug = req.params.topicSlug;
  if (RESERVED_MAP_KEYS.has(slug)) {
    res.status(400).json({ error: 'Invalid topicSlug.' });
    return;
  }
  const { subjectId, chapterId, quarantined } = req.body ?? {};
  if (typeof subjectId !== 'string' || !subjectId.trim()) {
    res.status(400).json({ error: 'subjectId is required.' });
    return;
  }
  const cleanSubjectId = subjectId.trim();
  const cleanChapterId =
    typeof chapterId === 'string' && chapterId.trim() ? chapterId.trim() : undefined;
  const currentDb = getDatabase();
  const subject = currentDb.subjects.find((s) => s.id === cleanSubjectId);
  if (!subject) {
    res.status(404).json({ error: 'Target subject not found.' });
    return;
  }
  if (cleanChapterId && !subject.chapters.some((c) => c.id === cleanChapterId)) {
    res.status(404).json({ error: 'Target chapter not found in subject.' });
    return;
  }
  mutateDatabase((db) => {
    if (!db.pyqTopicMappings) db.pyqTopicMappings = {};
    db.pyqTopicMappings[slug] = {
      subjectId: cleanSubjectId,
      ...(cleanChapterId ? { chapterId: cleanChapterId } : {}),
      quarantined: Boolean(quarantined),
      updatedAt: new Date().toISOString(),
    };
  });
  res.json({ ok: true, topicSlug: slug });
});

pyqRouter.get('/tags', (_req, res) => {
  res.json(buildPyqTagSummary(loadPyqIndex(), getDatabase()));
});

pyqRouter.get('/questions', (req, res) => {
  const result = queryPyqQuestions(loadPyqIndex(), getDatabase(), {
    subjectId: typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined,
    chapterId: typeof req.query.chapterId === 'string' ? req.query.chapterId : undefined,
    topicSlug: typeof req.query.topicSlug === 'string' ? req.query.topicSlug : undefined,
    tag: typeof req.query.tag === 'string' ? req.query.tag : undefined,
    difficulty: typeof req.query.difficulty === 'string' ? req.query.difficulty : undefined,
    type: typeof req.query.type === 'string' ? req.query.type : undefined,
    exam: typeof req.query.exam === 'string' ? req.query.exam : undefined,
    year: req.query.year ? Number(req.query.year) : undefined,
    years: parseYearsParam(typeof req.query.years === 'string' ? req.query.years : undefined),
    status: typeof req.query.status === 'string' ? req.query.status : undefined,
    onlyKeyed: req.query.onlyKeyed === '1' || req.query.onlyKeyed === 'true',
    bookmarked: req.query.bookmarked === '1' || req.query.bookmarked === 'true',
    listId: typeof req.query.listId === 'string' && req.query.listId.trim() ? req.query.listId.trim() : undefined,
    includeDescriptive: req.query.includeDescriptive === '1' || req.query.includeDescriptive === 'true',
    includeQuarantined: req.query.includeQuarantined === '1' || req.query.includeQuarantined === 'true',
    search: typeof req.query.search === 'string' ? req.query.search : undefined,
    page: req.query.page ? Number(req.query.page) : undefined,
    pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
  });
  res.json(result);
});

pyqRouter.get('/questions/:id', (req, res) => {
  const index = loadPyqIndex();
  const q = index?.questions.find((x) => x.id === req.params.id);
  if (!q) {
    res.status(404).json({ error: 'Question not found.' });
    return;
  }
  const db = getDatabase();
  const eff = getEffectiveQuestionKey(q, db);
  const diff = getEffectiveQuestionDifficulty(q, db);
  const target = resolveQuestionTarget(q, db);
  res.json({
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
  });
});

pyqRouter.post('/questions/:id/attempt', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found. Index PDFs first.' });
    return;
  }
  const { response, timeSeconds, mode } = req.body ?? {};
  try {
    const result = mutateDatabase((db) =>
      recordSingleQuestionAttempt(db, index, req.params.id, {
        response,
        timeSeconds: typeof timeSeconds === 'number' ? timeSeconds : undefined,
        mode,
      }),
    );
    res.json(result);
  } catch (err) {
    if (err instanceof TestValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    res.status(404).json({ error: err instanceof Error ? err.message : 'Failed to record attempt.' });
  }
});

pyqRouter.post('/questions/:id/bookmark', (req, res) => {
  const id = req.params.id;
  const bookmarked = mutateDatabase((db) => {
    const set = new Set(db.pyqBookmarks ?? []);
    if (set.has(id)) set.delete(id);
    else set.add(id);
    db.pyqBookmarks = [...set];
    return set.has(id);
  });
  res.json({ questionId: id, bookmarked });
});

pyqRouter.get('/lists', (_req, res) => {
  res.json({ lists: listPyqLists(getDatabase()) });
});

pyqRouter.post('/lists', (req, res) => {
  try {
    const result = mutateDatabase((db) => {
      const list = createPyqList(db, req.body?.name);
      return { list, lists: listPyqLists(db) };
    });
    res.status(201).json(result);
  } catch (err) {
    const status = err instanceof PyqListError ? err.status : 400;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed creating list.' });
  }
});

pyqRouter.patch('/lists/:id', (req, res) => {
  try {
    const result = mutateDatabase((db) => {
      const list = renamePyqList(db, req.params.id, req.body?.name);
      if (!list) return null;
      return { list, lists: listPyqLists(db) };
    });
    if (!result) {
      res.status(404).json({ error: 'List not found.' });
      return;
    }
    res.json(result);
  } catch (err) {
    const status = err instanceof PyqListError ? err.status : 400;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed renaming list.' });
  }
});

pyqRouter.delete('/lists/:id', (req, res) => {
  const result = mutateDatabase((db) => {
    const deleted = deletePyqList(db, req.params.id);
    if (!deleted) return null;
    return { ok: true, lists: listPyqLists(db) };
  });
  if (!result) {
    res.status(404).json({ error: 'List not found.' });
    return;
  }
  res.json(result);
});

pyqRouter.post('/lists/:id/questions/bulk', (req, res) => {
  try {
    const result = mutateDatabase((db) => {
      const out = addQuestionsToListBulk(db, req.params.id, req.body?.questionIds);
      if (!out) return null;
      return {
        listId: out.list.id,
        addedCount: out.addedCount,
        questionCount: out.list.questionIds.length,
        lists: listPyqLists(db),
      };
    });
    if (!result) {
      res.status(404).json({ error: 'List not found.' });
      return;
    }
    res.json(result);
  } catch (err) {
    const status = err instanceof PyqListError ? err.status : 400;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed updating list.' });
  }
});

pyqRouter.post('/lists/:id/questions/:questionId', (req, res) => {
  try {
    const member = typeof req.body?.member === 'boolean' ? req.body.member : undefined;
    const result = mutateDatabase((db) => {
      const out = setQuestionInList(db, req.params.id, req.params.questionId, member);
      if (!out) return null;
      return {
        listId: out.list.id,
        questionId: req.params.questionId,
        inList: out.inList,
        questionCount: out.list.questionIds.length,
        lists: listPyqLists(db),
      };
    });
    if (!result) {
      res.status(404).json({ error: 'List not found.' });
      return;
    }
    res.json(result);
  } catch (err) {
    const status = err instanceof PyqListError ? err.status : 400;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Failed updating list.' });
  }
});

pyqRouter.get('/answer-overrides', (_req, res) => {
  res.json({ overrides: listAnswerOverrides(loadPyqIndex(), getDatabase()) });
});

pyqRouter.delete('/answer-overrides/:id', (req, res) => {
  const id = req.params.id;
  const index = loadPyqIndex();
  const result = mutateDatabase((db) => deleteAnswerOverrideAndRegrade(db, index, id));
  if (!result.deleted) {
    res.status(404).json({ error: 'Verified key override not found.' });
    return;
  }
  res.json({ ok: true, questionId: id, regradedTests: result.regradedTests, regradedAttempts: result.regradedAttempts });
});

pyqRouter.put('/questions/:id/answer-override', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  const { answerKey, questionType, marks, note, savePermanent, testId } = req.body ?? {};
  if (typeof answerKey !== 'string' || !answerKey.trim()) {
    res.status(400).json({ error: 'answerKey is required.' });
    return;
  }
  try {
    const result = mutateDatabase((db) =>
      saveAnswerOverrideAndRegrade(db, index, req.params.id, {
        answerKey,
        questionType: isValidQuestionType(questionType) ? questionType : undefined,
        marks: marks === 2 ? 2 : marks === 1 ? 1 : undefined,
        note: typeof note === 'string' ? note : undefined,
        savePermanent: savePermanent === undefined ? true : Boolean(savePermanent),
        testId: typeof testId === 'string' && testId.trim() ? testId.trim() : undefined,
      }),
    );
    res.json({ ok: true, questionId: req.params.id, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed saving key.' });
  }
});

pyqRouter.put('/questions/:id/difficulty-override', (req, res) => {
  const id = req.params.id;
  if (RESERVED_MAP_KEYS.has(id)) {
    res.status(400).json({ error: 'Invalid questionId.' });
    return;
  }
  const { difficulty } = req.body ?? {};
  if (difficulty !== null && difficulty !== '' && !isValidDifficulty(difficulty)) {
    res.status(400).json({ error: 'Invalid difficulty value.' });
    return;
  }
  mutateDatabase((db) => {
    if (!db.pyqDifficultyOverrides) db.pyqDifficultyOverrides = {};
    if (difficulty === null || difficulty === '') {
      delete db.pyqDifficultyOverrides[id];
    } else {
      db.pyqDifficultyOverrides[id] = difficulty as PyqDifficulty;
    }
  });
  res.json({ ok: true, questionId: id, difficulty: difficulty || null });
});

pyqRouter.get('/curriculum-stats', (_req, res) => {
  const index = loadPyqIndex();
  const db = getDatabase();
  res.json({ stats: computeCurriculumPyqStats(index, db) });
});

pyqRouter.get('/papers', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.json({ papers: [] });
    return;
  }
  const includePartial =
    req.query.includePartial === '1' || req.query.includePartial === 'true';
  const papers = includePartial ? index.papers : index.papers.filter((p) => !p.isPartial);
  res.json({ papers, totalCount: index.papers.length });
});

pyqRouter.get('/series', (_req, res) => {
  const db = getDatabase();
  res.json({ series: db.pyqSeriesCollections ?? [] });
});

pyqRouter.post('/series', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found. Index PDFs first.' });
    return;
  }
  try {
    const created = mutateDatabase((db) => createSeriesCollection(db, index, req.body ?? {}));
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed creating series.' });
  }
});

pyqRouter.post('/series/:id/papers/:index/start', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  try {
    const session = mutateDatabase((db) =>
      startSeriesPaper(db, index, req.params.id, Number(req.params.index)),
    );
    res.json(hydrateTestSession(session, index, getDatabase()));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed starting paper.' });
  }
});

pyqRouter.post('/series/:id/regenerate', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  try {
    const series = mutateDatabase((db) => regenerateSeriesCollection(db, index, req.params.id));
    res.json(series);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed regenerating series.' });
  }
});

pyqRouter.delete('/series/:id', (req, res) => {
  const deleted = mutateDatabase((db) => {
    const before = db.pyqSeriesCollections?.length ?? 0;
    db.pyqSeriesCollections = (db.pyqSeriesCollections ?? []).filter((s) => s.id !== req.params.id);
    return (db.pyqSeriesCollections?.length ?? 0) < before;
  });
  if (!deleted) {
    res.status(404).json({ error: 'Series not found.' });
    return;
  }
  res.json({ ok: true });
});

pyqRouter.get('/tests', (_req, res) => {
  const db = getDatabase();
  res.json({ tests: buildTestSummaries(db.pyqTests) });
});

pyqRouter.post('/tests', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found. Index PDFs first.' });
    return;
  }
  const { mode, paperId, strictMode, scheduledBlockId } = req.body ?? {};
  try {
    const session = mutateDatabase((db) =>
      mode === 'regular_mock' && typeof paperId === 'string'
        ? createRegularMockTest(db, index, paperId, { strictMode, scheduledBlockId })
        : createCustomMockTest(db, index, req.body ?? {}),
    );
    res.status(201).json(hydrateTestSession(session, index, getDatabase()));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed creating test.' });
  }
});

pyqRouter.get('/tests/:id', (req, res) => {
  const db = getDatabase();
  const session = db.pyqTests?.find((t) => t.id === req.params.id);
  if (!session) {
    res.status(404).json({ error: 'Test session not found.' });
    return;
  }
  res.json(hydrateTestSession(session, loadPyqIndex(), db));
});

pyqRouter.patch('/tests/:id', (req, res) => {
  try {
    const updated = mutateDatabase((db) => autosaveTestSession(db, req.params.id, req.body ?? {}));
    res.json({ ok: true, updatedAt: updated.updatedAt, elapsedSeconds: updated.elapsedSeconds });
  } catch (err) {
    if (err instanceof TestValidationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof TestConflictError) {
      res.status(409).json({ error: err.message });
      return;
    }
    res.status(404).json({ error: err instanceof Error ? err.message : 'Autosave failed.' });
  }
});

pyqRouter.delete('/tests/:id', (req, res) => {
  try {
    mutateDatabase((db) => {
      const target = db.pyqTests?.find((t) => t.id === req.params.id);
      if (!target) throw new Error('Test session not found.');
      if (target.status === 'completed') {
        throw new TestConflictError('Completed tests are retained in History and cannot be deleted.');
      }
      db.pyqTests = (db.pyqTests ?? []).filter((t) => t.id !== req.params.id);
    });
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof TestConflictError) {
      res.status(409).json({ error: err.message });
      return;
    }
    res.status(404).json({ error: err instanceof Error ? err.message : 'Delete failed.' });
  }
});

pyqRouter.post('/tests/:id/submit', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  try {
    const submitted = mutateDatabase((db) =>
      submitTestSession(db, index, req.params.id, {
        elapsedSeconds:
          typeof req.body?.elapsedSeconds === 'number' ? req.body.elapsedSeconds : undefined,
      }),
    );
    res.json(hydrateTestSession(submitted, index, getDatabase()));
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Submit failed.' });
  }
});

pyqRouter.post('/tests/:id/retake-wrong', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  try {
    const session = mutateDatabase((db) => createRetakeWrongTest(db, index, req.params.id));
    res.status(201).json(hydrateTestSession(session, index, getDatabase()));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Retake creation failed.' });
  }
});

pyqRouter.get('/daily', (_req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.json({ daily: null, reason: 'Index PDFs first to generate Daily 15.' });
    return;
  }
  try {
    const db = getDatabase();
    const today = getTodayLocal(db.settings.timezoneOffset);
    const cachedDaily = db.pyqDailyChallenges?.[today];
    const daily = cachedDaily
      ? cachedDaily
      : mutateDatabase((draft) => getOrGenerateDailyChallenge(draft, index, today));
    res.json({ daily, overview: buildPyqOverview(index, getDatabase(), today) });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Daily 15 unavailable.' });
  }
});

pyqRouter.post('/daily/start', (_req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  try {
    const today = getTodayLocal(getDatabase().settings.timezoneOffset);
    const session = mutateDatabase((db) => startDailyChallengeTest(db, index, today));
    res.json(hydrateTestSession(session, index, getDatabase()));
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start Daily 15.' });
  }
});

pyqRouter.post('/daily/regenerate', (_req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  try {
    const today = getTodayLocal(getDatabase().settings.timezoneOffset);
    const daily = mutateDatabase((db) =>
      getOrGenerateDailyChallenge(db, index, today, { forceRegenerate: true }),
    );
    res.json({ daily });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Regenerate failed.' });
  }
});

pyqRouter.post('/subjects/:id/sync-target', (req, res) => {
  const index = loadPyqIndex();
  const db = getDatabase();
  const stats = computeCurriculumPyqStats(index, db);
  const stat = stats[req.params.id];
  if (!stat) {
    res.status(404).json({ error: 'Subject not found.' });
    return;
  }
  mutateDatabase((draft) => {
    const subj = draft.subjects.find((s) => s.id === req.params.id);
    if (subj) subj.pyqTarget = stat.total;
  });
  res.json({ ok: true, subjectId: req.params.id, pyqTarget: stat.total });
});

pyqRouter.post('/migrate/split-dm', (_req, res) => {
  const backup = createBackup('pre-split-dm', false);
  const result = mutateDatabase((db) => splitDiscreteMathFromEm(db));
  res.json({ ...result, backupFilename: backup.filename });
});
