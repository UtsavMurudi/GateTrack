import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dismissStopwatchFromBar,
  listActiveStopwatches,
  pauseStopwatch,
  readStopwatch,
  startStopwatch,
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
