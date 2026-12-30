import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import { computeOverallMastery, computeSubjectMastery } from '../server/services/mastery.js';
import { applyGateGrindSync, previewGateGrindSync } from '../server/services/syncDiff.js';
import { validateGateGrindPayload } from '../server/services/gateGrindPayload.js';
import type { GateGrindSyncPayload, Subject } from '../server/types.js';

function makeSubject(overrides: Partial<Subject> = {}): Subject {
  return {
    id: 'subj-os',
    code: 'OS',
    name: 'Operating Systems',
    order: 1,
    chapters: [],
    dpps: [],
    pyqTarget: 100,
    pyqSolved: 100,
    pyqLogs: [],
    ...overrides,
  };
}

test('Option A accuracy-weighted PYQ mastery is backward compatible and blends accuracy cleanly', () => {
  // No accuracy set -> unchanged (100% volume = 100% PYQ mastery)
  const noAcc = computeSubjectMastery(makeSubject({ pyqAccuracyPct: undefined }));
  assert.equal(noAcc.pyqPct, 100);
  assert.equal(noAcc.pyqEffectivePct, 100);
  assert.equal(noAcc.pyqAccuracyPct, undefined);

  // 100% solved @ 80% accuracy -> 100 * (0.5 + 0.5 * 0.8) = 90%
  const acc80 = computeSubjectMastery(makeSubject({ pyqAccuracyPct: 80 }));
  assert.equal(acc80.pyqPct, 90);
  assert.equal(acc80.pyqEffectivePct, 90);
  assert.equal(acc80.pyqAccuracyPct, 80);

  // 100% solved @ 50% accuracy -> 100 * (0.5 + 0.5 * 0.5) = 75%
  const acc50 = computeSubjectMastery(makeSubject({ pyqAccuracyPct: 50 }));
  assert.equal(acc50.pyqPct, 75);
  assert.equal(acc50.pyqEffectivePct, 75);
  assert.equal(acc50.pyqAccuracyPct, 50);

  // Overall mastery reflects weighted accuracy-adjusted PYQ score across subjects
  const overall = computeOverallMastery([
    makeSubject({ id: 's1', pyqTarget: 100, pyqSolved: 100, pyqAccuracyPct: 80 }),
    makeSubject({ id: 's2', code: 'DBMS', name: 'Database Systems', order: 2, pyqTarget: 100, pyqSolved: 100, pyqAccuracyPct: 50 }),
  ]);
  assert.equal(overall.overallPct, 82.5); // (90 + 75) / 2
});

