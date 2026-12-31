import fs from 'node:fs';
import { Router } from 'express';
import type { GateBranchCode, PyqDifficulty, PyqQuestionType, PyqStatusResponse } from '../types.js';
import { createBackup, getDatabase, getTodayLocal, mutateDatabase } from '../store.js';
import {
  applyBranchSyllabus,
  isValidBranchCode,
  listBranchSummaries,
} from '../services/branchSyllabus.js';
import {
  clearDownloadedPdfs,
  commitStagedPdfDownloads,
  fetchGoPdfReleases,
  getPyqFetchProgress,
  getPyqPdfsDir,
  resolveLocalResourcesDir,
  setPyqFetchProgressStatus,
  stageGoPdfDownloads,
} from '../services/pyqFetcher.js';
import {
  loadPyqIndex,
  rebuildPyqIndex,
  resolveIndexedPdfPath,
} from '../services/pyqIndexer.js';
import {
  buildPyqOverview,
  computeCurriculumPyqStats,
  getEffectiveQuestionDifficulty,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from '../services/pyqMapper.js';
import {
  hasLegacyGateGrindPyqData,
  needsDiscreteMathSplit,
  resetLegacyGateGrindPyqCounts,
  splitDiscreteMathFromEm,
} from '../services/pyqMigrations.js';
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
} from '../services/pyqTestEngine.js';
import {
  getOrGenerateDailyChallenge,
  startDailyChallengeTest,
} from '../services/pyqDailyChallenge.js';

export const pyqRouter = Router();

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
    activeTests: tests.filter((t) => t.status === 'in_progress').length,
    completedTests: tests.filter((t) => t.status === 'completed').length,
    seriesCount: (db.pyqSeriesCollections ?? []).length,
    legacyGateGrindDetected: hasLegacyGateGrindPyqData(db),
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
  const result = mutateDatabase((db) =>
    applyBranchSyllabus(db, {
      primaryBranch,
      secondaryBranch: sec,
      mode: applyMode,
    }),
  );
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
  try {
    const staged = await stageGoPdfDownloads(assets);
    setPyqFetchProgressStatus({ state: 'indexing', message: 'Re-indexing downloaded PDFs…' });
    const db = getDatabase();
    // Atomic swap: commit new PDFs, rebuild index; if rebuild throws, report clearly
    const removed = commitStagedPdfDownloads(staged);
    const index = await rebuildPyqIndex({
      branchHint: db.settings.examBranch ?? 'CSE',
      onProgress: (message) => setPyqFetchProgressStatus({ state: 'indexing', message }),
    });
    setPyqFetchProgressStatus({
      state: 'done',
      message: `Indexed ${index.questions.length} questions from ${index.pdfs.length} PDF(s).`,
    });
    res.json({
      ok: true,
      downloaded: staged.map((s) => s.filename),
      supersededRemoved: removed,
      questionCount: index.questions.length,
      pdfCount: index.pdfs.length,
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed to download and index PDFs.',
    });
  }
});

pyqRouter.delete('/pdfs', (_req, res) => {
  const cleared = clearDownloadedPdfs();
  res.json({ ok: true, ...cleared });
});

pyqRouter.get('/pdfs/:pdfId', (req, res) => {
  const resolved = resolveIndexedPdfPath(req.params.pdfId);
  if (!resolved) {
    res.status(404).json({ error: 'Indexed PDF not found.' });
    return;
  }
  const stat = fs.statSync(resolved.path);
  const total = stat.size;
  const range = req.headers.range;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');

  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    if (!m) {
      res.status(416).end();
      return;
    }
    const start = m[1] ? Number(m[1]) : 0;
    const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= total) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
    res.setHeader('Content-Length', end - start + 1);
    fs.createReadStream(resolved.path, { start, end }).pipe(res);
    return;
  }

  res.setHeader('Content-Length', total);
  fs.createReadStream(resolved.path).pipe(res);
});

pyqRouter.post('/index', async (_req, res) => {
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
    res.status(500).json({ error: err instanceof Error ? err.message : 'PDF indexing failed.' });
  }
});

pyqRouter.get('/topics', (_req, res) => {
  const index = loadPyqIndex();
  const db = getDatabase();
  if (!index) {
    res.json({ topics: [] });
    return;
  }
  const mappings = db.pyqTopicMappings ?? {};
  const topics = index.topics.map((t) => ({
    ...t,
    mapping: mappings[t.slug] ?? null,
  }));
  res.json({ topics });
});

pyqRouter.put('/topics/:topicSlug', (req, res) => {
  const { subjectId, chapterId, quarantined } = req.body ?? {};
  if (typeof subjectId !== 'string' || !subjectId.trim()) {
    res.status(400).json({ error: 'subjectId is required.' });
    return;
  }
  const slug = req.params.topicSlug;
  mutateDatabase((db) => {
    if (!db.pyqTopicMappings) db.pyqTopicMappings = {};
    db.pyqTopicMappings[slug] = {
      subjectId: subjectId.trim(),
      ...(typeof chapterId === 'string' && chapterId.trim() ? { chapterId: chapterId.trim() } : {}),
      quarantined: Boolean(quarantined),
      updatedAt: new Date().toISOString(),
    };
  });
  res.json({ ok: true, topicSlug: slug });
});

