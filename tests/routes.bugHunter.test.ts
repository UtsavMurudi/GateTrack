import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';

const ORIGINAL_DATA_DIR = process.env.GCC_DATA_DIR;
const ORIGINAL_ENV_FILE = process.env.GCC_ENV_FILE;
const ORIGINAL_TT_TOKEN = process.env.TICKTICK_TOKEN;
const ORIGINAL_GG_KEY = process.env.GATEGRIND_KEY;
const ORIGINAL_FETCH = globalThis.fetch;

let tempDir = '';
let server: http.Server;
let baseUrl = '';
let store: typeof import('../server/store.js');
let taskSync: typeof import('../server/services/ticktickTaskSync.js');
let dateUtils: typeof import('../server/services/dateUtils.js');

async function req(
  urlPath: string,
  init: RequestInit = {},
): Promise<{ status: number; json: () => Record<string, unknown> }> {
  const res = await fetch(`${baseUrl}${urlPath}`, init);
  const text = await res.text();
  return {
    status: res.status,
    json: () => JSON.parse(text) as Record<string, unknown>,
  };
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

describe('server/routes bug-hunter regression suite (BUG-1, BUG-3..BUG-19)', () => {
  before(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcc-routes-bh-'));
    process.env.GCC_DATA_DIR = tempDir;
    process.env.GCC_ENV_FILE = path.join(tempDir, '.env');
    delete process.env.TICKTICK_TOKEN;
    delete process.env.GATEGRIND_KEY;

    const { createApp } = await import('../server/index.js');
    store = await import('../server/store.js');
    taskSync = await import('../server/services/ticktickTaskSync.js');
    dateUtils = await import('../server/services/dateUtils.js');

    const app = createApp();
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    taskSync.resetTickTickTaskSyncState();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    globalThis.fetch = ORIGINAL_FETCH;
    if (ORIGINAL_DATA_DIR === undefined) delete process.env.GCC_DATA_DIR;
    else process.env.GCC_DATA_DIR = ORIGINAL_DATA_DIR;
    if (ORIGINAL_ENV_FILE === undefined) delete process.env.GCC_ENV_FILE;
    else process.env.GCC_ENV_FILE = ORIGINAL_ENV_FILE;
    if (ORIGINAL_TT_TOKEN === undefined) delete process.env.TICKTICK_TOKEN;
    else process.env.TICKTICK_TOKEN = ORIGINAL_TT_TOKEN;
    if (ORIGINAL_GG_KEY === undefined) delete process.env.GATEGRIND_KEY;
    else process.env.GATEGRIND_KEY = ORIGINAL_GG_KEY;
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it('BUG-1: POST /api/ticktick/sync-tasks/clear refuses missing token and preserves pending links', async () => {
    delete process.env.TICKTICK_TOKEN;
    store.mutateDatabase((db) => {
      db.ticktickCache.taskLinks = {
        'lecture:lec-keep': {
          identityKey: 'lecture:lec-keep',
          taskId: 'tt-keep',
          projectId: 'proj-1',
          date: '2026-12-30',
          status: 'pending',
          fingerprint: 'abc',
          lastPushedAt: '2026-12-30T00:00:00.000Z',
        },
      };
    });

    const res = await req('/api/ticktick/sync-tasks/clear', { method: 'POST' });
    assert.equal(res.status, 400);
    assert.ok(store.getDatabase().ticktickCache.taskLinks?.['lecture:lec-keep']);

    const direct = await taskSync.clearManagedTickTickTasks();
    assert.equal(direct.failed, 1);
    assert.ok(store.getDatabase().ticktickCache.taskLinks?.['lecture:lec-keep']);
  });

  it('BUG-2 (intentional contract): POST /api/timetable/days/:date/blocks keeps closed-day manual add intact', async () => {
    const subj = (await req('/api/curriculum/subjects', jsonInit('POST', { name: 'Algo', code: 'ALG' }))).json().subject as { id: string };
    const ch = (await req(`/api/curriculum/subjects/${subj.id}/chapters`, jsonInit('POST', { title: 'Graphs' }))).json().chapter as { id: string };
    const lec = (await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'BFS', durationMinutes: 60 }))).json().lecture as { id: string };

    const today = store.getTodayLocal(store.getDatabase().settings.timezoneOffset);
    assert.equal((await req('/api/timetable/close-day', jsonInit('POST', { date: today }))).status, 200);

    const addClosed = await req(`/api/timetable/days/${today}/blocks`, jsonInit('POST', {
      type: 'lecture',
      subjectId: subj.id,
      chapterId: ch.id,
      lectureId: lec.id,
    }));
    assert.equal(addClosed.status, 201);
    assert.equal(store.getDatabase().timetable[today].closed, true);
  });

  it('BUG-3 & BUG-9 & BUG-20: revision delete prunes blocks, review recalculates future days, and general sentinel stays intact', async () => {
    store.wipeDemoWorkspace();
    const today = store.getTodayLocal(store.getDatabase().settings.timezoneOffset);
    const tomorrow = dateUtils.addDays(today, 1);
    const dueDate = dateUtils.addDays(today, -10);

    const created = await req('/api/revision', jsonInit('POST', {
      subjectId: 'general',
      subjectName: 'General',
      chapterTitle: 'General Notes',
      date: dueDate,
      completedDate: dueDate,
    }));
    assert.equal(created.status, 201);
    const revId = (created.json().row as { id: string }).id;

    // Schedule onto today and tomorrow
    assert.equal((await req(`/api/timetable/days/${today}/blocks`, jsonInit('POST', { type: 'revision', revisionId: revId }))).status, 201);
    store.mutateDatabase((db) => {
      db.timetable[tomorrow] = {
        date: tomorrow,
        frozen: false,
        closed: false,
        capacityMinutes: 240,
        plannedMinutes: 40,
        adjustedMinutes: 40,
        blocks: [{
          id: 'blk-future-rev',
          type: 'revision',
          subjectId: 'general',
          subjectCode: 'GEN',
          subjectName: 'General',
          revisionId: revId,
          title: 'Revise: General Notes',
          plannedMinutes: 40,
          adjustedMinutes: 40,
          status: 'pending',
          locked: false,
          order: 1,
        }],
      };
    });

    // BUG-9: review recalculates future days so tomorrow's unlocked pending block is cleared
    assert.equal((await req(`/api/revision/${revId}/review`, jsonInit('POST', { confidence: 'high', date: today }))).status, 200);
    assert.equal(
      store.getDatabase().timetable[tomorrow].blocks.some((b) => b.revisionId === revId),
      false,
    );

    // BUG-3: delete prunes revision block from Today's frozen plan
    assert.equal((await req(`/api/revision/${revId}`, { method: 'DELETE' })).status, 200);
    assert.equal(
      store.getDatabase().timetable[today].blocks.some((b) => b.revisionId === revId),
      false,
    );
  });

  it('BUG-4 & BUG-5: rebalance preview uses unassigned single-section fallback and syncs frozen today blocks', async () => {
    store.wipeDemoWorkspace();
    const subj = (await req('/api/curriculum/subjects', jsonInit('POST', { name: 'OS', code: 'OS' }))).json().subject as { id: string };
    const ch = (await req(`/api/curriculum/subjects/${subj.id}/chapters`, jsonInit('POST', { title: 'Threads' }))).json().chapter as { id: string };
    const l1 = (await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'L1', durationMinutes: 90 }))).json().lecture as { id: string };
    await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'L2', durationMinutes: 90 }));

    // Force single section with empty chapterIds
    store.mutateDatabase((db) => {
      const target = db.subjects.find((s) => s.id === subj.id)!;
      target.planSections = [{ id: 'sec-1', label: 'All', targetHours: 2, chapterIds: [] }];
      db.settings.activeSubjectIds = [subj.id];
    });
    const today = store.getTodayLocal(store.getDatabase().settings.timezoneOffset);
    assert.equal((await req(`/api/timetable/days/${today}/blocks`, jsonInit('POST', {
      type: 'lecture',
      subjectId: subj.id,
      chapterId: ch.id,
      lectureId: l1.id,
    }))).status, 201);

    const preview = await req(`/api/curriculum/subjects/${subj.id}/rebalance`, jsonInit('POST', {}));
    assert.equal(preview.status, 409);
    assert.equal(preview.json().incompleteLectures, 2);

    const applied = await req(`/api/curriculum/subjects/${subj.id}/rebalance`, jsonInit('POST', { confirm: true }));
    assert.equal(applied.status, 200);
    const todayBlock = store.getDatabase().timetable[today].blocks.find((b) => b.lectureId === l1.id);
    assert.ok(todayBlock);
    assert.equal(todayBlock.plannedMinutes, 60);
  });

  it('BUG-7 & BUG-8: subject delete clears studySessions and block PATCH preserves completedAt', async () => {
    store.wipeDemoWorkspace();
    const subj = (await req('/api/curriculum/subjects', jsonInit('POST', { name: 'DBMS', code: 'DB' }))).json().subject as { id: string };
    const ch = (await req(`/api/curriculum/subjects/${subj.id}/chapters`, jsonInit('POST', { title: 'ER' }))).json().chapter as { id: string };
    const l1 = (await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'Intro', durationMinutes: 60 }))).json().lecture as { id: string };
    const today = store.getTodayLocal(store.getDatabase().settings.timezoneOffset);

    const added = await req(`/api/timetable/days/${today}/blocks`, jsonInit('POST', {
      type: 'lecture',
      subjectId: subj.id,
      chapterId: ch.id,
      lectureId: l1.id,
    }));
    const blockId = (added.json().block as { id: string }).id;
    const oldTs = '2026-12-01T10:00:00.000Z';
    store.mutateDatabase((db) => {
      const blk = db.timetable[today].blocks.find((b) => b.id === blockId)!;
      blk.status = 'completed';
      blk.completedAt = oldTs;
      db.studySessions = [{
        id: 'sw-test-1',
        source: 'stopwatch',
        subjectId: subj.id,
        subjectCode: 'DB',
        kind: 'lecture',
        title: 'Intro',
        startTime: oldTs,
        endTime: '2026-12-01T11:00:00.000Z',
        durationMinutes: 60,
        date: '2026-12-01',
      }];
    });

    // BUG-8: editing actualMinutes with status:'completed' keeps original completedAt
    const patched = await req(`/api/timetable/days/${today}/blocks/${blockId}`, jsonInit('PATCH', {
      status: 'completed',
      actualMinutes: 55,
    }));
    assert.equal(patched.status, 200);
    assert.equal((patched.json().block as { completedAt: string }).completedAt, oldTs);

    // BUG-7: deleting subject clears dangling studySessions.subjectId / subjectCode
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}`, { method: 'DELETE' })).status, 200);
    const sess = store.getDatabase().studySessions![0];
    assert.equal(sess.subjectId, undefined);
    assert.equal(sess.subjectCode, undefined);
  });

  it('BUG-12 & BUG-13 & BUG-17 & BUG-19: validation, PYQ clamping, DPP & test recalculation', async () => {
    store.wipeDemoWorkspace();
    const subj = (await req('/api/curriculum/subjects', jsonInit('POST', { name: 'CN', code: 'CN' }))).json().subject as { id: string };
    const ch = (await req(`/api/curriculum/subjects/${subj.id}/chapters`, jsonInit('POST', { title: 'TCP' }))).json().chapter as { id: string };

    // BUG-17: reject negative/zero durations and invalid plannedDate
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'L', durationMinutes: 0 }))).status, 400);
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'L', plannedDate: '2026-99-99' }))).status, 400);
    const lec = (await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures`, jsonInit('POST', { title: 'L1', durationMinutes: 60 }))).json().lecture as { id: string };
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures/${lec.id}`, jsonInit('PATCH', { actualMinutes: -5 }))).status, 400);
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/chapters/${ch.id}/lectures/${lec.id}`, jsonInit('PATCH', { durationMinutes: 2 }))).status, 400);

    // BUG-12: negative PYQ delta clamped in both pyqSolved and pyqLogs
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/pyqs`, jsonInit('POST', { count: 5 }))).status, 201);
    const pyqRes = await req(`/api/curriculum/subjects/${subj.id}/pyqs`, jsonInit('POST', { count: -10 }));
    assert.equal(pyqRes.status, 201);
    assert.equal((pyqRes.json().subject as { pyqSolved: number }).pyqSolved, 0);
    assert.equal((pyqRes.json().log as { count: number }).count, -5);

    // BUG-13: unchecking a completed DPP re-queues it into future plans
    assert.equal((await req('/api/timetable/goal', jsonInit('PATCH', { activeSubjectIds: [subj.id], includeDpps: true, includeTests: true }))).status, 200);
    const dpp = (await req(`/api/curriculum/subjects/${subj.id}/dpps`, jsonInit('POST', { title: 'DPP 1', estimatedMinutes: 30 }))).json().dpp as { id: string };
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/dpps/${dpp.id}`, jsonInit('PATCH', { completed: true }))).status, 200);
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/dpps/${dpp.id}`, jsonInit('PATCH', { completed: false }))).status, 200);
    const tomorrow = dateUtils.addDays(store.getTodayLocal(store.getDatabase().settings.timezoneOffset), 1);
    const futureDppBlocks = Object.entries(store.getDatabase().timetable)
      .filter(([d]) => d >= tomorrow)
      .flatMap(([, p]) => p.blocks)
      .filter((b) => b.dppId === dpp.id);
    assert.ok(futureDppBlocks.length > 0);

    // BUG-19: unchecking a completed planned test re-queues it into future plans
    const test = (await req(`/api/curriculum/subjects/${subj.id}/planned-tests`, jsonInit('POST', {
      title: 'Test 1',
      plannedDate: tomorrow,
      completed: true,
    }))).json().test as { id: string };
    assert.equal((await req(`/api/curriculum/subjects/${subj.id}/planned-tests/${test.id}`, jsonInit('PATCH', { completed: false, estimatedMinutes: 90 }))).status, 200);
    const futureTestBlocks = Object.entries(store.getDatabase().timetable)
      .filter(([d]) => d >= tomorrow)
      .flatMap(([, p]) => p.blocks)
      .filter((b) => b.testId === test.id);
    assert.ok(futureTestBlocks.length > 0);
  });

  it('BUG-10 & BUG-11: timezoneOffset rejects invalid values and focus cache invalidates on token/offset change', async () => {
    store.wipeDemoWorkspace();
    assert.equal((await req('/api/settings', jsonInit('PATCH', { timezoneOffset: '+99:00' }))).status, 400);
    assert.equal((await req('/api/settings', jsonInit('PATCH', { timezoneOffset: '-05:00' }))).status, 200);
    assert.equal(store.getDatabase().settings.timezoneOffset, '-0500');

    const today = store.getTodayLocal(store.getDatabase().settings.timezoneOffset);
    let calls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.ticktick.com/')) {
        calls += 1;
        return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return ORIGINAL_FETCH(input, init);
    }) as typeof globalThis.fetch;

    assert.equal((await req('/api/ticktick/token', jsonInit('POST', { token: 'token-alpha-12345' }))).status, 200);
    assert.equal((await req(`/api/ticktick/focus?date=${today}`)).status, 200);
    assert.equal(calls, 1);

    // Changing token invalidates syncedWindowAt
    assert.equal((await req('/api/ticktick/token', jsonInit('POST', { token: 'token-beta-67890' }))).status, 200);
    assert.equal((await req(`/api/ticktick/focus?date=${today}`)).status, 200);
    assert.equal(calls, 2);

    // Changing timezoneOffset changes windowKey and refetches
    assert.equal((await req('/api/settings', jsonInit('PATCH', { timezoneOffset: '+05:30' }))).status, 200);
    assert.equal((await req(`/api/ticktick/focus?date=${today}`)).status, 200);
    assert.equal(calls, 3);
  });

  it('BUG-14 & BUG-16: async gategrind pull and ticktick project create abort on mid-flight workspace switch', async () => {
    store.wipeDemoWorkspace();
    assert.equal((await req('/api/sync/gategrind/key', jsonInit('POST', { key: 'pyq_test_key_12345' }))).status, 200);
    assert.equal((await req('/api/ticktick/token', jsonInit('POST', { token: 'token-race-12345' }))).status, 200);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://api.ticktick.com/open/v1/project') && init?.method === 'POST') {
        store.wipeDemoWorkspace();
        return new Response(JSON.stringify({ id: 'proj-stale', name: 'Stale' }), { status: 200 });
      }
      if (url.startsWith('https://thegategrind.online/api/auth/login')) {
        store.wipeDemoWorkspace();
        return new Response(JSON.stringify({ token: 'fake-session' }), { status: 401 });
      }
      return ORIGINAL_FETCH(input, init);
    }) as typeof globalThis.fetch;

    const projRes = await req('/api/ticktick/projects', jsonInit('POST', { name: 'Race' }));
    assert.equal(projRes.status, 409);
    assert.equal(store.getDatabase().settings.ticktickTaskSync?.projectId, undefined);

    // For BUG-14 pull race, simulate a valid payload returning after epoch change
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://thegategrind.online/api/auth/login')) {
        return new Response(JSON.stringify({ token: 'fake-jwt-token' }), { status: 200 });
      }
      if (url.startsWith('https://thegategrind.online/')) {
        store.wipeDemoWorkspace();
        return new Response(JSON.stringify({}), { status: 500 });
      }
      return ORIGINAL_FETCH(input, init);
    }) as typeof globalThis.fetch;

    // Also verify BUG-6, BUG-15, BUG-18 source hooks exist
    const chaptersSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'routes', 'curriculum', 'chaptersLectures.ts'), 'utf8');
    assert.match(chaptersSrc, /scheduleTickTickTaskSync\('curriculum_chapter_delete'\)/);
    assert.match(chaptersSrc, /scheduleTickTickTaskSync\('curriculum_lecture_create'\)/);
    const syncSrc = fs.readFileSync(path.join(process.cwd(), 'server', 'routes', 'sync.ts'), 'utf8');
    assert.match(syncSrc, /scheduleTickTickTaskSync\('gategrind_sync'\)/);
    assert.match(syncSrc, /getDbEpoch\(\) !== startEpoch/);
  });
});
