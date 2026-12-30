import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSubject, resolveSubjectFromTagsOrTitle } from '../server/services/subjectMatch.js';
import { parsePastedText } from '../server/services/textParser.js';
import { applyGateGrindSync, isGateGrindSyncNoOp } from '../server/services/syncDiff.js';
import { createEmptyDatabase } from '../server/store.js';

test('subjectMatch matches tags and canonical subject names/codes case-insensitively', () => {
  const subjects = [
    {
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      order: 1,
      chapters: [],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    },
    {
      id: 'subj-dbms',
      code: 'DBMS',
      name: 'Database Management Systems',
      order: 2,
      chapters: [],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    },
  ];

  assert.equal(resolveSubject('os morning sprint', subjects)?.subject.id, 'subj-os');
  assert.equal(resolveSubject('DBMS Lab 02', subjects)?.subject.id, 'subj-dbms');
  assert.equal(resolveSubjectFromTagsOrTitle(['#DBMS'], 'random focus', subjects)?.subject.id, 'subj-dbms');
  assert.equal(resolveSubject('[OS] Deadlocks', subjects)?.subject.id, 'subj-os');
});

test('textParser extracts GATE Grind PYQ rows and warns on unrecognized lines', () => {
  const parsed = parsePastedText(
    [
      'Subject: Operating Systems',
      'OS: 42/120 PYQs',
      'C: 42/120',
      'DBMS, 45, 150',
      'Algorithms | 30 / 140',
      'GATE 2026 OS: 42 PYQs',
      'OS: 42 of 120 PYQs',
      'CN PYQs: 18',
      '2026 COA: 15/90 PYQs',
      'I should practice PYQs in 2026',
      'unrecognized free text line',
    ].join('\n'),
  );

  assert.equal(parsed.detectedKind, 'gategrind');
  assert.equal(parsed.subjectName, 'Operating Systems');
  assert.equal(parsed.pyqEntries.length, 8);
  assert.deepEqual(parsed.pyqEntries[0], { name: 'OS', pyqSolved: 42, pyqTarget: 120 });
  assert.deepEqual(parsed.pyqEntries[1], { name: 'C', pyqSolved: 42, pyqTarget: 120 });
  assert.deepEqual(parsed.pyqEntries[2], { name: 'DBMS', pyqSolved: 45, pyqTarget: 150 });
  assert.deepEqual(parsed.pyqEntries[3], { name: 'Algorithms', pyqSolved: 30, pyqTarget: 140 });
  assert.deepEqual(parsed.pyqEntries[4], { name: 'GATE 2026 OS', pyqSolved: 42 });
  assert.deepEqual(parsed.pyqEntries[5], { name: 'OS', pyqSolved: 42, pyqTarget: 120 });
  assert.deepEqual(parsed.pyqEntries[6], { name: 'CN', pyqSolved: 18 });
  assert.deepEqual(parsed.pyqEntries[7], { name: '2026 COA', pyqSolved: 15, pyqTarget: 90 });
  assert.equal(parsed.warnings.length, 2);
  assert.match(parsed.warnings[0], /2026/);
  assert.match(parsed.warnings[1], /unrecognized/i);
});

test('legacy GATE Grind sync deduplicates existing tests carrying attemptId', () => {
  const db = createEmptyDatabase('+0530');
  db.gateGrindSnapshot = {
    capturedAt: '2026-12-20T00:00:00.000Z',
    routesScanned: [],
    aptitude: { topics: [] },
    lists: [],
    tests: [
      {
        attemptId: 'att-42',
        title: 'OS Subject Test 1',
        kind: 'subject_test',
        score: 70,
        maxScore: 100,
        status: 'completed',
      },
    ],
  };

  applyGateGrindSync(
    db,
    {
      subjects: [],
      tests: [
        {
          attemptId: 'att-42',
          title: 'OS Subject Test 1',
          kind: 'subject_test',
          score: 75,
          maxScore: 100,
          status: 'completed',
        },
      ],
    },
    '2026-12-25',
  );

  assert.equal(db.gateGrindSnapshot.tests.length, 1);
  assert.equal(db.gateGrindSnapshot.tests[0].score, 75);
});

