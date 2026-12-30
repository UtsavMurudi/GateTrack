import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { ScheduledBlock } from '../server/types.js';
import { resolveSubjectFromTagsOrTitle } from '../server/services/subjectMatch.js';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-tt-sync-test-'));
const envFile = path.join(tmpDir, '.env');
fs.writeFileSync(envFile, 'TICKTICK_TOKEN=test-token-123456\n', 'utf8');

const origDataDir = process.env.GCC_DATA_DIR;
const origEnvFile = process.env.GCC_ENV_FILE;
process.env.GCC_DATA_DIR = tmpDir;
process.env.GCC_ENV_FILE = envFile;

const {
  createEmptyDatabase,
  getDatabase,
  getTodayLocal,
  loadDatabase,
  mutateDatabase,
  saveDatabase,
  wipeDemoWorkspace,
} = await import('../server/store.js');
const { addDays } = await import('../server/services/dateUtils.js');
const {
  clearManagedTickTickTasks,
  mapBlockToTickTickPayload,
  resetTickTickTaskSyncState,
  syncTimetableTasksToTickTick,
} = await import('../server/services/ticktickTaskSync.js');
const { handleDemoRequest } = await import('../src/demo/demoApi.js');

test.after(() => {
  resetTickTickTaskSyncState();
  if (origDataDir === undefined) delete process.env.GCC_DATA_DIR;
  else process.env.GCC_DATA_DIR = origDataDir;
  if (origEnvFile === undefined) delete process.env.GCC_ENV_FILE;
  else process.env.GCC_ENV_FILE = origEnvFile;
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function makeBlock(overrides: Partial<ScheduledBlock> = {}): ScheduledBlock {
  return {
    id: overrides.id ?? 'blk-1',
    type: overrides.type ?? 'lecture',
    subjectId: overrides.subjectId ?? 'subj-os',
    subjectCode: overrides.subjectCode ?? 'OS',
    subjectName: overrides.subjectName ?? 'Operating Systems',
    lectureId: overrides.lectureId ?? 'lec-1',
    title: overrides.title ?? 'Process Sync L1',
    plannedMinutes: overrides.plannedMinutes ?? 90,
    adjustedMinutes: overrides.adjustedMinutes ?? 90,
    status: overrides.status ?? 'pending',
    locked: overrides.locked ?? false,
    order: overrides.order ?? 1,
    meta: overrides.meta ?? 'Process Synchronization',
    ...overrides,
  };
}

function seedDb(blocksByOffset: Record<number, ScheduledBlock[]>, projectId = 'proj-gate') {
  const db = createEmptyDatabase('+0530');
  const today = getTodayLocal('+0530');
  db.settings.ticktickTaskSync = {
    enabled: true,
    autoSync: true,
    projectId,
    projectName: 'GateTrack',
    horizonDays: 7,
    includeSkipped: false,
  };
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
  for (const [offsetStr, blocks] of Object.entries(blocksByOffset)) {
    const date = addDays(today, Number(offsetStr));
    db.timetable[date] = {
      date,
      frozen: Number(offsetStr) === 0,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: blocks.reduce((s, b) => s + b.plannedMinutes, 0),
      adjustedMinutes: blocks.reduce((s, b) => s + b.adjustedMinutes, 0),
      blocks,
    };
  }
  saveDatabase(db);
  resetTickTickTaskSyncState();
  return today;
}

interface MockCall {
  method: string;
  url: string;
  body?: Record<string, unknown>;
}

function createMockTickTickServer(opts?: {
  onUpdateStatus?: number;
  force404TaskIds?: Set<string>;
}) {
  const calls: MockCall[] = [];
  let seq = 1;

  const fetchFn = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const body =
      typeof init?.body === 'string' && init.body
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    calls.push({ method, url, body });

    if (method === 'POST' && url.endsWith('/open/v1/task')) {
      const id = `tt-${seq++}`;
      const projectId = typeof body?.projectId === 'string' ? body.projectId : 'inbox-auto';
      return new Response(JSON.stringify({ id, projectId, title: body?.title, status: 0 }), {
        status: 200,
      });
    }

    if (method === 'POST' && /\/open\/v1\/task\/[^/]+$/.test(url)) {
      const taskId = decodeURIComponent(url.split('/').pop()!);
      if (opts?.force404TaskIds?.has(taskId)) {
        opts.force404TaskIds.delete(taskId);
        return new Response('Not found', { status: 404 });
      }
      return new Response(
        JSON.stringify({
          id: taskId,
          projectId: body?.projectId ?? 'proj-gate',
          status: opts?.onUpdateStatus ?? (typeof body?.status === 'number' ? body.status : 0),
        }),
        { status: 200 },
      );
    }

    if (method === 'POST' && url.endsWith('/complete')) {
      return new Response('{}', { status: 200 });
    }

    if (method === 'DELETE' && /\/open\/v1\/project\/[^/]+\/task\/[^/]+$/.test(url)) {
      return new Response('', { status: 200 });
    }

    return new Response('Unexpected route', { status: 500 });
  }) as unknown as typeof fetch;

  return { calls, fetchFn };
}