test('previewGateGrindSync and applyGateGrindSync persist aptitude, lists, tests, progress, checkpoints, and accuracy', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    makeSubject({
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      pyqTarget: 120,
      pyqSolved: 40,
    }),
  ];

  const payload: GateGrindSyncPayload = {
    source: 'gategrind',
    branch: 'CS-IT',
    routesScanned: ['/syllabus', '/papers', '/aptitude', '/lists', '/mocks'],
    progress: {
      branch: 'CS-IT',
      overallPyqSolved: 420,
      overallPyqTotal: 1200,
      syllabusDone: 55,
      syllabusTotal: 90,
      streakDays: 14,
    },
    subjects: [
      {
        name: 'Operating Systems',
        pyqSolved: 60,
        pyqTotal: 150,
        accuracyPercent: 82.4,
        checkpointsDone: 12,
        checkpointsTotal: 18,
        mocksCompleted: 2,
        mocksTotal: 5,
        averageScore: 68.5,
      },
    ],
    aptitude: {
      dailyCompleted: true,
      timedTestsTaken: 4,
      topics: [
        { title: 'Probability & Statistics', weightage: 'High', completed: true, accuracyPercent: 78 },
      ],
    },
    lists: [
      {
        name: 'OS Tricky Questions',
        itemCount: 24,
        url: 'https://thegategrind.online/lists/os-tricky',
      },
    ],
    tests: [
      {
        title: 'OS Subject Test 1',
        kind: 'subject_test',
        score: 21,
        maxScore: 25,
        accuracyPercent: 84,
        status: 'completed',
      },
    ],
  };

  const preview = previewGateGrindSync(db, payload);
  assert.ok(preview.items.some((i) => i.kind === 'pyq' && i.path.includes('PYQs')));
  assert.ok(preview.items.some((i) => i.kind === 'pyq' && i.path.includes('Accuracy')));
  assert.ok(preview.items.some((i) => i.kind === 'progress' && i.path.includes('Checkpoints')));
  assert.ok(preview.items.some((i) => i.kind === 'aptitude'));
  assert.ok(preview.items.some((i) => i.kind === 'list'));
  assert.ok(preview.items.some((i) => i.kind === 'mock'));

  applyGateGrindSync(db, payload, '2026-12-24');

  const os = db.subjects[0];
  assert.equal(os.pyqSolved, 60);
  assert.equal(os.pyqTarget, 150);
  assert.equal(os.pyqAccuracyPct, 82.4);
  assert.deepEqual(os.syllabusCheckpoints, { done: 12, total: 18 });
  assert.equal(os.mockStats?.completed, 2);

  assert.ok(db.gateGrindSnapshot);
  assert.equal(db.gateGrindSnapshot.branch, 'CS-IT');
  assert.equal(db.gateGrindSnapshot.overallPyqSolved, 420);
  assert.equal(db.gateGrindSnapshot.aptitude.dailyCompleted, true);
  assert.equal(db.gateGrindSnapshot.aptitude.timedTestsTaken, 4);
  assert.equal(db.gateGrindSnapshot.lists.length, 1);
  assert.equal(db.gateGrindSnapshot.lists[0].subjectId, 'subj-os'); // auto-matched
  assert.equal(db.gateGrindSnapshot.lists[0].showOnPass, '2plus'); // default pass rule
  assert.equal(db.gateGrindSnapshot.tests.length, 1);
  assert.equal(db.gateGrindSnapshot.tests[0].subjectId, 'subj-os');
});

test('rescanning saved lists preserves user-pinned subjectId and showOnPass overrides, and partial scans keep existing lists', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    makeSubject({ id: 'subj-os', code: 'OS', name: 'Operating Systems' }),
    makeSubject({ id: 'subj-dbms', code: 'DBMS', name: 'Database Systems', order: 2 }),
  ];

  // Initial sync auto-matches OS list
  applyGateGrindSync(
    db,
    {
      subjects: [],
      lists: [{ id: 'list-1', name: 'OS Tricky Questions', itemCount: 10 }],
    },
    '2026-12-24',
  );

  // User manually pins to DBMS on 3rd+ pass
  const list = db.gateGrindSnapshot!.lists[0];
  list.subjectId = 'subj-dbms';
  list.subjectName = 'Database Systems';
  list.showOnPass = '3plus';

  // Rescan with updated item count -> overrides must survive
  applyGateGrindSync(
    db,
    {
      subjects: [],
      lists: [{ id: 'list-1', name: 'OS Tricky Questions', itemCount: 18, url: 'https://thegategrind.online/lists/1' }],
    },
    '2026-12-25',
  );

  assert.equal(db.gateGrindSnapshot!.lists.length, 1);
  assert.equal(db.gateGrindSnapshot!.lists[0].itemCount, 18);
  assert.equal(db.gateGrindSnapshot!.lists[0].subjectId, 'subj-dbms');
  assert.equal(db.gateGrindSnapshot!.lists[0].subjectName, 'Database Systems');
  assert.equal(db.gateGrindSnapshot!.lists[0].showOnPass, '3plus');

  // Partial scan without lists must NOT wipe existing lists
  applyGateGrindSync(
    db,
    {
      routesScanned: ['/aptitude'],
      subjects: [],
      aptitude: { dailyCompleted: true, timedTestsTaken: 2, topics: [] },
    },
    '2026-12-26',
  );

  assert.equal(db.gateGrindSnapshot!.lists.length, 1);
  assert.equal(db.gateGrindSnapshot!.lists[0].subjectId, 'subj-dbms');
});

