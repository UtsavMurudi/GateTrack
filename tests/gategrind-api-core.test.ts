import assert from 'node:assert/strict';
import test from 'node:test';
import { gateGrindApiCore } from '../server/services/gateGrindApiCore.js';
import { validateGateGrindPayload } from '../server/services/gateGrindPayload.js';

interface Capture {
  urls: string[];
  authHeaders: string[];
  subjectTestResultsBody: unknown;
}

function jsonResponse(status: number, data: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (data === undefined ? '' : JSON.stringify(data)),
  };
}

function createMockEnv() {
  const capture: Capture = {
    urls: [],
    authHeaders: [],
    subjectTestResultsBody: null,
  };
  const storage: Record<string, string> = {
    'pyq-gate-token': 'secret-token-value',
    'pyq-gate-subject-done:676': JSON.stringify({
      'cs-algo-test-1': { score: 18, max: 25, at: 1766000000000 },
    }),
  };
  const branchNames: Record<string, string> = {
    CS: 'Computer Science (Dynamic)',
    DA: 'Data Science & AI (Dynamic)',
  };
  const fetchMock = async (url: string, opts: { headers?: Record<string, string>; method?: string; body?: string } = {}) => {
    capture.urls.push(url);
    if (opts.headers && opts.headers.Authorization) {
      capture.authHeaders.push(opts.headers.Authorization);
    }
    const decoded = decodeURIComponent(url);
    if (url.endsWith('/api/auth/me')) {
      return jsonResponse(200, { id: 676, displayId: 'tester', targetPapers: ['CS', 'DA'] });
    }
    if (url.endsWith('/api/users/me/stats')) {
      return jsonResponse(200, { accuracyPercent: 80.77, totalAttempts: 3, correctAttempts: 2 });
    }
    if (url.endsWith('/api/users/me/activity')) {
      return jsonResponse(200, { currentStreak: 2, longestStreak: 5 });
    }
    if (url.includes('/api/users/me/attempts')) {
      return jsonResponse(200, {
        content: [
          { questionId: 1, subjectId: 10, isCorrect: false, attemptedAt: '2026-12-10T10:00:00Z' },
          { questionId: 1, subjectId: 10, isCorrect: true, attemptedAt: '2026-12-11T10:00:00Z' },
          { questionId: 2, subjectId: 10, isCorrect: false, attemptedAt: '2026-12-12T10:00:00Z' },
          { questionId: 9, subjectId: 11, isCorrect: true, attemptedAt: '2026-12-12T10:00:00Z' },
        ],
        last: true,
      });
    }
    if (url.endsWith('/api/subjects')) {
      return jsonResponse(200, [
        { id: 10, name: 'Algorithms', retired: false },
        { id: 11, name: 'Retired Subject', retired: true },
        { id: 20, name: 'Linear Algebra', retired: false },
      ]);
    }
    if (url.endsWith('/api/aptitude/attempts')) {
      return jsonResponse(200, {
        total: 3,
        attempts: [
          { id: 1, kind: 'DAILY', date: '2026-12-14' },
          { id: 2, kind: 'RANDOM', date: '2026-12-15' },
          { id: 3, kind: 'PRACTICE', date: '2026-12-16' },
        ],
        topics: [{ topic: 'Grammar', answered: 5, correct: 4, questions: 5 }],
      });
    }
    if (url.endsWith('/api/aptitude/daily')) {
      return jsonResponse(200, {
        date: '2026-12-24',
        today: null,
        week: [{ date: '2026-12-24', done: false }],
      });
    }
    if (url.endsWith('/api/lists')) {
      return jsonResponse(200, [
        {
          id: 55,
          name: 'Graphs Tricky',
          questionIds: [1, 2, 3],
          updatedAt: '2026-12-20T00:00:00Z',
        },
      ]);
    }
    if (url.endsWith('/api/checkpoints/me')) {
      return jsonResponse(200, [
        { topicId: 100, attempts: 1, bestScore: 5, maxScore: 24, passed: false },
      ]);
    }
    if (url.endsWith('/api/exams')) {
      return jsonResponse(200, [
        { branch: branchNames.CS, branchCode: 'CS' },
        { branch: branchNames.DA, branchCode: 'DA' },
      ]);
    }
    if (url.includes('/api/syllabus?branch=')) {
      if (decoded.includes(branchNames.CS)) {
        return jsonResponse(200, {
          branch: branchNames.CS,
          subjects: [
            {
              id: 10,
              name: 'Algorithms',
              weight: 10,
              topics: [
                { id: 100, name: 'Basics', questionCount: 10 },
                { id: 101, name: 'Graphs', questionCount: 20 },
              ],
              checkpoints: [
                { topicId: 100, maxScore: 24 },
                { topicId: 101, maxScore: 24 },
              ],
            },
            {
              id: 11,
              name: 'Retired Subject',
              weight: 0,
              topics: [{ id: 110, name: 'Old', questionCount: 50 }],
              checkpoints: [],
            },
          ],
        });
      }
      return jsonResponse(200, {
        branch: branchNames.DA,
        subjects: [
          {
            id: 20,
            name: 'Linear Algebra',
            weight: 10,
            topics: [{ id: 200, name: 'Matrices', questionCount: 19 }],
            checkpoints: [{ topicId: 200, maxScore: 20 }],
          },
        ],
      });
    }
    if (url.includes('/api/users/me/statistics/tests')) {
      return jsonResponse(200, [
        {
          attempt_id: 'a1',
          test_id: '100',
          kind: 'CHECKPOINT',
          score: 5,
          max_score: 24,
          created_at: '2026-12-20T10:00:00Z',
          statistics: null,
        },
        {
          attempt_id: 'a2',
          test_id: 'cs-algo-test-1',
          kind: 'SUBJECT_TEST',
          score: 18,
          max_score: 25,
          created_at: '2026-12-21T10:00:00Z',
          statistics: null,
        },
        {
          attempt_id: 'a3',
          test_id: '2026-12-14',
          kind: 'APTITUDE_DAILY',
          score: 3.67,
          max_score: 12,
          created_at: '2026-12-14T10:00:00Z',
          statistics: null,
        },
      ]);
    }
    if (url.endsWith('/subject-tests/catalog.json')) {
      return jsonResponse(200, {
        subjects: [
          {
            branch: 'CS',
            subject: 'Algorithms',
            tests: [
              { id: 'cs-algo-test-1', title: 'Algorithms Test 1', marks: 25 },
              { id: 'cs-algo-test-2', title: 'Algorithms Test 2', marks: 20 },
            ],
          },
        ],
      });
    }
    if (url.endsWith('/api/subject-tests/results')) {
      capture.subjectTestResultsBody = JSON.parse(opts.body || '{}');
      return jsonResponse(200, {
        results: {
          'cs-algo-test-1': { score: 20, max: 25, at: 1766000000000 },
          'cs-algo-test-2': { score: 12, max: 20, at: 1766000000000 },
        },
      });
    }
    if (url.includes('/api/mocks?branch=')) {
      return jsonResponse(200, []);
    }
    return jsonResponse(404, { error: `unmocked ${url}` });
  };

  const env = {
    location: {
      hostname: 'thegategrind.online',
      origin: 'https://thegategrind.online',
      href: 'https://thegategrind.online/profile#progress',
    },
    document: { title: 'Profile · The GATE Grind' },
    localStorage: {
      getItem: (key: string) => (key in storage ? storage[key] : null),
    },
    fetch: fetchMock,
  };
  return { env, capture, branchNames };
}