test('mapBlockToTickTickPayload sets priority 0, all-day dates, tags, and round-trips subjectMatch', () => {
  const block = makeBlock({ type: 'test', subjectCode: 'OS', title: 'Weekly Test 1' });
  const { payload } = mapBlockToTickTickPayload(block, '2026-12-30', '+0530', 'proj-1');
  assert.equal(payload.title, 'OS · Weekly Test 1');
  assert.equal(payload.priority, 0);
  assert.equal(payload.isAllDay, true);
  assert.equal(payload.startDate, '2026-12-30T00:00:00+0530');
  assert.equal(payload.dueDate, '2026-12-30T00:00:00+0530');
  assert.deepEqual(payload.tags, ['os', 'test', 'gatetrack']);

  const matched = resolveSubjectFromTagsOrTitle(payload.tags!, payload.title!, [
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
  ]);
  assert.equal(matched?.subject.id, 'subj-os');
});

test('sync is idempotent, skips initial completed/skipped blocks, and updates on defer without duplicates', async () => {
  const today = seedDb({
    0: [
      makeBlock({ id: 'b1', lectureId: 'lec-1', title: 'L1' }),
      makeBlock({ id: 'b-done', lectureId: 'lec-done', status: 'completed', title: 'Already Done' }),
      makeBlock({ id: 'b-skip', lectureId: 'lec-skip', status: 'skipped', title: 'Skipped Item' }),
    ],
  });
  const mock = createMockTickTickServer();

  // First sync: only L1 is created.
  const r1 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r1.created, 1);
  assert.equal(r1.failed, 0);
  assert.equal(mock.calls.length, 1);

  // Second sync with zero changes: zero API calls (L1 + already-completed block both unchanged).
  mock.calls.length = 0;
  const r2 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r2.unchanged, 2);
  assert.equal(mock.calls.length, 0);

  // Defer L1 to tomorrow (new block.id, same lectureId / blockIdentityKey).
  mutateDatabase((db) => {
    db.timetable[today].blocks = [];
    const tomorrow = addDays(today, 1);
    db.timetable[tomorrow] = {
      date: tomorrow,
      frozen: false,
      closed: false,
      capacityMinutes: 240,
      plannedMinutes: 90,
      adjustedMinutes: 90,
      blocks: [makeBlock({ id: 'b1-new-id', lectureId: 'lec-1', title: 'L1' })],
    };
  });

  const r3 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r3.created, 0);
  assert.equal(r3.updated, 1);
  assert.equal(mock.calls.length, 1);
  assert.ok(mock.calls[0].url.endsWith('/open/v1/task/tt-1'));
});

test('completes task, attempts single-call reopen with warning on ignored status: 2, and protects completed orphans', async () => {
  const today = seedDb({
    0: [makeBlock({ id: 'b1', lectureId: 'lec-1', title: 'L1' })],
    1: [makeBlock({ id: 'b2', lectureId: 'lec-2', title: 'L2' })],
  });
  const mock = createMockTickTickServer({ onUpdateStatus: 2 });

  // Create both tasks.
  const r1 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r1.created, 2);

  // Complete b1.
  mutateDatabase((db) => {
    db.timetable[today].blocks[0].status = 'completed';
  });
  mock.calls.length = 0;
  const r2 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r2.completed, 1);
  assert.ok(mock.calls.some((c) => c.url.endsWith('/complete')));

  // Reopen b1: server returns status: 2 (ignored) -> must warn without duplicate creation, single update call.
  mutateDatabase((db) => {
    db.timetable[today].blocks[0].status = 'pending';
  });
  mock.calls.length = 0;
  const r3 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r3.created, 0);
  assert.equal(r3.reopened, 0);
  assert.equal(r3.errors.length, 1);
  assert.match(r3.errors[0], /ignored/i);
  assert.equal(mock.calls.length, 1);

  // Remove b1 (still linked as completed) and b2 (uncompleted) -> delete b2 only, keep b1 in TickTick.
  mutateDatabase((db) => {
    db.timetable[today].blocks = [];
    db.timetable[addDays(today, 1)].blocks = [];
  });
  mock.calls.length = 0;
  const r4 = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r4.deleted, 1);
  assert.equal(mock.calls.length, 1);
  assert.equal(mock.calls[0].method, 'DELETE');
  assert.ok(mock.calls[0].url.includes('/tt-2'));
});

