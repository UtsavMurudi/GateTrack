import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';

const TRACKER_PATH = path.resolve(process.cwd(), 'extension', 'content', 'gategrind-tracker.js');
const TRACKER_SOURCE = fs.readFileSync(TRACKER_PATH, 'utf-8');

type Listener = (...args: unknown[]) => unknown;

interface EnvOptions {
  visibilityState?: 'visible' | 'hidden';
  token?: string | null;
  nowMs?: number;
  lastSyncedAt?: string;
  fetchImpl?: (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; status: number }>;
  extractImpl?: () => Promise<Record<string, unknown>>;
}

function loadTracker(opts: EnvOptions = {}) {
  let currentNow = opts.nowMs ?? Date.parse('2026-12-24T08:00:00.000Z');
  const storage = new Map<string, string>();
  if (opts.token !== null) {
    storage.set('pyq-gate-token', opts.token ?? 'secret-jwt-value');
  }
  if (opts.lastSyncedAt !== undefined) {
    storage.set('gcc-gategrind-last-auto-sync-at', opts.lastSyncedAt);
  }

  const docListeners = new Map<string, Listener[]>();
  const winListeners = new Map<string, Listener[]>();
  const messageListeners: Listener[] = [];
  const intervals: Array<{ fn: Listener; ms: number }> = [];
  const fetchCalls: Array<{ url: string; init?: Record<string, unknown> }> = [];
  let extractCalls = 0;

  const doc = {
    visibilityState: opts.visibilityState ?? 'visible',
    addEventListener(event: string, fn: Listener) {
      const list = docListeners.get(event) ?? [];
      list.push(fn);
      docListeners.set(event, list);
    },
  };

  const sandbox: Record<string, unknown> = {
    location: { hostname: 'thegategrind.online' },
    document: doc,
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    Date: {
      now: () => currentNow,
    },
    setTimeout,
    clearTimeout,
    setInterval(fn: Listener, ms: number) {
      intervals.push({ fn, ms });
      return intervals.length;
    },
    AbortController,
    browser: {
      runtime: {
        onMessage: {
          addListener(fn: Listener) {
            messageListeners.push(fn);
          },
        },
      },
    },
    addEventListener(event: string, fn: Listener) {
      const list = winListeners.get(event) ?? [];
      list.push(fn);
      winListeners.set(event, list);
    },
    __GCC_EXTRACT_GATEGRIND__: async () => {
      extractCalls += 1;
      if (opts.extractImpl) return opts.extractImpl();
      return {
        source: 'thegategrind.online',
        strategy: 'api-v1',
        apiVersion: 1,
        subjects: [{ name: 'Algorithms', pyqSolved: 5, pyqTotal: 100 }],
      };
    },
    fetch: async (url: string, init?: Record<string, unknown>) => {
      fetchCalls.push({ url, init });
      if (opts.fetchImpl) return opts.fetchImpl(url, init);
      return { ok: true, status: 200 };
    },
    console: { warn: () => undefined, log: () => undefined, error: () => undefined },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  vm.runInNewContext(TRACKER_SOURCE, sandbox, { filename: 'gategrind-tracker.js' });

  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

  return {
    fetchCalls,
    getExtractCalls: () => extractCalls,
    storage,
    setNow: (ms: number) => {
      currentNow = ms;
    },
    setVisibility: (state: 'visible' | 'hidden') => {
      doc.visibilityState = state;
      for (const fn of docListeners.get('visibilitychange') ?? []) fn();
    },
    triggerFocus: () => {
      for (const fn of winListeners.get('focus') ?? []) fn();
    },
    triggerIntervals: () => {
      for (const item of intervals) item.fn();
    },
    getIntervals: () => intervals,
    sendMessage: (message: Record<string, unknown>) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const listener = messageListeners[0];
        assert.ok(listener, 'Expected runtime.onMessage listener to be registered');
        listener(message, {}, resolve);
      }),
    flush,
  };
}