test('gateGrindApiCore extracts normalized authenticated API progress and never includes the token', async () => {
  const { env, capture, branchNames } = createMockEnv();
  const payload = await gateGrindApiCore(env as never);

  assert.equal(payload.source, 'thegategrind.online');
  assert.equal(payload.strategy, 'api-v1');
  assert.equal(payload.apiVersion, 1);
  assert.equal(payload.branch, `${branchNames.CS} + ${branchNames.DA}`);
  assert.deepEqual(payload.branches, [branchNames.CS, branchNames.DA]);

  // Dynamic branch names were used for the syllabus API calls.
  assert.ok(
    capture.urls.some((u) => decodeURIComponent(u).includes(`/api/syllabus?branch=${branchNames.CS}`)),
  );
  assert.ok(
    capture.urls.some((u) => decodeURIComponent(u).includes(`/api/syllabus?branch=${branchNames.DA}`)),
  );

  // Subject totals use real syllabus question counts; retired subjects excluded.
  assert.equal(payload.subjects.length, 2);
  const algo = payload.subjects.find((s) => s.name === 'Algorithms');
  assert.ok(algo);
  assert.equal(algo.pyqTotal, 30);
  assert.equal(algo.pyqTarget, 30);
  assert.equal(algo.pyqSolved, 2); // latest unique questions (q1 & q2), retired subject attempt ignored
  assert.equal(algo.accuracyPercent, 50); // q1 latest correct, q2 wrong
  assert.equal(algo.checkpointsDone, 0);
  assert.equal(algo.checkpointsTotal, 2);

  const la = payload.subjects.find((s) => s.name === 'Linear Algebra');
  assert.ok(la);
  assert.equal(la.pyqTotal, 19);
  assert.equal(la.checkpointsTotal, 1);

  assert.equal(payload.progress.overallPyqSolved, 2);
  assert.equal(payload.progress.overallPyqTotal, 49);
  assert.equal(payload.progress.syllabusDone, 0);
  assert.equal(payload.progress.syllabusTotal, 3);
  assert.equal(payload.progress.streakDays, 2);
  assert.equal(payload.progress.bestStreakDays, 5);
  assert.equal(payload.progress.accuracyPercent, 80.8);
  assert.equal(payload.progress.totalAttempts, 3);
  assert.equal(payload.progress.correctAttempts, 2);

  assert.equal(payload.aptitude.dailyCompleted, false);
  assert.equal(payload.aptitude.timedTestsTaken, 3); // Includes DAILY, RANDOM & PRACTICE attempts
  assert.equal(payload.aptitude.topics.length, 1);
  assert.equal(payload.aptitude.topics[0].title, 'Grammar');
  assert.equal(payload.aptitude.topics[0].accuracyPercent, 80);

  assert.equal(payload.lists.length, 1);
  assert.equal(payload.lists[0].id, '55');
  assert.equal(payload.lists[0].name, 'Graphs Tricky');
  assert.equal(payload.lists[0].itemCount, 3);
  assert.equal(payload.lists[0].url, 'https://thegategrind.online/lists/55');

  // Local subject-test result was submitted to the server for merging. The statistics
  // feed wins when the same test is already there; results-only entries are added once.
  assert.deepEqual(capture.subjectTestResultsBody, {
    results: [{ id: 'cs-algo-test-1', score: 18, max: 25 }],
  });
  const subjectTest = payload.tests.find(
    (t) => t.kind === 'subject_test' && t.title === 'Algorithms Test 1',
  );
  assert.ok(subjectTest);
  assert.equal(subjectTest.score, 18);
  assert.equal(subjectTest.maxScore, 25);
  assert.equal(subjectTest.subjectName, 'Algorithms');

  const subjectTest2 = payload.tests.filter(
    (t) => t.kind === 'subject_test' && t.title === 'Algorithms Test 2',
  );
  assert.equal(subjectTest2.length, 1);
  assert.equal(subjectTest2[0].score, 12);
  assert.equal(subjectTest2[0].maxScore, 20);
  assert.equal(subjectTest2[0].subjectName, 'Algorithms');

  const checkpoint = payload.tests.find((t) => t.kind === 'checkpoint');
  assert.ok(checkpoint);
  assert.equal(checkpoint.title, 'Checkpoint · Basics');
  assert.equal(checkpoint.subjectName, 'Algorithms');
  assert.equal(checkpoint.maxScore, 24);

  assert.ok(payload.tests.some((t) => t.kind === 'aptitude_daily'));

  // Token is used only in Authorization headers, never in the returned payload.
  assert.ok(capture.authHeaders.length > 0);
  assert.ok(capture.authHeaders.every((h) => h === 'Bearer secret-token-value'));
  const serialized = JSON.stringify(payload);
  assert.ok(!serialized.includes('secret-token-value'));
  assert.ok(!serialized.includes('pyq-gate-token'));
  assert.ok(!serialized.includes('"token"'));

  // The normalized payload passes strict server validation in authenticated API mode.
  const validated = validateGateGrindPayload(payload);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.apiMode, true);
    assert.deepEqual(validated.payload.subjects, payload.subjects);
  }
});

