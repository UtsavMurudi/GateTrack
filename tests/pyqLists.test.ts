import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEmptyDatabase } from '../server/services/dbDefaults.js';
import {
  addQuestionsToListBulk,
  createPyqList,
  deletePyqList,
  listPyqLists,
  MAX_PYQ_LIST_NAME_LENGTH,
  MAX_PYQ_LISTS,
  PyqListError,
  renamePyqList,
  setQuestionInList,
} from '../server/services/pyqLists.js';
import { queryPyqQuestions } from '../server/services/pyqQuery.js';
import { createCustomMockTest, hydrateTestSession } from '../server/services/pyqTestEngine.js';
import type { PyqIndex, PyqQuestion } from '../server/types.js';

function makeQuestion(id: string, examYear: number): PyqQuestion {
  return {
    id,
    sourcePdfId: 'p1',
    sourcePriority: 'local',
    subjectHint: 'Operating System',
    topicHint: 'Paging',
    topicSlug: 'os-paging',
    exam: 'GATE CSE',
    examYear,
    questionType: 'MCQ',
    marks: 1,
    answerKey: 'A',
    hasKey: true,
    segments: [],
    links: [{ kind: 'answer', label: 'GO', url: 'https://gateoverflow.in/1' }],
  };
}

function makeIndex(questions: PyqQuestion[]): PyqIndex {
  return {
    schemaVersion: 1,
    indexedAt: '2026-12-31T00:00:00Z',
    pdfs: [],
    questions,
    papers: [],
    topics: [],
    warnings: [],
  };
}

test('pyqLists validates names, enforces uniqueness and cap, and handles rename/delete', () => {
  const db = createEmptyDatabase();
  const listA = createPyqList(db, '  Must Revise   OS  ');
  assert.equal(listA.name, 'Must Revise OS');
  assert.throws(() => createPyqList(db, '   '), PyqListError);
  assert.throws(() => createPyqList(db, 'x'.repeat(MAX_PYQ_LIST_NAME_LENGTH + 1)), PyqListError);
  assert.throws(() => createPyqList(db, 'must revise os'), PyqListError);

  // Case-only rename on the same list succeeds.
  const renamed = renamePyqList(db, listA.id, 'MUST REVISE OS');
  assert.equal(renamed?.name, 'MUST REVISE OS');

  const listB = createPyqList(db, 'Tricky NATs');
  assert.throws(() => renamePyqList(db, listB.id, 'must revise os'), PyqListError);
  assert.equal(renamePyqList(db, 'missing', 'Nope'), null);

  assert.equal(deletePyqList(db, 'missing'), false);
  assert.equal(deletePyqList(db, listB.id), true);
  assert.equal(listPyqLists(db).length, 1);

  for (let i = 1; i < MAX_PYQ_LISTS; i += 1) {
    createPyqList(db, `List ${i}`);
  }
  assert.throws(() => createPyqList(db, 'One Too Many'), PyqListError);
});

test('setQuestionInList and addQuestionsToListBulk maintain newest-first deduped ordering', () => {
  const db = createEmptyDatabase();
  const list = createPyqList(db, 'OS Finals');

  const r1 = setQuestionInList(db, list.id, 'go:1');
  assert.equal(r1?.inList, true);
  const r2 = setQuestionInList(db, list.id, 'go:2');
  assert.equal(r2?.inList, true);
  assert.deepEqual(list.questionIds, ['go:2', 'go:1']);

  const bulk = addQuestionsToListBulk(db, list.id, ['go:3', 'go:2', 'go:4', 'go:3', '']);
  assert.equal(bulk?.addedCount, 2);
  assert.deepEqual(list.questionIds, ['go:3', 'go:4', 'go:2', 'go:1']);

  // Mark one solved and verify summary counts.
  db.pyqAttempts = {
    'go:2': {
      questionId: 'go:2',
      attempts: [],
      solved: true,
      latestCorrect: true,
      totalTimeSeconds: 0,
    },
  };
  const summary = listPyqLists(db)[0];
  assert.equal(summary.questionCount, 4);
  assert.equal(summary.solvedCount, 1);

  // Toggle off removes cleanly.
  const removed = setQuestionInList(db, list.id, 'go:2');
  assert.equal(removed?.inList, false);
  assert.deepEqual(list.questionIds, ['go:3', 'go:4', 'go:1']);
});