test('list switching moves uncompleted tasks only and leaves completed tasks in old list', async () => {
  const today = seedDb(
    {
      0: [
        makeBlock({ id: 'b1', lectureId: 'lec-1', title: 'Pending' }),
        makeBlock({ id: 'b2', lectureId: 'lec-2', title: 'Will Complete' }),
      ],
    },
    'proj-old',
  );
  const mock = createMockTickTickServer();

  await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });

  mutateDatabase((db) => {
    db.timetable[today].blocks[1].status = 'completed';
  });
  await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });

  // Switch target list.
  mutateDatabase((db) => {
    db.settings.ticktickTaskSync!.projectId = 'proj-new';
    db.settings.ticktickTaskSync!.projectName = 'New List';
  });
  mock.calls.length = 0;
  const r = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r.deleted, 1);
  assert.equal(r.created, 1);
  assert.equal(r.unchanged, 1);
  assert.ok(mock.calls.some((c) => c.method === 'DELETE' && c.url.includes('/proj-old/task/tt-1')));
  assert.ok(
    mock.calls.some(
      (c) => c.method === 'POST' && c.url.endsWith('/open/v1/task') && c.body?.projectId === 'proj-new',
    ),
  );
});

test('recovers from 404 stale taskId by recreating once, and clears uncompleted tasks safely', async () => {
  const today = seedDb({
    0: [makeBlock({ id: 'b1', lectureId: 'lec-1', title: 'L1' })],
  });
  const force404 = new Set<string>(['tt-1']);
  const mock = createMockTickTickServer({ force404TaskIds: force404 });

  await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });

  // Change title so sync issues an update that hits 404 -> recreates tt-2.
  mutateDatabase((db) => {
    db.timetable[today].blocks[0].title = 'L1 Renamed';
  });
  const r = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r.created, 1);
  assert.equal(r.failed, 0);

  const cleared = await clearManagedTickTickTasks({ fetchFn: mock.fetchFn });
  assert.equal(cleared.deleted, 1);
  assert.equal(cleared.failed, 0);
});

test('discards link updates when workspace epoch changes mid-sync', async () => {
  seedDb({
    0: [makeBlock({ id: 'b1', lectureId: 'lec-1', title: 'L1' })],
  });

  const switchingFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/open/v1/task') && init?.method === 'POST') {
      // Simulate workspace restore/wipe changing dbEpoch while HTTP request is in flight.
      wipeDemoWorkspace();
      return new Response(JSON.stringify({ id: 'stale-tt-1', projectId: 'proj-gate', status: 0 }), {
        status: 200,
      });
    }
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;

  const r = await syncTimetableTasksToTickTick({ deps: { fetchFn: switchingFetch } });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /workspace changed/i.test(e)));
  assert.deepEqual(getDatabase().ticktickCache.taskLinks, {});
});

test('store normalization clamps invalid ticktickTaskSync horizonDays and preserves valid taskLinks', () => {
  const db = createEmptyDatabase('+0530') as unknown as Record<string, unknown>;
  (db.settings as Record<string, unknown>).ticktickTaskSync = {
    enabled: true,
    autoSync: false,
    horizonDays: 99,
    projectId: '  proj-abc  ',
    projectName: '  GATE List  ',
    includeSkipped: true,
  };
  (db.ticktickCache as Record<string, unknown>).taskLinks = {
    'lecture:1': {
      identityKey: 'lecture:1',
      taskId: 'tt-1',
      projectId: 'proj-abc',
      date: '2026-12-30',
      status: 'pending',
      fingerprint: 'abc',
      lastPushedAt: '2026-12-30T00:00:00Z',
    },
    'bad:entry': { broken: true },
  };
  fs.writeFileSync(path.join(tmpDir, 'db.json'), JSON.stringify(db), 'utf8');
  const loaded = loadDatabase();
  assert.equal(loaded.settings.ticktickTaskSync?.enabled, true);
  assert.equal(loaded.settings.ticktickTaskSync?.autoSync, false);
  assert.equal(loaded.settings.ticktickTaskSync?.horizonDays, 7);
  assert.equal(loaded.settings.ticktickTaskSync?.projectId, 'proj-abc');
  assert.equal(loaded.settings.ticktickTaskSync?.projectName, 'GATE List');
  assert.equal(loaded.settings.ticktickTaskSync?.includeSkipped, true);
  assert.ok(loaded.ticktickCache.taskLinks?.['lecture:1']);
  assert.equal(loaded.ticktickCache.taskLinks?.['bad:entry'], undefined);
});

