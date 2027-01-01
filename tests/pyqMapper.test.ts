import test from 'node:test';
import assert from 'node:assert/strict';

import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import { applyBranchSyllabus } from '../server/services/branchSyllabus.js';
import {
  buildPyqOverview,
  computeCurriculumPyqStats,
  getEffectiveQuestionDifficulty,
  getEffectiveQuestionKey,
  resolveQuestionTarget,
} from '../server/services/pyqMapper.js';
import type { PyqIndex, PyqQuestion } from '../server/types.js';

function makeQuestion(overrides: Partial<PyqQuestion>): PyqQuestion {
  return {
    id: 'go:100',
    sourcePdfId: 'p1',
    sourcePriority: 'fetched',
    subjectHint: 'Operating System',
    topicHint: 'CPU Scheduling',
    topicSlug: 'operating-system-cpu-scheduling',
    exam: 'GATE CSE',
    examYear: 2022,
    questionType: 'MCQ',
    marks: 2,
    answerKey: 'A',
    hasKey: true,
    segments: [],
    links: [],
    ...overrides,
  };
}

test('resolveQuestionTarget maps aliases, routes Discrete Math, respects overrides, and falls back unassigned', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });

  const qOs = makeQuestion({ id: 'go:1' });
  const rOs = resolveQuestionTarget(qOs, db);
  assert.equal(rOs.subjectId, 'gg-cs-os');
  assert.equal(rOs.isUnassigned, false);

  const qDm = makeQuestion({
    id: 'go:2',
    subjectHint: 'Discrete Mathematics',
    topicHint: 'Graph Theory',
    topicSlug: 'dm-graph',
  });
  const rDm = resolveQuestionTarget(qDm, db);
  assert.equal(rDm.subjectId, 'gg-cs-dm');

  const qVague = makeQuestion({
    id: 'go:3',
    subjectHint: 'Operating System',
    topicHint: 'Miscellaneous Stuff',
    topicSlug: 'os-misc',
  });
  const rVague = resolveQuestionTarget(qVague, db);
  assert.equal(rVague.subjectId, 'gg-cs-os');
  assert.equal(rVague.isUnassigned, true);

  // Manual override wins over auto mapping
  db.pyqTopicMappings = {
    'os-misc': { subjectId: 'gg-cs-cn', updatedAt: '2026-12-31T00:00:00Z' },
  };
  assert.equal(resolveQuestionTarget(qVague, db).subjectId, 'gg-cs-cn');
});

test('getEffectiveQuestionKey honors permanent pyqAnswerOverrides', () => {
  const db = createEmptyDatabase();
  const unkeyed = makeQuestion({ id: 'go:55', hasKey: false, answerKey: undefined, questionType: 'UNKNOWN' });
  assert.equal(getEffectiveQuestionKey(unkeyed, db).hasKey, false);

  db.pyqAnswerOverrides = {
    'go:55': { answerKey: 'C', questionType: 'MCQ', marks: 2, updatedAt: '2026-12-31T00:00:00Z' },
  };
  const eff = getEffectiveQuestionKey(unkeyed, db);
  assert.equal(eff.hasKey, true);
  assert.equal(eff.answerKey, 'C');
  assert.equal(eff.questionType, 'MCQ');
  assert.equal(eff.overridden, true);
});

test('computeCurriculumPyqStats and buildPyqOverview compute unique solved and accuracy accurately', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });
  const index: PyqIndex = {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs: [],
    papers: [],
    topics: [],
    warnings: [],
    questions: [
      makeQuestion({ id: 'go:1' }),
      makeQuestion({ id: 'go:2' }),
      makeQuestion({ id: 'go:3', isQuarantinedGa: true, subjectHint: 'General Aptitude', topicSlug: 'ga-q' }),
    ],
  };
  db.pyqAttempts = {
    'go:1': {
      questionId: 'go:1',
      solved: true,
      latestCorrect: true,
      attempts: [
        { id: 'a1', at: '2026-12-30T00:00:00Z', mode: 'bank', response: 'B', correct: false, skipped: false },
        { id: 'a2', at: '2026-12-31T00:00:00Z', mode: 'bank', response: 'A', correct: true, skipped: false },
      ],
      totalTimeSeconds: 90,
    },
    'go:2': {
      questionId: 'go:2',
      solved: true,
      latestCorrect: null,
      attempts: [
        { id: 'a3', at: '2026-12-31T00:00:00Z', mode: 'bank', response: 'C', correct: null, skipped: false, selfChecked: true },
      ],
      totalTimeSeconds: 60,
    },
  };

  const stats = computeCurriculumPyqStats(index, db);
  assert.equal(stats['gg-cs-os'].total, 2);
  assert.equal(stats['gg-cs-os'].solved, 2);
  assert.equal(stats['gg-cs-os'].graded, 1); // excludes unkeyed Self-Check go:2
  assert.equal(stats['gg-cs-os'].correct, 1);
  assert.equal(stats['gg-cs-os'].accuracyPct, 100); // 1/1 = 100%, not 1/2 = 50%
  const overview = buildPyqOverview(index, db, '2026-12-31');
  assert.equal(overview.uniqueSolved, 2);
  assert.equal(overview.totalAttempts, 3);
  assert.equal(overview.accuracyPct, 100); // latest attempt on go:1 is correct; go:2 is pending self-check
  assert.equal(overview.pendingSelfCheckCount, 1);
});

test('resolveQuestionTarget rescues Unassigned topics via multi-tag matching and honors difficulty overrides', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });

  const qRescued = makeQuestion({
    id: 'go:tag-rescue',
    subjectHint: 'Operating System',
    topicHint: 'Miscellaneous',
    topicSlug: 'os-misc',
    tags: ['two-marks', 'easy', 'cpu-scheduling'],
    difficulty: 'easy',
  });
  const target = resolveQuestionTarget(qRescued, db);
  assert.equal(target.subjectId, 'gg-cs-os');
  assert.equal(target.isUnassigned, false);
  assert.ok(target.chapterId);

  const untagged = makeQuestion({ id: 'go:untagged' });
  assert.deepEqual(getEffectiveQuestionDifficulty(untagged, db), { difficulty: 'untagged', overridden: false });
  db.pyqDifficultyOverrides = { 'go:untagged': 'difficult' };
  assert.deepEqual(getEffectiveQuestionDifficulty(untagged, db), { difficulty: 'difficult', overridden: true });
});

test('resolveQuestionTarget routes "Programming and DS" hints to gg-cs-pds', () => {
  const db = createEmptyDatabase();
  applyBranchSyllabus(db, { primaryBranch: 'CSE', mode: 'merge' });

  const qDs = makeQuestion({
    id: 'go:ds-bt',
    subjectHint: 'Programming and DS',
    topicHint: 'Binary Tree',
    topicSlug: 'pds-binary-tree',
  });
  const target = resolveQuestionTarget(qDs, db);
  assert.equal(target.subjectId, 'gg-cs-pds');
  assert.equal(target.isUnassigned, false);
});
