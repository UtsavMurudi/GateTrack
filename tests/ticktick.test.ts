import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createEmptyDatabase } from '../server/store.js';
import {
  buildTickTickFocusResponse,
  fetchTickTickFocusRecords,
  formatTickTickTimestamp,
  mergeTickTickSessions,
  normalizeOffset,
  toLocalDateString,
  writeEnvValue,
  writeTickTickToken,
} from '../server/services/ticktick.js';
import { formatTimeInOffset } from '../src/utils/format.js';

test('formats explicit local timezone offset (+0530 IST) and maps UTC timestamps to local date', () => {
  assert.equal(formatTickTickTimestamp('2026-12-23', '00:00:00', '+0530'), '2026-12-23T00:00:00+0530');
  // 2026-12-22T20:00:00Z is 2026-12-23 01:30 IST
  assert.equal(toLocalDateString('2026-12-22T20:00:00Z', '+0530'), '2026-12-23');
});

test('fetches only Stopwatch (type=1), skips type=0 records, resolves taskId titles, and preserves manual assignments on merge', async () => {
  const capturedUrls: string[] = [];
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('/open/v1/focus')) {
      capturedUrls.push(url);
      return new Response(
        JSON.stringify([
          {
            id: 'f1',
            taskId: 't1',
            type: 1,
            startTime: '2026-12-23T07:00:00+0530',
            endTime: '2026-12-23T08:00:00+0530',
            tags: ['OS'],
          },
          {
            id: 'f2',
            title: 'Evening Stopwatch',
            type: 1,
            startTime: '2026-12-23T18:00:00+0530',
            endTime: '2026-12-23T18:50:00+0530',
            tags: [],
          },
          {
            id: 'f3',
            title: 'Short Stopwatch',
            type: 1,
            duration: 120, // 120 seconds = 2 minutes (must NOT become 120 minutes!)
            startTime: '2026-12-23T09:00:00+0530',
            tags: [],
          },
          {
            id: 'f-legacy-pomo',
            title: 'Ignored Pomodoro',
            type: 0,
            startTime: '2026-12-23T12:00:00+0530',
            endTime: '2026-12-23T12:25:00+0530',
            tags: ['OS'],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/open/v1/project')) {
      return new Response(JSON.stringify([{ id: 'p1' }]), { status: 200 });
    }
    if (url.includes('/open/v1/project/p1/data')) {
      return new Response(
        JSON.stringify({ tasks: [{ id: 't1', title: 'OS Morning Lecture' }] }),
        { status: 200 },
      );
    }
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;

  const live = await fetchTickTickFocusRecords(
    'fake-token',
    '2026-12-23',
    '2026-12-23',
    '+0530',
    {},
    { fetchFn: mockFetch },
  );

  assert.equal(capturedUrls.length, 1);
  assert.ok(capturedUrls[0].includes('type=1'));
  assert.ok(!capturedUrls.some((u) => u.includes('type=0')));
  assert.ok(capturedUrls.every((u) => u.includes(encodeURIComponent('+0530')) || u.includes('+0530')));
  assert.equal(live.sessions.find((s) => s.id === 'f-legacy-pomo'), undefined);
  const s1 = live.sessions.find((s) => s.id === 'f1')!;
  const s2 = live.sessions.find((s) => s.id === 'f2')!;
  const s3 = live.sessions.find((s) => s.id === 'f3')!;
  assert.equal(s1.title, 'OS Morning Lecture');
  assert.equal(s1.durationMinutes, 60);
  assert.equal(s2.durationMinutes, 50);
  assert.equal(s3.durationMinutes, 2); // 120 seconds -> 2 minutes

  const db = createEmptyDatabase('+0530');
  db.subjects = [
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
      name: 'Database Systems',
      order: 2,
      chapters: [],
      dpps: [],
      pyqTarget: 100,
      pyqSolved: 0,
      pyqLogs: [],
    },
  ];

  // Existing manual override on f2 (type=1) must survive re-sync merge;
  // legacy cached type=0 session must be dropped during merge.
  const existing = [
    {
      id: 'f2',
      type: 1 as const,
      title: 'Evening Stopwatch',
      tags: [],
      startTime: '2026-12-23T18:00:00+0530',
      endTime: '2026-12-23T18:50:00+0530',
      durationMinutes: 50,
      date: '2026-12-23',
      subjectId: 'subj-dbms',
      manualAssignment: true,
      cachedAt: '2026-12-23T19:00:00Z',
    },
    {
      id: 'legacy-pomo',
      type: 0 as const,
      title: 'Legacy Pomodoro',
      tags: ['OS'],
      startTime: '2026-12-23T15:00:00+0530',
      endTime: '2026-12-23T15:25:00+0530',
      durationMinutes: 25,
      date: '2026-12-23',
      subjectId: 'subj-os',
      manualAssignment: true,
      cachedAt: '2026-12-23T15:30:00Z',
    },
  ];

  const merged = mergeTickTickSessions(existing, live.sessions, db.subjects);
  const f1 = merged.find((s) => s.id === 'f1')!;
  const f2 = merged.find((s) => s.id === 'f2')!;
  assert.equal(f1.subjectId, 'subj-os'); // auto-matched from tag OS
  assert.equal(f2.subjectId, 'subj-dbms'); // manual assignment preserved
  assert.equal(merged.find((s) => s.id === 'legacy-pomo'), undefined);
});

test('always counts unassigned Stopwatch (type=1) sessions in Total Effort and excludes legacy type=0', () => {
  const db = createEmptyDatabase('+0530');
  db.ticktickCache.sessions = [
    {
      id: 's1',
      type: 1,
      title: 'Stopwatch Unassigned',
      tags: [],
      startTime: '2026-12-23T08:00:00+0530',
      endTime: '2026-12-23T09:00:00+0530',
      durationMinutes: 60,
      date: '2026-12-23',
      cachedAt: '2026-12-23T10:00:00Z',
    },
    {
      id: 's2',
      type: 0,
      title: 'Legacy Pomodoro Unassigned',
      tags: [],
      startTime: '2026-12-23T10:00:00+0530',
      endTime: '2026-12-23T10:25:00+0530',
      durationMinutes: 25,
      date: '2026-12-23',
      cachedAt: '2026-12-23T10:30:00Z',
    },
  ];

  const focus = buildTickTickFocusResponse(db, '2026-12-23', 'cache');
  assert.equal(focus.dailyTotalMinutes, 60);
  assert.equal(focus.weeklyTotalMinutes, 60);
  assert.equal(focus.stopwatchMinutes, 60);
  assert.equal(focus.unassignedMinutes, 60);
  assert.equal(focus.unassignedCount, 1);
  assert.equal(focus.sessions.length, 1);
  assert.equal(focus.allCachedSessions.length, 1);
});

test('normalizeOffset rejects out-of-range offsets and preserves valid UTC offsets', () => {
  assert.equal(normalizeOffset('+0530'), '+0530');
  assert.equal(normalizeOffset('+05:30'), '+0530');
  assert.equal(normalizeOffset('-1200'), '-1200');
  assert.equal(normalizeOffset('+1400'), '+1400');
  assert.equal(normalizeOffset('+9999'), '+0530');
  assert.equal(normalizeOffset('+1500'), '+0530');
  assert.equal(normalizeOffset('-1300'), '+0530');
  assert.equal(normalizeOffset('+0599'), '+0530');
});

test('formatTimeInOffset converts UTC timestamps into local timezone HH:MM', () => {
  assert.equal(formatTimeInOffset('2026-12-23T01:30:00Z', '+0530'), '07:00');
  assert.equal(formatTimeInOffset('2026-12-23T07:00:00+0530', '+0530'), '07:00');
  assert.equal(formatTimeInOffset('2026-12-23T12:00:00Z', '-0500'), '07:00');
});

test('fetchTickTickFocusRecords aborts stalled requests via timeout', async () => {
  const hangingFetch = (async (_input: string | URL, init?: RequestInit) => {
    await new Promise<void>((_resolve, reject) => {
      // Simulate an open socket keeping the event loop alive until aborted
      const keepAlive = setTimeout(() => {}, 5000);
      init?.signal?.addEventListener(
        'abort',
        () => {
          clearTimeout(keepAlive);
          const err = new Error('The operation was aborted.');
          err.name = 'AbortError';
          reject(err);
        },
        { once: true },
      );
    });
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;

  await assert.rejects(
    () =>
      fetchTickTickFocusRecords('fake-token', '2026-12-23', '2026-12-23', '+0530', {}, {
        fetchFn: hangingFetch,
        timeoutMs: 30,
      }),
    /abort/i,
  );
});

test('uses active focus duration excluding pauses, handles ms vs seconds payloads, and floors minutes to match TickTick', async () => {
  const mockFetch = (async () =>
    new Response(
      JSON.stringify([
        {
          id: 'live-unpaused',
          title: 'Revise OS',
          type: 1,
          startTime: '2026-12-26T15:39:58.000+0000',
          endTime: '2026-12-26T16:03:39.000+0000',
          pauseDuration: 0,
          duration: 1_421_000, // 23m 41s in ms -> TickTick displays 23m (floor, not 24m)
        },
        {
          id: 'live-paused',
          title: 'Process Sync L2',
          type: 1,
          startTime: '2026-12-26T12:15:33.000+0000',
          endTime: '2026-12-26T15:31:30.000+0000',
          pauseDuration: 5139, // seconds paused (85m 39s)
          duration: 6_618_000, // 110m 18s active in ms -> TickTick displays 1h50m (110m, not 196m)
        },
        {
          id: 'live-paused-2',
          title: 'Process Sync L1',
          type: 1,
          startTime: '2026-12-26T07:37:03.000+0000',
          endTime: '2026-12-26T09:12:18.000+0000',
          pauseDuration: 1432, // seconds paused (23m 52s)
          duration: 4_283_000, // 71m 23s active in ms -> TickTick displays 1h11m (71m, not 95m)
        },
        {
          id: 'docs-seconds',
          title: 'Spec Seconds With Pause',
          type: 1,
          startTime: '2026-12-26T04:00:00.000+0000',
          endTime: '2026-12-26T05:00:00.000+0000',
          pauseDuration: 600,
          duration: 3000, // seconds per Open API docs -> 50m
        },
        {
          id: 'pause-fallback',
          title: 'No Duration Field',
          type: 1,
          startTime: '2026-12-26T01:00:00.000+0000',
          endTime: '2026-12-26T02:00:00.000+0000',
          pauseDuration: 900, // 15m paused -> 45m active
        },
        {
          id: 'ambiguous-ms-short',
          title: 'Mostly Paused Short Active',
          type: 1,
          startTime: '2026-12-26T03:00:00.000+0000',
          endTime: '2026-12-26T03:16:40.000+0000', // 1000s wall
          pauseDuration: 999, // 1s active
          duration: 1000, // 1000ms = 1s (must NOT be misread as 1000s)
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    )) as unknown as typeof fetch;

  const live = await fetchTickTickFocusRecords(
    'fake-token',
    '2026-12-26',
    '2026-12-26',
    '+0530',
    {},
    { fetchFn: mockFetch },
  );

  const byId = new Map(live.sessions.map((s) => [s.id, s.durationMinutes]));
  assert.equal(byId.get('live-unpaused'), 23);
  assert.equal(byId.get('live-paused'), 110);
  assert.equal(byId.get('live-paused-2'), 71);
  assert.equal(byId.get('live-unpaused')! + byId.get('live-paused')! + byId.get('live-paused-2')!, 204); // 3h 24m
  assert.equal(byId.get('docs-seconds'), 50);
  assert.equal(byId.get('pause-fallback'), 45);
  assert.equal(byId.get('ambiguous-ms-short'), 1);
});

test('extracts nested tasks[] metadata, deduplicates titles/tags, and resolves missing nested taskId titles', async () => {
  const mockFetch = (async (input: string | URL) => {
    const url = String(input);
    if (url.includes('/open/v1/focus')) {
      return new Response(
        JSON.stringify([
          {
            id: 'nested-multi-seg',
            type: 1,
            note: '',
            startTime: '2026-12-26T12:15:33.000+0000',
            endTime: '2026-12-26T15:31:30.000+0000',
            tasks: [
              {
                taskId: 't-os-1',
                title: 'OS · Process Synchronization — Lecture 2',
                projectName: 'Inbox',
                tags: ['os', 'OS'],
              },
              {
                taskId: 't-os-1',
                title: 'OS · Process Synchronization — Lecture 2',
                projectName: 'Inbox',
                tags: ['os', 'gate'],
              },
            ],
          },
          {
            id: 'nested-lookup',
            type: 1,
            startTime: '2026-12-26T09:00:00.000+0000',
            endTime: '2026-12-26T09:30:00.000+0000',
            tasks: [{ taskId: 't-lookup', tags: [] }],
          },
          {
            id: 'nested-empty',
            type: 1,
            startTime: '2026-12-26T07:00:00.000+0000',
            endTime: '2026-12-26T07:20:00.000+0000',
            tasks: [{ tags: [] }],
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/open/v1/project')) {
      return new Response(JSON.stringify([{ id: 'p1' }]), { status: 200 });
    }
    if (url.includes('/open/v1/project/p1/data')) {
      return new Response(
        JSON.stringify({ tasks: [{ id: 't-lookup', title: 'DBMS Indexing' }] }),
        { status: 200 },
      );
    }
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;

  const live = await fetchTickTickFocusRecords(
    'fake-token',
    '2026-12-26',
    '2026-12-26',
    '+0530',
    {},
    { fetchFn: mockFetch },
  );

  const multiSeg = live.sessions.find((s) => s.id === 'nested-multi-seg')!;
  assert.equal(multiSeg.taskId, 't-os-1');
  assert.equal(multiSeg.title, 'OS · Process Synchronization — Lecture 2');
  assert.equal(multiSeg.taskTitle, 'OS · Process Synchronization — Lecture 2');
  assert.deepEqual(multiSeg.tags, ['os', 'gate']);

  const lookup = live.sessions.find((s) => s.id === 'nested-lookup')!;
  assert.equal(lookup.taskId, 't-lookup');
  assert.equal(lookup.title, 'DBMS Indexing');
  assert.equal(lookup.taskTitle, 'DBMS Indexing');

  const empty = live.sessions.find((s) => s.id === 'nested-empty')!;
  assert.equal(empty.taskId, undefined);
  assert.equal(empty.title, 'Stopwatch Session');
  assert.deepEqual(empty.tags, []);
});

test('mergeTickTickSessions prunes deleted sessions only within fetchedRange and auto-matches nested OS tag', () => {
  const db = createEmptyDatabase('+0530');
  db.subjects = [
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
  ];

  const existing = [
    {
      id: 'outside-window',
      type: 1 as const,
      title: 'Old Session',
      tags: [],
      startTime: '2026-12-10T08:00:00+0530',
      endTime: '2026-12-10T09:00:00+0530',
      durationMinutes: 60,
      date: '2026-12-10',
      cachedAt: '2026-12-10T10:00:00Z',
    },
    {
      id: 'deleted-in-window',
      type: 1 as const,
      title: 'Deleted Session',
      tags: [],
      startTime: '2026-12-24T04:23:57+0000',
      endTime: '2026-12-24T04:31:00+0000',
      durationMinutes: 7,
      date: '2026-12-24',
      subjectId: 'subj-os',
      manualAssignment: true,
      cachedAt: '2026-12-24T05:00:00Z',
    },
    {
      id: 'kept-in-window',
      type: 1 as const,
      title: 'Stopwatch Session',
      tags: [],
      startTime: '2026-12-26T15:39:58+0000',
      endTime: '2026-12-26T16:03:39+0000',
      durationMinutes: 23,
      date: '2026-12-26',
      cachedAt: '2026-12-26T16:04:00Z',
    },
  ];

  const incoming = [
    {
      id: 'kept-in-window',
      type: 1 as const,
      title: 'OS · Revise: Basics of OS',
      taskId: 't1',
      taskTitle: 'OS · Revise: Basics of OS',
      tags: ['os'],
      startTime: '2026-12-26T15:39:58+0000',
      endTime: '2026-12-26T16:03:39+0000',
      durationMinutes: 23,
      date: '2026-12-26',
    },
  ];

  const merged = mergeTickTickSessions(existing, incoming, db.subjects, {
    fromDate: '2026-12-20',
    toDate: '2026-12-26',
  });

  assert.deepEqual(
    merged.map((s) => s.id),
    ['kept-in-window', 'outside-window'],
  );
  assert.equal(merged[0].subjectId, 'subj-os');
  assert.equal(merged[0].autoMatchedBy, 'subject_code');
});

test('writeEnvValue does not append extra blank lines on repeated saves', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-env-test-'));
  const prev = process.env.GCC_TEST_ENV_KEY;
  try {
    writeEnvValue('GCC_TEST_ENV_KEY', 'val1', tmpDir);
    writeEnvValue('GCC_TEST_ENV_KEY', 'val2', tmpDir);
    const content = fs.readFileSync(path.join(tmpDir, 'server', '.env'), 'utf8');
    assert.equal(content, 'GCC_TEST_ENV_KEY=val2\n');
  } finally {
    if (prev === undefined) delete process.env.GCC_TEST_ENV_KEY;
    else process.env.GCC_TEST_ENV_KEY = prev;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fetchTickTickFocusRecords treats JSON null body as an empty list', async () => {
  const nullFetch = (async () =>
    new Response('null', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as unknown as typeof fetch;

  const result = await fetchTickTickFocusRecords(
    'token-null-test',
    '2026-12-26',
    '2026-12-26',
    '+0530',
    {},
    { fetchFn: nullFetch },
  );
  assert.deepEqual(result.sessions, []);
});

test('missingTaskLookupCache is scoped by token and cleared on writeTickTickToken', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-tt-cache-test-'));
  const prevEnv = process.env.TICKTICK_TOKEN;
  const prevEnvFile = process.env.GCC_ENV_FILE;
  let projectCalls = 0;

  const mockFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get('Authorization');
    if (url.includes('/open/v1/focus')) {
      return new Response(
        JSON.stringify([
          {
            id: 'f-missing',
            taskId: 'task-rot-1',
            type: 1,
            startTime: '2026-12-26T09:00:00+0530',
            endTime: '2026-12-26T09:30:00+0530',
          },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (url.endsWith('/open/v1/project')) {
      projectCalls += 1;
      return new Response(JSON.stringify([{ id: 'p1' }]), { status: 200 });
    }
    if (url.includes('/open/v1/project/p1/data')) {
      const tasks =
        auth === 'Bearer token-new-rot'
          ? [{ id: 'task-rot-1', title: 'Unlocked Title' }]
          : [];
      return new Response(JSON.stringify({ tasks }), { status: 200 });
    }
    return new Response('[]', { status: 200 });
  }) as unknown as typeof fetch;

  try {
    process.env.GCC_ENV_FILE = path.join(tmpDir, '.env');
    // First lookup under old token caches task-rot-1 as missing.
    const first = await fetchTickTickFocusRecords(
      'token-old-rot',
      '2026-12-26',
      '2026-12-26',
      '+0530',
      {},
      { fetchFn: mockFetch },
    );
    assert.equal(first.taskTitles['task-rot-1'], undefined);
    assert.equal(projectCalls, 1);

    // Repeat with same token hits negative cache (no extra /project call).
    await fetchTickTickFocusRecords(
      'token-old-rot',
      '2026-12-26',
      '2026-12-26',
      '+0530',
      {},
      { fetchFn: mockFetch },
    );
    assert.equal(projectCalls, 1);

    // Rotating to a different token must retry lookup and resolve the title.
    const rotated = await fetchTickTickFocusRecords(
      'token-new-rot',
      '2026-12-26',
      '2026-12-26',
      '+0530',
      {},
      { fetchFn: mockFetch },
    );
    assert.equal(rotated.taskTitles['task-rot-1'], 'Unlocked Title');
    assert.equal(projectCalls, 2);

    // writeTickTickToken clears cached misses even if the same token string is reused.
    writeTickTickToken('token-old-rot');
    await fetchTickTickFocusRecords(
      'token-old-rot',
      '2026-12-26',
      '2026-12-26',
      '+0530',
      {},
      { fetchFn: mockFetch },
    );
    assert.equal(projectCalls, 3);
  } finally {
    if (prevEnv === undefined) delete process.env.TICKTICK_TOKEN;
    else process.env.TICKTICK_TOKEN = prevEnv;
    if (prevEnvFile === undefined) delete process.env.GCC_ENV_FILE;
    else process.env.GCC_ENV_FILE = prevEnvFile;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