test('queryPyqQuestions filters by listId newest-first and enriches listIds', () => {
  const db = createEmptyDatabase();
  const index = makeIndex([
    makeQuestion('go:1', 2020),
    makeQuestion('go:2', 2021),
    makeQuestion('go:3', 2022),
  ]);
  const list = createPyqList(db, 'My Picks');
  setQuestionInList(db, list.id, 'go:1', true);
  setQuestionInList(db, list.id, 'go:3', true);

  const res = queryPyqQuestions(index, db, { listId: list.id });
  assert.equal(res.total, 2);
  assert.deepEqual(
    res.items.map((it) => it.id),
    ['go:3', 'go:1'],
  );
  assert.deepEqual(res.items[0].listIds, [list.id]);

  // Unknown listId returns empty cleanly.
  assert.equal(queryPyqQuestions(index, db, { listId: 'list-missing' }).total, 0);

  // Unfiltered query still attaches listIds.
  const all = queryPyqQuestions(index, db, {});
  assert.deepEqual(all.items.find((x) => x.id === 'go:2')?.listIds, []);
  assert.deepEqual(all.items.find((x) => x.id === 'go:1')?.listIds, [list.id]);
});

test('createCustomMockTest and hydrateTestSession support listId, bookmarkedOnly, preserveOrder, and anti-spoiler', () => {
  const db = createEmptyDatabase();
  const index = makeIndex([
    makeQuestion('go:1', 2020),
    makeQuestion('go:2', 2021),
    makeQuestion('go:3', 2022),
  ]);
  db.pyqBookmarks = ['go:2'];
  const list = createPyqList(db, 'Practice Set');
  setQuestionInList(db, list.id, 'go:1', true);
  setQuestionInList(db, list.id, 'go:3', true);
  setQuestionInList(db, list.id, 'go:2', true);

  const ordered = createCustomMockTest(db, index, {
    count: 10,
    listId: list.id,
    preserveOrder: true,
    untimed: true,
  });
  assert.deepEqual(
    ordered.items.map((i) => i.questionId),
    ['go:2', 'go:3', 'go:1'],
  );

  const hydrated = hydrateTestSession(ordered, index, db);
  assert.equal(hydrated.items[0].bookmarked, true);
  assert.deepEqual(hydrated.items[0].listIds, [list.id]);
  // Anti-spoiler: active tests still strip answerKey, topicHint, and links.
  assert.equal(hydrated.items[0].answerKey, undefined);
  assert.equal(hydrated.items[0].topicHint, undefined);
  assert.equal(hydrated.items[0].links, undefined);

  const bmOnly = createCustomMockTest(db, index, { count: 10, bookmarkedOnly: true });
  assert.deepEqual(
    bmOnly.items.map((i) => i.questionId),
    ['go:2'],
  );
  assert.throws(() => createCustomMockTest(db, index, { count: 5, listId: 'nope' }), /not found/i);
});

test('store loadDatabase sanitizes pyqLists and deduplicates questionIds preserving order', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-pyq-lists-'));
  const prevDir = process.env.GCC_DATA_DIR;
  process.env.GCC_DATA_DIR = tmpDir;
  try {
    const base = createEmptyDatabase();
    fs.writeFileSync(
      path.join(tmpDir, 'db.json'),
      JSON.stringify({
        ...base,
        pyqLists: [
          {
            id: 'list-1',
            name: '  Valid List  ',
            questionIds: ['go:3', 'go:1', 'go:3', '', 123],
            createdAt: '2026-12-30T00:00:00Z',
            updatedAt: 'invalid-date',
          },
          {
            id: 'list-1',
            name: 'Duplicate',
            questionIds: ['go:9'],
            createdAt: '2026-12-30T00:00:00Z',
            updatedAt: '2026-12-30T00:00:00Z',
          },
          {
            id: 'list-bad',
            name: '   ',
            questionIds: [],
            createdAt: '2026-12-30T00:00:00Z',
            updatedAt: '2026-12-30T00:00:00Z',
          },
        ],
      }),
    );
    const store = await import(`../server/store.js?t=${Date.now()}`);
    const loaded = store.loadDatabase();
    assert.equal(loaded.pyqLists?.length, 1);
    assert.equal(loaded.pyqLists?.[0].name, 'Valid List');
    assert.deepEqual(loaded.pyqLists?.[0].questionIds, ['go:3', 'go:1']);
    assert.equal(loaded.pyqLists?.[0].updatedAt, '2026-12-30T00:00:00Z');
  } finally {
    if (prevDir === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = prevDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