test('gategrind-tracker auto-syncs once on visible load, throttles for 5 min, and syncs again after cooldown', async () => {
  const start = Date.parse('2026-12-24T08:00:00.000Z');
  const env = loadTracker({ nowMs: start });
  await env.flush();

  assert.equal(env.getExtractCalls(), 1);
  assert.equal(env.fetchCalls.length, 1);
  assert.equal(env.fetchCalls[0].url, 'http://127.0.0.1:3001/api/sync/preview/gategrind');
  const body = String(env.fetchCalls[0].init?.body ?? '');
  assert.ok(!body.includes('secret-jwt-value'));

  // Within 5-minute cooldown, focus / visibility events do not re-sync.
  env.setNow(start + 2 * 60 * 1000);
  env.triggerFocus();
  env.setVisibility('visible');
  await env.flush();
  assert.equal(env.getExtractCalls(), 1);
  assert.equal(env.fetchCalls.length, 1);

  // Manual popup message bypasses the throttle.
  const manualRes = await env.sendMessage({ type: 'GCC_EXTRACT_GATEGRIND' });
  assert.equal(manualRes.ok, true);
  assert.equal(env.getExtractCalls(), 2);

  // After cooldown passes, refocus triggers another auto-sync.
  env.setNow(start + 5 * 60 * 1000 + 1);
  env.triggerFocus();
  await env.flush();
  assert.equal(env.getExtractCalls(), 3);
  assert.equal(env.fetchCalls.length, 2);

  // Periodic 60s check also triggers after cooldown without needing focus.
  assert.ok(env.getIntervals().some((i) => i.ms === 60 * 1000));
  env.setNow(start + 7 * 60 * 1000);
  env.triggerIntervals();
  await env.flush();
  assert.equal(env.getExtractCalls(), 3);
  env.setNow(start + 10 * 60 * 1000 + 2);
  env.triggerIntervals();
  await env.flush();
  assert.equal(env.getExtractCalls(), 4);
  assert.equal(env.fetchCalls.length, 3);
});

test('gategrind-tracker skips auto-sync when hidden, signed out, or offline without throwing', async () => {
  const hiddenEnv = loadTracker({ visibilityState: 'hidden' });
  await hiddenEnv.flush();
  assert.equal(hiddenEnv.getExtractCalls(), 0);
  assert.equal(hiddenEnv.fetchCalls.length, 0);

  const signedOutEnv = loadTracker({ token: null });
  await signedOutEnv.flush();
  assert.equal(signedOutEnv.getExtractCalls(), 0);
  assert.equal(signedOutEnv.fetchCalls.length, 0);

  const offlineEnv = loadTracker({
    fetchImpl: async () => {
      throw new Error('ECONNREFUSED');
    },
  });
  await offlineEnv.flush();
  assert.equal(offlineEnv.getExtractCalls(), 1);
  assert.equal(offlineEnv.fetchCalls.length, 1);
});

