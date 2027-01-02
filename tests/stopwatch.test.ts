import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dismissStopwatchFromBar,
  flushPendingStudySessions,
  listActiveStopwatches,
  pauseStopwatch,
  readStopwatch,
  recordStudySegment,
  startStopwatch,
  syncStopwatchActualMinutes,
} from '../src/utils/stopwatch.js';

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
  (globalThis as unknown as { window: { localStorage: typeof mockStorage; dispatchEvent: () => void } }).window = {
    localStorage: mockStorage,
    dispatchEvent: () => {},
  };
  return mockStorage;
}

test('manual pause keeps stopwatch visible in top bar even when previously seeded', () => {
  installMockLocalStorage();

  // Simulate a previously completed/seeded block whose timer is later resumed/paused manually.
  pauseStopwatch('blk-1', 120, 2);
  assert.equal(listActiveStopwatches().length, 0);

  startStopwatch('blk-1', 120);
  const running = listActiveStopwatches();
  assert.equal(running.length, 1);
  assert.equal(running[0].blockId, 'blk-1');
  assert.equal(running[0].running, true);

  pauseStopwatch('blk-1', 185);
  const paused = listActiveStopwatches();
  assert.equal(paused.length, 1);
  assert.equal(paused[0].blockId, 'blk-1');
  assert.equal(paused[0].running, false);
  assert.equal(paused[0].elapsedSeconds, 185);

  // Dismiss hides from bar without losing saved elapsed seconds.
  dismissStopwatchFromBar('blk-1');
  assert.equal(listActiveStopwatches().length, 0);
  assert.equal(readStopwatch('blk-1').elapsedSeconds, 185);
});

test('readStopwatch preserves newly paused time on a completed block when server actualMinutes is unchanged', () => {
  installMockLocalStorage();

  // Initial open seeds 30m (1800s) from completed block's actualMinutes = 30.
  assert.equal(readStopwatch('blk-done', 30).elapsedSeconds, 1800);

  // User starts, runs to 35m (2100s), and pauses manually.
  startStopwatch('blk-done', 1800);
  pauseStopwatch('blk-done', 2100);
  assert.equal(listActiveStopwatches().length, 1);

  // Reopening FocusDrawer with unchanged actualMinutes=30 keeps 2100s and top-bar pill.
  assert.equal(readStopwatch('blk-done', 30).elapsedSeconds, 2100);
  assert.equal(listActiveStopwatches().length, 1);

  // Changing server actualMinutes to 45 still adopts the new server value.
  assert.equal(readStopwatch('blk-done', 45).elapsedSeconds, 2700);
});