pyqRouter.get('/tags', (_req, res) => {
  const index = loadPyqIndex();
  const db = getDatabase();
  if (!index) {
    res.json({
      tags: [],
      difficulties: { easy: 0, normal: 0, difficult: 0, untagged: 0 },
      descriptiveCount: 0,
    });
    return;
  }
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
  res.json({ tags, difficulties, descriptiveCount });
});

pyqRouter.get('/questions', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.json({ total: 0, page: 1, pageSize: 25, items: [] });
    return;
  }
  const db = getDatabase();
  const subjectId = typeof req.query.subjectId === 'string' ? req.query.subjectId : undefined;
  const chapterId = typeof req.query.chapterId === 'string' ? req.query.chapterId : undefined;
  const topicSlug = typeof req.query.topicSlug === 'string' ? req.query.topicSlug : undefined;
  const tag = typeof req.query.tag === 'string' ? req.query.tag.trim().toLowerCase() : undefined;
  const difficulty = typeof req.query.difficulty === 'string' ? req.query.difficulty.trim().toLowerCase() : undefined;
  const qType = typeof req.query.type === 'string' ? (req.query.type as PyqQuestionType) : undefined;
  const exam = typeof req.query.exam === 'string' ? req.query.exam : undefined;
  const year = req.query.year ? Number(req.query.year) : undefined;
  const status = typeof req.query.status === 'string' ? req.query.status : undefined;
  const onlyKeyed = req.query.onlyKeyed === '1' || req.query.onlyKeyed === 'true';
  const bookmarked = req.query.bookmarked === '1' || req.query.bookmarked === 'true';
  const includeDescriptive = req.query.includeDescriptive === '1' || req.query.includeDescriptive === 'true';
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
  const includeQuarantined =
    req.query.includeQuarantined === '1' || Boolean(db.settings.pyqSettings?.showQuarantinedGa);
  const page = Math.max(1, Number(req.query.page) || 1);
  const pageSize = Math.max(1, Math.min(50, Number(req.query.pageSize) || 20));

  const bookmarkSet = new Set(db.pyqBookmarks ?? []);
  const attempts = db.pyqAttempts ?? {};

  const filtered = index.questions.filter((q) => {
    const target = resolveQuestionTarget(q, db);
    if ((q.isQuarantinedGa || target.quarantined) && !includeQuarantined) return false;
    if (q.isDescriptive && !includeDescriptive) return false;
    if (subjectId && target.subjectId !== subjectId) return false;
    if (chapterId && target.chapterId !== chapterId) return false;
    if (topicSlug && q.topicSlug !== topicSlug) return false;
    if (tag && !(q.tags ?? []).some((t) => t.toLowerCase() === tag)) return false;
    if (difficulty) {
      const effDiff = getEffectiveQuestionDifficulty(q, db).difficulty;
      if (effDiff !== difficulty) return false;
    }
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
  const items = filtered.slice(start, start + pageSize).map((q) => {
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
  });

  res.json({ total: filtered.length, page, pageSize, items });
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
  const target = resolveQuestionTarget(q, db);
  res.json({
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

pyqRouter.put('/questions/:id/answer-override', (req, res) => {
  const index = loadPyqIndex();
  if (!index) {
    res.status(400).json({ error: 'No PYQ index found.' });
    return;
  }
  const { answerKey, questionType, marks, note } = req.body ?? {};
  if (typeof answerKey !== 'string' || !answerKey.trim()) {
    res.status(400).json({ error: 'answerKey is required.' });
    return;
  }
  try {
    const result = mutateDatabase((db) =>
      saveAnswerOverrideAndRegrade(db, index, req.params.id, {
        answerKey,
        questionType,
        marks: marks === 2 ? 2 : marks === 1 ? 1 : undefined,
        note: typeof note === 'string' ? note : undefined,
      }),
    );
    res.json({ ok: true, questionId: req.params.id, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed saving key.' });
  }
});

pyqRouter.put('/questions/:id/difficulty-override', (req, res) => {
  const { difficulty } = req.body ?? {};
  const valid = new Set<PyqDifficulty>(['easy', 'normal', 'difficult', 'untagged']);
  if (difficulty !== null && difficulty !== '' && !valid.has(difficulty as PyqDifficulty)) {
    res.status(400).json({ error: 'Invalid difficulty value.' });
    return;
  }
  const id = req.params.id;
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
  const tests = (db.pyqTests ?? []).map(({ items, ...summary }) => ({
    ...summary,
    questionCount: items.length,
    answeredCount: items.filter((it) => it.response !== undefined && it.response !== '' && !(Array.isArray(it.response) && it.response.length === 0)).length,
  }));
  res.json({ tests });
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
    const daily = mutateDatabase((draft) => getOrGenerateDailyChallenge(draft, index, today));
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

pyqRouter.post('/migrate/reset-legacy-pyq', (_req, res) => {
  const backup = createBackup('pre-reset-legacy-pyq', false);
  const index = loadPyqIndex();
  const result = mutateDatabase((db) => {
    const stats = computeCurriculumPyqStats(index, db);
    const targets: Record<string, number> = {};
    if (index) {
      for (const [sid, st] of Object.entries(stats)) targets[sid] = st.total;
    }
    return resetLegacyGateGrindPyqCounts(db, index ? targets : undefined);
  });
  res.json({ ...result, backupFilename: backup.filename });
});