test('concurrent manual and background sync calls serialize without creating duplicates', async () => {
  seedDb({
    0: [makeBlock({ id: 'b1', lectureId: 'lec-1', title: 'L1' })],
  });
  let createCalls = 0;
  const slowFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/open/v1/task') && init?.method === 'POST') {
      createCalls += 1;
      await new Promise((r) => setTimeout(r, 40));
      return new Response(
        JSON.stringify({ id: `tt-serial-${createCalls}`, projectId: 'proj-gate', status: 0 }),
        { status: 200 },
      );
    }
    return new Response('{}', { status: 200 });
  }) as unknown as typeof fetch;

  const [r1, r2] = await Promise.all([
    syncTimetableTasksToTickTick({ deps: { fetchFn: slowFetch } }),
    syncTimetableTasksToTickTick({ manual: true, deps: { fetchFn: slowFetch } }),
  ]);

  assert.equal(createCalls, 1);
  assert.equal(r1.created, 1);
  assert.equal(r2.created, 0);
  assert.equal(r2.unchanged, 1);
});

test('demo sandbox mirrors new ticktick task sync routes as local-only errors', async () => {
  await assert.rejects(() => handleDemoRequest('GET', '/ticktick/projects'), /demo/i);
  await assert.rejects(() => handleDemoRequest('POST', '/ticktick/sync-tasks'), /demo/i);
  await assert.rejects(() => handleDemoRequest('POST', '/ticktick/sync-tasks/clear'), /demo/i);
});

test('clearManagedTickTickTasks preserves completed taskLinks so reopening updates instead of duplicating', async () => {
  const today = seedDb({
    0: [
      makeBlock({ id: 'b-done', lectureId: 'lec-done', title: 'Completed Lecture' }),
      makeBlock({ id: 'b-pend', lectureId: 'lec-pend', title: 'Pending Lecture' }),
    ],
  });
  const mock = createMockTickTickServer();

  // Create both tasks, then complete b-done.
  await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  mutateDatabase((db) => {
    db.timetable[today].blocks[0].status = 'completed';
  });
  await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });

  // Clear deletes only pending task and keeps completed link in taskLinks.
  const cleared = await clearManagedTickTickTasks({ fetchFn: mock.fetchFn });
  assert.equal(cleared.deleted, 1);
  assert.equal(cleared.keptCompleted, 1);
  assert.equal(cleared.failed, 0);
  const linksAfterClear = getDatabase().ticktickCache.taskLinks ?? {};
  assert.ok(linksAfterClear['lecture:lec-done']);
  assert.equal(linksAfterClear['lecture:lec-pend'], undefined);

  // Reopen the completed block and re-sync: must update existing tt-1 instead of POST /task.
  mutateDatabase((db) => {
    db.timetable[today].blocks = [makeBlock({ id: 'b-done', lectureId: 'lec-done', title: 'Completed Lecture', status: 'pending' })];
  });
  mock.calls.length = 0;
  const r = await syncTimetableTasksToTickTick({ deps: { fetchFn: mock.fetchFn } });
  assert.equal(r.created, 0);
  assert.equal(r.reopened, 1);
  assert.equal(mock.calls.length, 1);
  assert.ok(mock.calls[0].url.endsWith('/open/v1/task/tt-1'));
});

test('mapBlockToTickTickPayload evaluates candidate IANA timezone offset at the block date', () => {
  const OriginalDTF = Intl.DateTimeFormat;
  const patchedDTF = function (this: Intl.DateTimeFormat, ...args: ConstructorParameters<typeof Intl.DateTimeFormat>) {
    const inst = new OriginalDTF(...args);
    const origResolved = inst.resolvedOptions.bind(inst);
    inst.resolvedOptions = () => ({ ...origResolved(), timeZone: 'America/New_York' });
    return inst;
  } as unknown as typeof Intl.DateTimeFormat;
  Object.setPrototypeOf(patchedDTF, OriginalDTF);
  patchedDTF.supportedLocalesOf = OriginalDTF.supportedLocalesOf;
  Intl.DateTimeFormat = patchedDTF;

  try {
    const block = makeBlock({ title: 'DST Check' });
    // On 2026-10-25, America/New_York is EDT (-0400).
    const edtMatch = mapBlockToTickTickPayload(block, '2026-10-25', '-0400', 'proj-1');
    const edtMismatch = mapBlockToTickTickPayload(block, '2026-10-25', '-0500', 'proj-1');
    assert.equal(edtMatch.payload.timeZone, 'America/New_York');
    assert.equal(edtMismatch.payload.timeZone, undefined);

    // On 2026-11-10 (after US fall-back on Nov 1), America/New_York is EST (-0500).
    const estMatch = mapBlockToTickTickPayload(block, '2026-11-10', '-0500', 'proj-1');
    const estMismatch = mapBlockToTickTickPayload(block, '2026-11-10', '-0400', 'proj-1');
    assert.equal(estMatch.payload.timeZone, 'America/New_York');
    assert.equal(estMismatch.payload.timeZone, undefined);
  } finally {
    Intl.DateTimeFormat = OriginalDTF;
  }
});