test('isGateGrindSyncNoOp ignores aptitude topic key and array ordering', () => {
  const db = createEmptyDatabase('+0530');
  db.gateGrindSnapshot = {
    apiVersion: 1,
    capturedAt: '2026-12-20T00:00:00.000Z',
    routesScanned: [],
    aptitude: {
      dailyCompleted: false,
      timedTestsTaken: 2,
      topics: [
        { title: 'Verbal', attempts: 5, completed: true, accuracyPercent: 80 },
        { title: 'Quant', attempts: 10, completed: false, accuracyPercent: 60 },
      ],
    },
    lists: [],
    tests: [],
  };

  assert.equal(
    isGateGrindSyncNoOp(db, {
      strategy: 'api-v1',
      apiVersion: 1,
      subjects: [],
      aptitude: {
        timedTestsTaken: 2,
        dailyCompleted: false,
        topics: [
          { accuracyPercent: 60, completed: false, attempts: 10, title: 'Quant' },
          { accuracyPercent: 80, completed: true, attempts: 5, title: 'Verbal' },
        ],
      },
      lists: [],
      tests: [],
    }),
    true,
  );
});

test('isGateGrindSyncNoOp ignores test array and questionDetails ordering', () => {
  const db = createEmptyDatabase('+0530');
  db.gateGrindSnapshot = {
    apiVersion: 1,
    capturedAt: '2026-12-20T00:00:00.000Z',
    routesScanned: [],
    aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
    lists: [],
    tests: [
      {
        attemptId: 'att-1',
        kind: 'subject_test',
        title: 'OS Test',
        score: 40,
        maxScore: 50,
        status: 'completed',
        questionDetails: [
          { questionRef: 'Q1', status: 'correct', marks: 1 },
          { questionRef: 'Q2', status: 'wrong', marks: 2 },
        ],
      },
      {
        attemptId: 'att-2',
        kind: 'regular_mock',
        title: 'Full Mock 1',
        score: 60,
        maxScore: 100,
        status: 'completed',
      },
    ],
  };

  assert.equal(
    isGateGrindSyncNoOp(db, {
      strategy: 'api-v1',
      apiVersion: 1,
      subjects: [],
      aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
      lists: [],
      tests: [
        {
          attemptId: 'att-2',
          kind: 'regular_mock',
          title: 'Full Mock 1',
          score: 60,
          maxScore: 100,
          status: 'completed',
        },
        {
          attemptId: 'att-1',
          kind: 'subject_test',
          title: 'OS Test',
          score: 40,
          maxScore: 50,
          status: 'completed',
          questionDetails: [
            { marks: 2, status: 'wrong', questionRef: 'Q2' },
            { marks: 1, status: 'correct', questionRef: 'Q1' },
          ],
        },
      ],
    }),
    true,
  );
});

test('isGateGrindSyncNoOp ignores saved list ordering in API mode', () => {
  const db = createEmptyDatabase('+0530');
  db.gateGrindSnapshot = {
    apiVersion: 1,
    capturedAt: '2026-12-20T00:00:00.000Z',
    routesScanned: [],
    aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
    lists: [
      { id: 'list-a', name: 'Alpha', itemCount: 3, url: 'https://thegategrind.online/lists/list-a', showOnPass: '2plus' },
      { id: 'list-b', name: 'Beta', itemCount: 5, url: 'https://thegategrind.online/lists/list-b', showOnPass: '2plus' },
    ],
    tests: [],
  };

  assert.equal(
    isGateGrindSyncNoOp(db, {
      strategy: 'api-v1',
      apiVersion: 1,
      subjects: [],
      aptitude: { dailyCompleted: false, timedTestsTaken: 0, topics: [] },
      lists: [
        { id: 'list-b', name: 'Beta', itemCount: 5, url: 'https://thegategrind.online/lists/list-b' },
        { id: 'list-a', name: 'Alpha', itemCount: 3, url: 'https://thegategrind.online/lists/list-a' },
      ],
      tests: [],
    }),
    true,
  );
});