test('gateGrindApiCore includes Daily Aptitude tests, question IDs, and daily completion alongside regular General Aptitude', async () => {
  const { env, capture } = createMockEnv();
  const baseFetch = env.fetch;

  env.fetch = async (url: string, opts?: { headers?: Record<string, string>; method?: string; body?: string }) => {
    capture.urls.push(url);
    const decoded = decodeURIComponent(url);
    if (decoded.endsWith('/api/syllabus?branch=Aptitude')) {
      return jsonResponse(200, {
        branch: 'Aptitude',
        subjects: [
          {
            id: 1100,
            name: 'General Aptitude',
            weight: 15,
            topics: [{ id: 424, name: 'Grammar', questionCount: 100 }],
            checkpoints: [{ topicId: 424, maxScore: 16 }],
          },
        ],
      });
    }
    if (url.endsWith('/api/subjects')) {
      return jsonResponse(200, [
        { id: 10, name: 'Algorithms', retired: false },
        { id: 11, name: 'Retired Subject', retired: true },
        { id: 20, name: 'Linear Algebra', retired: false },
        { id: 1100, name: 'General Aptitude', retired: false },
      ]);
    }
    if (url.includes('/api/users/me/attempts')) {
      return jsonResponse(200, {
        content: [
          { questionId: 1, subjectId: 10, isCorrect: true, attemptedAt: '2026-12-11T10:00:00Z' },
          { questionId: 500, subjectId: 1100, isCorrect: false, attemptedAt: '2026-12-10T10:00:00Z' },
          { questionId: 500, subjectId: 1100, isCorrect: true, attemptedAt: '2026-12-11T10:00:00Z' },
          { questionId: 501, subjectId: 1100, isCorrect: false, attemptedAt: '2026-12-12T10:00:00Z' },
          { questionId: 5994, subjectId: 1100, isCorrect: true, attemptedAt: '2026-11-05T18:53:24Z' },
        ],
        last: true,
      });
    }
    if (url.includes('/api/users/me/statistics/tests')) {
      return jsonResponse(200, [
        {
          attempt_id: 'daily-ist-edge',
          test_id: '2026-11-06',
          kind: 'APTITUDE_DAILY',
          score: 7.67,
          max_score: 12,
          created_at: '2026-11-05T18:53:24.788+00:00',
          statistics: JSON.stringify({
            questions: [
              { id: 5994, ref: '5994', score: 1, correct: true, seconds: 16, answered: true },
              { id: 1234, ref: '1234', score: -0.33, correct: false, seconds: 9, answered: true },
              { id: 7777, ref: '7777', score: 0, correct: false, seconds: 4, answered: false },
            ],
          }),
        },
        {
          attempt_id: 'timed-apt-1',
          test_id: 'apt-rand-1',
          kind: 'APTITUDE_RANDOM',
          score: 8,
          max_score: 10,
          created_at: '2026-12-15T10:00:00Z',
          statistics: JSON.stringify({
            questions: [
              { id: 8888, ref: '8888', score: 1, correct: true, seconds: 12, answered: true },
            ],
          }),
        },
      ]);
    }
    return baseFetch(url, opts);
  };

  const payload = await gateGrindApiCore(env as never);
  assert.ok(capture.urls.some((u) => u.includes('includeStatistics=true')));

  const ga = payload.subjects.find((s) => s.name === 'General Aptitude');
  assert.ok(ga, 'Expected General Aptitude subject to be included');
  // Question 5994 from APTITUDE_DAILY stays counted alongside 500 & 501.
  assert.equal(ga.pyqSolved, 3);
  assert.equal(ga.pyqTotal, 100);
  assert.equal(ga.accuracyPercent, 66.7);
  assert.equal(ga.checkpointsTotal, 1);
  assert.equal(payload.progress.overallPyqSolved, 4);
  assert.equal(payload.progress.overallPyqTotal, 149);

  assert.equal(payload.aptitude.dailyCompleted, false);
  assert.ok(payload.tests.some((t) => t.attemptId === 'daily-ist-edge' && t.kind === 'aptitude_daily'));
  const timedApt = payload.tests.find((t) => t.attemptId === 'timed-apt-1');
  assert.ok(timedApt);
  assert.deepEqual(timedApt.questionDetails, [
    { questionRef: '8888', status: 'correct', marks: 1, timeSeconds: 12 },
  ]);

  const validated = validateGateGrindPayload(payload);
  assert.equal(validated.ok, true);
});