test('applyGateGrindSync uses monotonic max() by default and allows overwrite when overwritePyqSolved is true', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    makeSubject({
      id: 'subj-os',
      code: 'OS',
      name: 'Operating Systems',
      pyqSolved: 80,
      pyqTarget: 120,
    }),
  ];

  // Default monotonic max() ignores lower incoming count
  applyGateGrindSync(
    db,
    {
      subjects: [{ name: 'Operating Systems', pyqSolved: 55 }],
    },
    '2026-12-24',
  );
  assert.equal(db.subjects[0].pyqSolved, 80);

  // Explicit overwrite allows lower exact count
  applyGateGrindSync(
    db,
    {
      subjects: [{ name: 'Operating Systems', pyqSolved: 55 }],
    },
    '2026-12-24',
    { overwritePyqSolved: true },
  );
  assert.equal(db.subjects[0].pyqSolved, 55);
});

test('validateGateGrindPayload rejects credential-shaped data and sanitizes API payloads', () => {
  const base = {
    source: 'thegategrind.online',
    capturedAt: '2026-12-24T05:00:00.000Z',
    strategy: 'api-v1',
    apiVersion: 1,
    branches: ['Computer Science'],
    branch: 'Computer Science',
    routesScanned: ['/api/auth/me'],
    progress: {
      branch: 'Computer Science',
      overallPyqSolved: 5,
      overallPyqTotal: 1694,
      syllabusDone: 0,
      syllabusTotal: 61,
      streakDays: 0,
      bestStreakDays: 7,
      accuracyPercent: 80.8,
      totalAttempts: 182,
      correctAttempts: 147,
    },
    subjects: [
      {
        name: 'Algorithms',
        pyqSolved: 5,
        pyqTarget: 174,
        pyqTotal: 174,
        accuracyPercent: 80,
        checkpointsDone: 0,
        checkpointsTotal: 7,
        note: 'Computer Science',
      },
    ],
    aptitude: {
      dailyCompleted: false,
      timedTestsTaken: 17,
      topics: [{ title: 'Grammar', weightage: '5/5 answered', completed: true, attempts: 5, accuracyPercent: 80 }],
    },
    lists: [],
    tests: [
      {
        attemptId: 'a1',
        title: 'Checkpoint · Basics',
        kind: 'checkpoint',
        subjectName: 'Algorithms',
        score: 5,
        maxScore: 24,
        status: 'completed',
        dateHint: '2026-12-20',
      },
    ],
    warnings: [],
  };

  const ok = validateGateGrindPayload(base);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.apiMode, true);
    assert.equal(ok.payload.subjects[0].pyqTarget, 174);
    assert.equal(ok.payload.tests?.[0].kind, 'checkpoint');
  }

  const withToken = { ...base, token: 'should-never-be-accepted' };
  const tokenResult = validateGateGrindPayload(withToken);
  assert.equal(tokenResult.ok, false);
  if (!tokenResult.ok) assert.match(tokenResult.error, /forbidden credential/i);

  const withJwtValue = {
    ...base,
    warnings: ['eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiI2NzYifQ.signature'],
  };
  const jwtResult = validateGateGrindPayload(withJwtValue);
  assert.equal(jwtResult.ok, false);
  if (!jwtResult.ok) assert.match(jwtResult.error, /credential-shaped/i);

  const badTotal = validateGateGrindPayload({
    ...base,
    subjects: [{ name: 'Algorithms', pyqSolved: 5, pyqTotal: 0 }],
  });
  assert.equal(badTotal.ok, false);
  if (!badTotal.ok) assert.match(badTotal.error, /pyqTotal/);

  const badUrl = validateGateGrindPayload({
    ...base,
    lists: [{ id: 'x', name: 'Bad', url: 'https://evil.example/lists/x' }],
  });
  assert.equal(badUrl.ok, false);
  if (!badUrl.ok) assert.match(badUrl.error, /thegategrind\.online/);
});

test('validateGateGrindPayload keeps legacy non-API payloads backward compatible', () => {
  const result = validateGateGrindPayload({
    source: 'gategrind',
    branch: 'CS-IT',
    routesScanned: ['/syllabus'],
    subjects: [{ name: 'Operating Systems', pyqSolved: 40, pyqTotal: 150 }],
    progress: { overallPyqSolved: 420, overallPyqTotal: 1200 },
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.apiMode, false);
    assert.equal(result.payload.subjects[0].pyqSolved, 40);
    assert.equal(result.payload.branch, 'CS-IT');
  }
});