test('generated userscript has Violentmonkey metadata, uses GM_xmlhttpRequest, throttles 5 min, and never leaks token', async () => {
  const userscriptPath = path.resolve(process.cwd(), 'extension', 'gcc-gategrind-autosync.user.js');
  const userscriptSource = fs.readFileSync(userscriptPath, 'utf-8');

  assert.match(userscriptSource, /@match\s+https:\/\/thegategrind\.online\/\*/);
  assert.match(userscriptSource, /@grant\s+GM_xmlhttpRequest/);
  assert.match(userscriptSource, /@connect\s+127\.0\.0\.1/);
  assert.match(userscriptSource, /@run-at\s+document-idle/);

  let currentNow = Date.parse('2026-12-24T08:00:00.000Z');
  const storage = new Map<string, string>([['pyq-gate-token', 'secret-jwt-value']]);
  const docListeners = new Map<string, Listener[]>();
  const winListeners = new Map<string, Listener[]>();
  const intervals: Array<{ fn: Listener; ms: number }> = [];
  const gmCalls: Array<Record<string, unknown>> = [];

  const mockJson = (data: unknown) => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify(data),
  });

  const sandbox: Record<string, unknown> = {
    location: {
      hostname: 'thegategrind.online',
      origin: 'https://thegategrind.online',
      href: 'https://thegategrind.online/',
    },
    document: {
      title: 'The GATE Grind',
      visibilityState: 'visible',
      addEventListener(event: string, fn: Listener) {
        const list = docListeners.get(event) ?? [];
        list.push(fn);
        docListeners.set(event, list);
      },
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storage.set(key, String(value));
      },
    },
    Date: Object.assign(function (...args: unknown[]) {
      return args.length === 0 ? new Date(currentNow) : new Date(args[0] as string);
    }, {
      now: () => currentNow,
      parse: Date.parse,
    }),
    URL,
    setTimeout,
    clearTimeout,
    setInterval(fn: Listener, ms: number) {
      intervals.push({ fn, ms });
      return intervals.length;
    },
    AbortController,
    addEventListener(event: string, fn: Listener) {
      const list = winListeners.get(event) ?? [];
      list.push(fn);
      winListeners.set(event, list);
    },
    GM_xmlhttpRequest(opts: Record<string, unknown>) {
      gmCalls.push(opts);
      const onload = opts.onload as ((res: { status: number }) => void) | undefined;
      onload?.({ status: 200 });
    },
    fetch: async (url: string) => {
      if (url.endsWith('/api/auth/me')) return mockJson({ id: 1, targetPapers: ['CS'] });
      if (url.endsWith('/api/users/me/stats')) return mockJson({ accuracyPercent: 80, totalAttempts: 1, correctAttempts: 1 });
      if (url.endsWith('/api/users/me/activity')) return mockJson({ currentStreak: 1, longestStreak: 1 });
      if (url.endsWith('/api/subjects')) return mockJson([{ id: 10, name: 'Algorithms', retired: false }]);
      if (url.endsWith('/api/aptitude/attempts')) return mockJson({ total: 1, attempts: [], topics: [] });
      if (url.endsWith('/api/aptitude/daily')) return mockJson({ date: '2026-12-24', today: { done: true }, week: [] });
      if (url.endsWith('/api/lists')) return mockJson([]);
      if (url.endsWith('/api/checkpoints/me')) return mockJson([]);
      if (url.endsWith('/api/exams')) return mockJson([{ branchCode: 'CS', branch: 'Computer Science' }]);
      if (url.includes('/api/users/me/attempts')) return mockJson({ content: [], last: true });
      if (url.includes('/api/users/me/statistics/tests')) return mockJson([]);
      if (url.endsWith('/subject-tests/catalog.json')) return mockJson({ subjects: [] });
      if (url.endsWith('/api/subject-tests/results')) return mockJson({ results: {} });
      if (url.includes('/api/syllabus')) {
        return mockJson({
          subjects: [{ id: 10, name: 'Algorithms', weight: 10, topics: [{ id: 1, name: 'Basics', questionCount: 10 }], checkpoints: [] }],
        });
      }
      if (url.includes('/api/mocks')) return mockJson([]);
      return { ok: false, status: 404, text: async () => '' };
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;

  vm.runInNewContext(userscriptSource, sandbox, { filename: 'gcc-gategrind-autosync.user.js' });
  await new Promise<void>((resolve) => setTimeout(resolve, 40));

  assert.equal(gmCalls.length, 1);
  assert.equal(gmCalls[0].url, 'http://127.0.0.1:3001/api/sync/preview/gategrind');
  assert.ok(!String(gmCalls[0].data ?? '').includes('secret-jwt-value'));

  // Within 5 min, focus bounce does not resend.
  currentNow += 2 * 60 * 1000;
  for (const fn of winListeners.get('focus') ?? []) fn();
  await new Promise<void>((resolve) => setTimeout(resolve, 20));
  assert.equal(gmCalls.length, 1);

  // After 5 min, focus sends again.
  currentNow += 3 * 60 * 1000 + 1;
  for (const fn of winListeners.get('focus') ?? []) fn();
  await new Promise<void>((resolve) => setTimeout(resolve, 40));
  assert.equal(gmCalls.length, 2);

  // Periodic 60s check fires after cooldown without needing a focus event.
  assert.ok(intervals.some((i) => i.ms === 60 * 1000));
  currentNow += 5 * 60 * 1000 + 1;
  for (const item of intervals) item.fn();
  await new Promise<void>((resolve) => setTimeout(resolve, 40));
  assert.equal(gmCalls.length, 3);
});

test('gategrind-tracker backs off only 60s on failed POST instead of burning full 5-min cooldown', async () => {
  const start = Date.parse('2026-12-24T08:00:00.000Z');
  let failOnce = true;
  const env = loadTracker({
    nowMs: start,
    fetchImpl: async () => {
      if (failOnce) {
        failOnce = false;
        return { ok: false, status: 503 };
      }
      return { ok: true, status: 200 };
    },
  });
  await env.flush();
  assert.equal(env.fetchCalls.length, 1);

  // Within 60s backoff, does not retry yet.
  env.setNow(start + 30 * 1000);
  env.triggerIntervals();
  await env.flush();
  assert.equal(env.fetchCalls.length, 1);

  // After 60s (still well inside 5 min!), retries and succeeds.
  env.setNow(start + 61 * 1000);
  env.triggerIntervals();
  await env.flush();
  assert.equal(env.fetchCalls.length, 2);

  // Now that it succeeded, full 5-min cooldown applies.
  env.setNow(start + 2 * 60 * 1000);
  env.triggerIntervals();
  await env.flush();
  assert.equal(env.fetchCalls.length, 2);
});