test('gateGrindApiCore clamps pyqSolved with warning, ignores non-numeric checkpoint maxScore, and rejects non-www subdomains', async () => {
  const { env } = createMockEnv();
  const baseFetch = env.fetch;
  env.fetch = async (url: string, opts: { headers?: Record<string, string>; method?: string; body?: string } = {}) => {
    if (url.includes('/api/users/me/attempts')) {
      return jsonResponse(200, {
        content: Array.from({ length: 32 }, (_, i) => ({
          questionId: 1000 + i,
          subjectId: 10,
          isCorrect: i < 16,
          attemptedAt: `2026-12-10T10:${String(i).padStart(2, '0')}:00Z`,
        })),
        last: true,
      });
    }
    if (url.endsWith('/api/checkpoints/me')) {
      return jsonResponse(200, [
        { topicId: 100, attempts: 1, bestScore: 5, maxScore: 'N/A', passed: false },
      ]);
    }
    if (url.includes('/api/users/me/statistics/tests')) {
      return jsonResponse(200, [
        { attempt_id: 'cp-1', kind: 'CHECKPOINT', test_id: 100, score: 5, created_at: '2026-12-20T10:00:00Z' },
      ]);
    }
    return baseFetch(url, opts);
  };

  const payload = await gateGrindApiCore(env as never);
  const algo = payload.subjects.find((s) => s.name === 'Algorithms');
  assert.ok(algo);
  assert.equal(algo.pyqSolved, 30);
  assert.equal(algo.pyqTotal, 30);
  // Accuracy still uses all 32 real attempts (16/32 = 50%).
  assert.equal(algo.accuracyPercent, 50);
  assert.equal(payload.progress.overallPyqSolved, 30);
  assert.ok(payload.warnings?.some((w) => w.includes('Algorithms: 32 unique attempts exceeded syllabus total (30); clamped to 30.')));

  const cpTest = payload.tests.find((t) => t.attemptId === 'cp-1');
  assert.ok(cpTest);
  assert.equal(cpTest.maxScore, undefined);

  const validated = validateGateGrindPayload(payload);
  assert.equal(validated.ok, true);

  await assert.rejects(
    () =>
      gateGrindApiCore({
        ...env,
        location: {
          hostname: 'app.thegategrind.online',
          origin: 'https://app.thegategrind.online',
          href: 'https://app.thegategrind.online/',
        },
      } as never),
    /thegategrind\.online/i,
  );
});