test('API-mode sync authoritatively replaces stale snapshot sections, corrects subject targets, and preserves list pins', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
    makeSubject({
      id: 'subj-algo',
      code: 'ALGO',
      name: 'Algorithms',
      pyqSolved: 99,
      pyqTarget: 100,
      pyqAccuracyPct: 12,
    }),
  ];
  // Polluted legacy snapshot from the old DOM scraper.
  db.gateGrindSnapshot = {
    branch: 'CS-IT',
    overallPyqSolved: 999,
    overallPyqTotal: 1000,
    capturedAt: '2026-12-01T00:00:00.000Z',
    routesScanned: ['/syllabus', '/papers', '/mocks'],
    aptitude: {
      dailyCompleted: true,
      timedTestsTaken: 99,
      topics: [{ title: "Today's test", weightage: '12 marks' }],
    },
    lists: [
      {
        id: '55',
        name: 'Graphs Tricky',
        itemCount: 2,
        subjectId: 'subj-algo',
        subjectName: 'Algorithms',
        showOnPass: '3plus',
      },
      {
        id: 'stale-list',
        name: 'Stale List',
        itemCount: 10,
        showOnPass: '2plus',
      },
    ],
    tests: [
      {
        title: 'A full paperRegular mock testA full GATE paper...',
        kind: 'regular_mock',
        status: 'not_started',
      },
    ],
  };

  const apiPayload: GateGrindSyncPayload = {
    source: 'thegategrind.online',
    capturedAt: '2026-12-24T06:00:00.000Z',
    strategy: 'api-v1',
    apiVersion: 1,
    branches: ['Computer Science'],
    branch: 'Computer Science',
    routesScanned: ['/api/auth/me', '/api/subjects'],
    progress: {
      branch: 'Computer Science',
      overallPyqSolved: 5,
      overallPyqTotal: 1694,
      syllabusDone: 0,
      syllabusTotal: 61,
      streakDays: 0,
      bestStreakDays: 7,
      accuracyPercent: 80.8,
      totalAttempts: 182,
      correctAttempts: 147,
    },
    subjects: [
      {
        name: 'Algorithms',
        pyqSolved: 5,
        pyqTarget: 174,
        pyqTotal: 174,
        accuracyPercent: 80,
        checkpointsDone: 0,
        checkpointsTotal: 7,
      },
    ],
    aptitude: {
      dailyCompleted: false,
      timedTestsTaken: 17,
      topics: [{ title: 'Grammar', weightage: '5/5 answered', completed: true, accuracyPercent: 80 }],
    },
    lists: [
      {
        id: '55',
        name: 'Graphs Tricky',
        itemCount: 4,
        url: 'https://thegategrind.online/lists/55',
      },
    ],
    tests: [
      {
        attemptId: 'a1',
        title: 'Checkpoint · Basics',
        kind: 'checkpoint',
        subjectName: 'Algorithms',
        score: 5,
        maxScore: 24,
        status: 'completed',
      },
      {
        attemptId: 'a2',
        title: 'Algorithms Test 1',
        kind: 'subject_test',
        subjectName: 'Algorithms',
        score: 20,
        maxScore: 25,
        status: 'completed',
      },
    ],
  };

  const validated = validateGateGrindPayload(apiPayload);
  assert.equal(validated.ok, true);
  if (!validated.ok) return;

  const preview = previewGateGrindSync(db, validated.payload);
  assert.equal(preview.apiMode, true);
  const pyqItem = preview.items.find((i) => i.kind === 'pyq' && i.path.includes('PYQs'));
  assert.ok(pyqItem);
  assert.match(pyqItem.summary, /99\/100 -> 5\/174/);

  applyGateGrindSync(db, validated.payload, '2026-12-24');

  const algo = db.subjects[0];
  assert.equal(algo.pyqSolved, 5); // authoritative exact overwrite (not monotonic max)
  assert.equal(algo.pyqTarget, 174); // real syllabus total replaces arbitrary 100
  assert.equal(algo.pyqAccuracyPct, 80);
  assert.deepEqual(algo.syllabusCheckpoints, { done: 0, total: 7 });

  const snap = db.gateGrindSnapshot!;
  assert.equal(snap.branch, 'Computer Science');
  assert.equal(snap.overallPyqSolved, 5);
  assert.equal(snap.overallPyqTotal, 1694);
  assert.equal(snap.bestStreakDays, 7);
  assert.equal(snap.accuracyPercent, 80.8);
  assert.equal(snap.apiVersion, 1);
  assert.deepEqual(snap.routesScanned, ['/api/auth/me', '/api/subjects']);
  assert.equal(snap.aptitude.dailyCompleted, false);
  assert.equal(snap.aptitude.timedTestsTaken, 17);
  assert.deepEqual(snap.aptitude.topics.map((t) => t.title), ['Grammar']);

  // Stale list removed; surviving list keeps user pin + pass rule with updated count.
  assert.equal(snap.lists.length, 1);
  assert.equal(snap.lists[0].id, '55');
  assert.equal(snap.lists[0].itemCount, 4);
  assert.equal(snap.lists[0].subjectId, 'subj-algo');
  assert.equal(snap.lists[0].showOnPass, '3plus');

  // Stale garbage test replaced by authoritative current tests, mapped to subject.
  assert.equal(snap.tests.length, 2);
  assert.ok(snap.tests.some((t) => t.kind === 'checkpoint' && t.subjectId === 'subj-algo'));
  assert.ok(snap.tests.some((t) => t.kind === 'subject_test' && t.subjectId === 'subj-algo' && t.score === 20));
  assert.ok(!snap.tests.some((t) => t.title.includes('A full paper')));
});