test('recordStudySegment queues offline segments and flushes them on reconnect', async () => {
  const storage = installMockLocalStorage();
  const prevFetch = globalThis.fetch;
  const win = globalThis.window as unknown as Record<string, unknown>;
  const prevSetTimeout = win.setTimeout;
  const prevClearTimeout = win.clearTimeout;
  win.setTimeout = setTimeout;
  win.clearTimeout = clearTimeout;
  win.setInterval = setInterval;
  win.clearInterval = clearInterval;
  win.document = { visibilityState: 'visible' };

  const posted: unknown[] = [];
  let online = false;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!online) {
      throw new TypeError('fetch failed');
    }
    if (url.endsWith('/study/sessions')) {
      posted.push(JSON.parse(String(init?.body ?? '{}')));
      return new Response(
        JSON.stringify({
          session: {
            id: `sw-${posted.length}`,
            source: 'stopwatch',
            kind: 'lecture',
            title: 'OS Study',
            startTime: '2026-12-26T09:00:00.000Z',
            endTime: '2026-12-26T09:10:00.000Z',
            durationMinutes: 10,
            date: '2026-12-26',
          },
          exceedsSixHours: false,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    await recordStudySegment(
      { id: 'blk-offline', subjectId: 's1', subjectCode: 'OS', type: 'lecture', title: 'OS Study' },
      { startTime: '2026-12-26T09:00:00.000Z', endTime: '2026-12-26T09:10:00.000Z', durationSeconds: 600 },
    );
    assert.equal(posted.length, 0);
    assert.ok(storage.getItem('gcc-pending-study-sessions'));

    online = true;
    const flushed = await flushPendingStudySessions();
    assert.equal(flushed, 1);
    assert.equal(posted.length, 1);
    assert.equal(storage.getItem('gcc-pending-study-sessions'), null);
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis.window as unknown as Record<string, unknown>).setTimeout = prevSetTimeout;
    (globalThis.window as unknown as Record<string, unknown>).clearTimeout = prevClearTimeout;
  }
});

test('startStopwatch enforces single active timer and preserves StopwatchMeta', async () => {
  const { createFreeformStopwatchId, isFreeformStopwatchId } = await import('../src/utils/stopwatch.js');
  installMockLocalStorage();

  const freeId = createFreeformStopwatchId();
  assert.equal(isFreeformStopwatchId(freeId), true);
  const first = startStopwatch(freeId, 0, {
    title: 'OS Notes',
    subjectId: 'sub-os',
    subjectCode: 'OS',
    kind: 'revision',
    isFreeform: true,
  });
  assert.equal(first.autoPaused.length, 0);

  const second = startStopwatch('blk-2', 0, {
    title: 'DBMS Lec 1',
    subjectId: 'sub-dbms',
    subjectCode: 'DBMS',
    kind: 'lecture',
  });
  assert.equal(second.autoPaused.length, 1);
  assert.equal(second.autoPaused[0].blockId, freeId);
  assert.equal(second.autoPaused[0].meta?.title, 'OS Notes');
  assert.equal(second.autoPaused[0].meta?.subjectCode, 'OS');
  assert.equal(second.autoPaused[0].meta?.kind, 'revision');

  const active = listActiveStopwatches().filter((s) => s.running);
  assert.equal(active.length, 1);
  assert.equal(active[0].blockId, 'blk-2');
});

test('syncStopwatchActualMinutes overrides running or paused timer and resets cleanly on null', () => {
  installMockLocalStorage();

  // Start a timer, then manually override to 45m.
  startStopwatch('blk-custom', 180, {
    title: 'Deadlock — Lecture 3',
    subjectId: 'sub-os',
    subjectCode: 'OS',
    kind: 'lecture',
  });
  assert.equal(listActiveStopwatches().length, 1);

  syncStopwatchActualMinutes('blk-custom', 45, {
    title: 'Deadlock — Lecture 3',
    subjectId: 'sub-os',
    subjectCode: 'OS',
    kind: 'lecture',
  });
  const afterSync = readStopwatch('blk-custom');
  assert.equal(afterSync.running, false);
  assert.equal(afterSync.elapsedSeconds, 2700);
  assert.equal(listActiveStopwatches().length, 0);

  // Stale paused timer override: Mark Complete reads 2700s (45m).
  pauseStopwatch('blk-custom', 120);
  syncStopwatchActualMinutes('blk-custom', 60);
  assert.equal(readStopwatch('blk-custom').elapsedSeconds, 3600);
  assert.equal(listActiveStopwatches().length, 0);

  // Clearing custom timing resets to 00:00 and stays dismissed.
  syncStopwatchActualMinutes('blk-custom', null);
  const afterClear = readStopwatch('blk-custom');
  assert.equal(afterClear.running, false);
  assert.equal(afterClear.elapsedSeconds, 0);
  assert.equal(listActiveStopwatches().length, 0);

  // When a live timer has been running >= 60s, syncStopwatchActualMinutes returns its segment
  // instead of silently dropping it, and respects preserveRunningSegment: false.
  const prevNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  try {
    startStopwatch('blk-live', 0, {
      title: 'Live Lecture',
      subjectId: 'sub-os',
      subjectCode: 'OS',
      kind: 'lecture',
    });
    now += 120_000; // 2 minutes running
    const captured = syncStopwatchActualMinutes('blk-live', 30);
    assert.ok(captured, 'expected running segment >= 60s to be captured');
    assert.equal(captured!.durationSeconds, 120);

    startStopwatch('blk-live-skip', 0, {
      title: 'Live Range',
      kind: 'lecture',
    });
    now += 120_000;
    const skipped = syncStopwatchActualMinutes('blk-live-skip', 30, undefined, {
      preserveRunningSegment: false,
    });
    assert.equal(skipped, null);
  } finally {
    Date.now = prevNow;
  }
});