test('gateGrindApiCore detects dailyCompleted when /api/aptitude/daily reports today done', async () => {
  const { env } = createMockEnv();
  const baseFetch = env.fetch;
  env.fetch = async (url: string, opts?: { headers?: Record<string, string>; method?: string; body?: string }) => {
    if (url.endsWith('/api/aptitude/daily')) {
      return jsonResponse(200, {
        date: '2026-12-24',
        today: { done: true, score: 8 },
        week: [{ date: '2026-12-24', done: true }],
      });
    }
    return baseFetch(url, opts);
  };
  const payload = await gateGrindApiCore(env as never);
  assert.equal(payload.aptitude.dailyCompleted, true);
});

test('gateGrindApiCore falls back to aptAttemptsList.length when aptitude total is null, blank, or boolean', async () => {
  for (const badTotal of [null, '', false]) {
    const { env } = createMockEnv();
    const baseFetch = env.fetch;
    env.fetch = async (url: string, opts?: { headers?: Record<string, string>; method?: string; body?: string }) => {
      if (url.endsWith('/api/aptitude/attempts')) {
        return jsonResponse(200, {
          total: badTotal,
          attempts: [
            { id: 1, kind: 'DAILY', date: '2026-12-14' },
            { id: 2, kind: 'RANDOM', date: '2026-12-15' },
            { id: 3, kind: 'PRACTICE', date: '2026-12-16' },
          ],
          topics: [],
        });
      }
      return baseFetch(url, opts);
    };
    const payload = await gateGrindApiCore(env as never);
    assert.equal(payload.aptitude.timedTestsTaken, 3, `expected fallback for total=${JSON.stringify(badTotal)}`);
  }
});