test('validateGateGrindPayload strips URL credentials and matches syncDiff pyqTotal precedence', () => {
  const validated = validateGateGrindPayload({
    source: 'thegategrind.online',
    strategy: 'api-v1',
    apiVersion: 1,
    progress: { overallPyqSolved: 80, overallPyqTotal: 100 },
    subjects: [
      { name: 'Algorithms', pyqSolved: 80, pyqTarget: 50, pyqTotal: 100 },
      { name: 'Operating Systems', pyqSolved: 5, pyqTarget: 0, pyqTotal: 120 },
    ],
    aptitude: { topics: [] },
    lists: [
      {
        id: 'cred-list',
        name: 'Cred Test',
        url: 'https://user:secret@thegategrind.online/lists/1?token=abc#frag',
      },
    ],
    tests: [],
  });

  assert.equal(validated.ok, true);
  if (!validated.ok) return;

  assert.equal(validated.payload.lists?.[0].url, 'https://thegategrind.online/lists/1');

  const db = createEmptyDatabase('+0530');
  const preview = previewGateGrindSync(db, validated.payload);
  const algoPreview = preview.items.find((i) => i.subjectName === 'Algorithms');
  assert.equal(algoPreview?.after?.pyqTarget, 100);

  applyGateGrindSync(db, validated.payload, '2026-12-30');
  const algo = db.subjects.find((s) => s.name === 'Algorithms')!;
  const os = db.subjects.find((s) => s.name === 'Operating Systems')!;
  assert.equal(algo.pyqSolved, 80);
  assert.equal(algo.pyqTarget, 100);
  assert.equal(os.pyqSolved, 5);
  assert.equal(os.pyqTarget, 120);
  assert.equal(db.gateGrindSnapshot?.lists[0].url, 'https://thegategrind.online/lists/1');

  // Re-applying update also honors pyqTotal over a stale lower pyqTarget.
  applyGateGrindSync(
    db,
    {
      source: 'thegategrind.online',
      strategy: 'api-v1',
      apiVersion: 1,
      subjects: [{ name: 'Algorithms', pyqSolved: 85, pyqTarget: 40, pyqTotal: 110 }],
    },
    '2026-12-30',
  );
  assert.equal(algo.pyqSolved, 85);
  assert.equal(algo.pyqTarget, 110);
});
