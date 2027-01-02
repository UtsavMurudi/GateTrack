import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';
import { localDateTimeToUtcIso } from '../src/utils/format.js';
import {
  flushPendingStudySessions,
  listActiveStopwatches,
  readStopwatch,
  recordStudySegment,
  startStopwatch,
} from '../src/utils/stopwatch.js';

const ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function createFakeStorage(options?: { throwOnSet?: boolean; throwOnGet?: boolean }) {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      if (options?.throwOnGet) throw new Error('SecurityError: storage blocked');
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (options?.throwOnSet) throw new Error('QuotaExceededError: storage full');
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };
}

function transpileCommonJs(source: string, fileName: string): string {
  return ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;
}

interface HookInstance<T> {
  render: () => T;
  unmount: () => void;
}

interface HookRuntime {
  react: {
    useState: <S>(init: S | (() => S)) => [S, (next: S | ((prev: S) => S)) => void];
    useRef: <R>(init: R) => { current: R };
    useCallback: <F extends (...args: never[]) => unknown>(fn: F, deps: readonly unknown[]) => F;
    useEffect: (fn: () => void | (() => void), deps?: readonly unknown[]) => void;
    useMemo: <M>(fn: () => M, deps: readonly unknown[]) => M;
  };
  mount: <T>(hook: () => T) => HookInstance<T>;
}

function createHookRuntime(): HookRuntime {
  let activeSlots: Array<{ kind: string; value?: unknown; deps?: readonly unknown[]; cleanup?: () => void }> = [];
  let slotIdx = 0;

  const depsChanged = (prev: readonly unknown[] | undefined, next: readonly unknown[] | undefined) => {
    if (!prev || !next) return true;
    if (prev.length !== next.length) return true;
    return prev.some((v, i) => !Object.is(v, next[i]));
  };

  const react = {
    useState<S>(init: S | (() => S)): [S, (next: S | ((prev: S) => S)) => void] {
      const i = slotIdx++;
      if (!activeSlots[i]) {
        activeSlots[i] = {
          kind: 'state',
          value: typeof init === 'function' ? (init as () => S)() : init,
        };
      }
      const slots = activeSlots;
      const setState = (next: S | ((prev: S) => S)) => {
        const cur = slots[i].value as S;
        slots[i].value = typeof next === 'function' ? (next as (prev: S) => S)(cur) : next;
      };
      return [activeSlots[i].value as S, setState];
    },
    useRef<R>(init: R): { current: R } {
      const i = slotIdx++;
      if (!activeSlots[i]) {
        activeSlots[i] = { kind: 'ref', value: { current: init } };
      }
      return activeSlots[i].value as { current: R };
    },
    useCallback<F extends (...args: never[]) => unknown>(fn: F, deps: readonly unknown[]): F {
      const i = slotIdx++;
      const slot = activeSlots[i];
      if (!slot || depsChanged(slot.deps, deps)) {
        activeSlots[i] = { kind: 'callback', value: fn, deps };
      }
      return activeSlots[i].value as F;
    },
    useMemo<M>(fn: () => M, deps: readonly unknown[]): M {
      const i = slotIdx++;
      const slot = activeSlots[i];
      if (!slot || depsChanged(slot.deps, deps)) {
        activeSlots[i] = { kind: 'memo', value: fn(), deps };
      }
      return activeSlots[i].value as M;
    },
    useEffect(fn: () => void | (() => void), deps?: readonly unknown[]): void {
      const i = slotIdx++;
      const slot = activeSlots[i];
      if (!slot || depsChanged(slot.deps, deps)) {
        slot?.cleanup?.();
        const cleanup = fn();
        activeSlots[i] = {
          kind: 'effect',
          deps,
          cleanup: typeof cleanup === 'function' ? cleanup : undefined,
        };
      }
    },
  };

  return {
    react,
    mount<T>(hook: () => T): HookInstance<T> {
      const slots: typeof activeSlots = [];
      return {
        render() {
          activeSlots = slots;
          slotIdx = 0;
          return hook();
        },
        unmount() {
          for (const slot of slots) {
            slot?.cleanup?.();
          }
        },
      };
    },
  };
}

function loadSw(mockCaches: {
  match: (req: unknown) => Promise<Response | undefined>;
  open: (name: string) => Promise<{ addAll: (urls: string[]) => Promise<void>; put: (k: unknown, v: Response) => Promise<void> }>;
  keys: () => Promise<string[]>;
  delete: (name: string) => Promise<boolean>;
}, mockFetch: (req: Request | string) => Promise<Response>) {
  const listeners = new Map<string, (event: unknown) => void>();
  const swSource = readRepoFile('public/sw.js');
  const context = {
    URL,
    Response,
    Promise,
    fetch: mockFetch,
    caches: mockCaches,
    self: {
      location: { origin: 'https://gatetrack.test' },
      addEventListener(type: string, fn: (event: unknown) => void) {
        listeners.set(type, fn);
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    },
  };
  vm.runInNewContext(swSource, context, { filename: 'public/sw.js' });
  const cacheNameMatch = swSource.match(/const CACHE_NAME = '([^']+)'/);
  return {
    cacheName: cacheNameMatch?.[1] ?? '',
    dispatchFetch(request: { url: string; method: string; mode: string }) {
      const waitUntilPromises: Array<Promise<unknown>> = [];
      let responded: Promise<Response> | undefined;
      const event = {
        request,
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(p);
        },
        respondWith(p: Promise<Response>) {
          responded = Promise.resolve(p);
        },
      };
      listeners.get('fetch')?.(event);
      return { responded, waitUntilPromises };
    },
  };
}

function makeBasicResponse(body: string, contentType: string, status = 200): Response {
  const res = new Response(body, { status, headers: { 'content-type': contentType } });
  Object.defineProperty(res, 'type', { value: 'basic' });
  return res;
}

test('PUB-C1-1: sw.js awaits offline navigation fallbacks (/index.html -> / -> Response.error)', async () => {
  const rootFallback = makeBasicResponse('root-shell', 'text/html');
  let cacheMap = new Map<string, Response>([['/', rootFallback]]);

  const sw = loadSw(
    {
      match: async (req) => {
        const key = typeof req === 'string' ? req : (req as { url: string }).url;
        return cacheMap.get(key);
      },
      open: async () => ({
        addAll: async () => {},
        put: async (k, v) => {
          const key = typeof k === 'string' ? k : (k as { url: string }).url;
          cacheMap.set(key, v);
        },
      }),
      keys: async () => [],
      delete: async () => false,
    },
    async () => {
      throw new TypeError('offline');
    },
  );

  // Case 1: /index.html missing, '/' present -> serves '/'
  const r1 = sw.dispatchFetch({ url: 'https://gatetrack.test/timetable', method: 'GET', mode: 'navigate' });
  assert.ok(r1.responded);
  const res1 = await r1.responded;
  assert.equal(await res1.text(), 'root-shell');

  // Case 2: cache completely empty -> returns Response.error() instead of undefined
  cacheMap = new Map();
  const r2 = sw.dispatchFetch({ url: 'https://gatetrack.test/timetable', method: 'GET', mode: 'navigate' });
  assert.ok(r2.responded);
  const res2 = await r2.responded;
  assert.equal(res2.type, 'error');
});

test('PUB-C1-2: sw.js uses stale-while-revalidate for mutable assets and bumps CACHE_NAME', async () => {
  const cacheMap = new Map<string, Response>([
    ['https://gatetrack.test/fonts/fonts.css', makeBasicResponse('old-css', 'text/css')],
    ['https://gatetrack.test/assets/app-abc123.js', makeBasicResponse('cached-js', 'application/javascript')],
  ]);
  const fetchedUrls: string[] = [];

  const sw = loadSw(
    {
      match: async (req) => {
        const key = typeof req === 'string' ? req : (req as { url: string }).url;
        return cacheMap.get(key);
      },
      open: async () => ({
        addAll: async () => {},
        put: async (k, v) => {
          const key = typeof k === 'string' ? k : (k as { url: string }).url;
          cacheMap.set(key, v);
        },
      }),
      keys: async () => [],
      delete: async () => false,
    },
    async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      fetchedUrls.push(url);
      if (url.endsWith('/fonts/fonts.css')) {
        return makeBasicResponse('new-css', 'text/css');
      }
      return makeBasicResponse('new-js', 'application/javascript');
    },
  );

  assert.notEqual(sw.cacheName, 'gcc-static-v5');

  // Mutable unhashed asset returns cached immediately AND refreshes cache in background
  const mutable = sw.dispatchFetch({
    url: 'https://gatetrack.test/fonts/fonts.css',
    method: 'GET',
    mode: 'cors',
  });
  assert.ok(mutable.responded);
  assert.equal(await (await mutable.responded).text(), 'old-css');
  await Promise.all(mutable.waitUntilPromises);
  assert.ok(fetchedUrls.includes('https://gatetrack.test/fonts/fonts.css'));
  assert.equal(await cacheMap.get('https://gatetrack.test/fonts/fonts.css')?.text(), 'new-css');

  // Immutable hashed asset stays cache-first without hitting network
  fetchedUrls.length = 0;
  const immutable = sw.dispatchFetch({
    url: 'https://gatetrack.test/assets/app-abc123.js',
    method: 'GET',
    mode: 'cors',
  });
  assert.ok(immutable.responded);
  assert.equal(await (await immutable.responded).text(), 'cached-js');
  await Promise.all(immutable.waitUntilPromises);
  assert.equal(fetchedUrls.length, 0);
});

test('SRC-C1-1: App.tsx clears stale pyqDeepLink when switching back to #pyq or launching pyq-grind walkthrough', () => {
  const src = readRepoFile('src/App.tsx');
  const setActiveTabMatch = src.match(/const setActiveTab = useCallback\(([\s\S]*?\n  \}), \[\]\);/);
  assert.ok(setActiveTabMatch, 'expected setActiveTab definition');

  const cleared: unknown[] = [];
  const replaced: string[] = [];
  const fakeWindow = {
    location: { hash: '#dashboard' },
    history: {
      replaceState(_s: unknown, _t: string, url: string) {
        replaced.push(url);
        fakeWindow.location.hash = url;
      },
    },
  };
  const compiled = transpileCommonJs(
    `type NavKey = string; const setActiveTab = ${setActiveTabMatch[1]}; exports.setActiveTab = setActiveTab;`,
    'app-set-tab.ts',
  );
  const mod = { exports: {} as { setActiveTab: (next: string) => void } };
  new Function(
    'exports',
    'setActiveTabState',
    'writeStringPref',
    'ACTIVE_TAB_KEY',
    'setPyqDeepLink',
    'window',
    compiled,
  )(
    mod.exports,
    () => {},
    () => {},
    'gcc-active-tab',
    (v: Record<string, never>) => cleared.push(v),
    fakeWindow,
  );
  mod.exports.setActiveTab('pyq');
  assert.equal(cleared.length, 1);
  assert.deepEqual(cleared[0], {});
  assert.deepEqual(replaced, ['#pyq']);

  // Launching pyq-grind walkthrough also resets pyqDeepLink even when already on #pyq?subTab=bank
  assert.match(src, /if \(item\.id === 'pyq-grind'\)\s*\{\s*setPyqDeepLink\(\{\}\);/);
});

test('SRC-C1-2: App.tsx handleWipeDemo guards against concurrent busyAction', async () => {
  const src = readRepoFile('src/App.tsx');
  const wipeMatch = src.match(/const handleWipeDemo = async \(\) => \{([\s\S]*?)\n  \};/);
  assert.ok(wipeMatch, 'expected handleWipeDemo definition');

  let postCalls = 0;
  let busySetCalls = 0;
  const runWipe = new Function(
    'busyAction',
    'setBusyAction',
    'api',
    'onboardingAutoShownRef',
    'loadBootstrap',
    'notify',
    'IS_DEMO_MODE',
    `return async () => {${wipeMatch[1]}};`,
  ) as (
    busy: string | null,
    setBusy: (v: string | null) => void,
    api: { post: () => Promise<void> },
    ref: { current: boolean },
    load: () => Promise<void>,
    notify: () => void,
    demo: boolean,
  ) => () => Promise<void>;

  await runWipe(
    'import',
    () => {
      busySetCalls += 1;
    },
    {
      post: async () => {
        postCalls += 1;
      },
    },
    { current: true },
    async () => {},
    () => {},
    false,
  )();

  assert.equal(postCalls, 0);
  assert.equal(busySetCalls, 0);
});

test('SRC-C1-3: main.tsx prevents infinite vite:preloadError reload loop when localStorage is blocked', () => {
  const src = readRepoFile('src/main.tsx');
  const start = src.indexOf('// Recover once');
  const end = src.indexOf("if ('serviceWorker' in navigator");
  assert.ok(start >= 0 && end > start, 'expected preloadError handler block');
  const snippet = transpileCommonJs(src.slice(start, end), 'main-preload.ts');

  // Case 1: localStorage throws, window.name persists -> reloads exactly once within 15s
  let reloadCount = 0;
  const listeners = new Map<string, (ev: { preventDefault: () => void }) => void>();
  const blockedWindow = {
    name: '',
    location: {
      reload() {
        reloadCount += 1;
      },
    },
    addEventListener(type: string, fn: (ev: { preventDefault: () => void }) => void) {
      listeners.set(type, fn);
    },
  };
  let nowMs = 1_700_000_000_000;
  vm.runInNewContext(snippet, {
    window: blockedWindow,
    readStringPref: () => null,
    writeStringPref: () => {
      // Simulate blocked/full localStorage silently failing
    },
    Date: { now: () => nowMs },
  });
  const preloadHandler = listeners.get('vite:preloadError');
  assert.ok(preloadHandler);
  preloadHandler({ preventDefault() {} });
  assert.equal(reloadCount, 1);
  // Simulated reload in same tab keeps window.name -> second error within 15s does NOT reload
  nowMs += 2_000;
  preloadHandler({ preventDefault() {} });
  assert.equal(reloadCount, 1);

  // Case 2: BOTH localStorage and window.name fail to persist -> never reloads
  let blockedBothReloads = 0;
  const listeners2 = new Map<string, (ev: { preventDefault: () => void }) => void>();
  const totallyBlockedWindow = {
    get name() {
      return '';
    },
    set name(_v: string) {
      throw new Error('blocked');
    },
    location: {
      reload() {
        blockedBothReloads += 1;
      },
    },
    addEventListener(type: string, fn: (ev: { preventDefault: () => void }) => void) {
      listeners2.set(type, fn);
    },
  };
  vm.runInNewContext(snippet, {
    window: totallyBlockedWindow,
    readStringPref: () => null,
    writeStringPref: () => {},
    Date: { now: () => nowMs },
  });
  listeners2.get('vite:preloadError')?.({ preventDefault() {} });
  assert.equal(blockedBothReloads, 0);
});

test('HKS-C1-002: useDialogFocus uses a topmost dialog stack for Escape and Tab trapping', () => {
  const runtime = createHookRuntime();
  const keyListeners = new Set<(e: KeyboardEvent) => void>();

  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDoc = (globalThis as Record<string, unknown>).document;

  class FakeElement {
    id: string;
    isConnected = true;
    offsetParent: object | null = {};
    children: FakeElement[] = [];
    focusedCount = 0;
    constructor(id: string) {
      this.id = id;
    }
    focus() {
      this.focusedCount += 1;
      fakeDoc.activeElement = this;
    }
    contains(el: unknown) {
      return el === this || this.children.includes(el as FakeElement);
    }
    querySelectorAll() {
      return this.children;
    }
  }

  const opener = new FakeElement('opener');
  const fakeDoc = { activeElement: opener };

  (globalThis as Record<string, unknown>).HTMLElement = FakeElement;
  (globalThis as Record<string, unknown>).document = fakeDoc;
  (globalThis as Record<string, unknown>).window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener(type: string, fn: (e: KeyboardEvent) => void) {
      if (type === 'keydown') keyListeners.add(fn);
    },
    removeEventListener(type: string, fn: (e: KeyboardEvent) => void) {
      if (type === 'keydown') keyListeners.delete(fn);
    },
  };

  try {
    const code = transpileCommonJs(readRepoFile('src/hooks/useDialogFocus.ts'), 'useDialogFocus.ts');
    const mod = { exports: {} as { useDialogFocus: (open: boolean, onClose: () => void) => { current: unknown } } };
    const req = (id: string) => (id === 'react' ? runtime.react : {});
    new Function('exports', 'module', 'require', code)(mod.exports, mod, req);

    const parentBtn = new FakeElement('parent-btn');
    const parentContainer = new FakeElement('parent-dialog');
    parentContainer.children = [parentBtn];

    const childBtn1 = new FakeElement('child-btn-1');
    const childBtn2 = new FakeElement('child-btn-2');
    const childContainer = new FakeElement('child-dialog');
    childContainer.children = [childBtn1, childBtn2];

    let parentClosed = 0;
    let childClosed = 0;

    const parentHook = runtime.mount(() => mod.exports.useDialogFocus(true, () => { parentClosed += 1; }));
    const parentRef = parentHook.render();
    parentRef.current = parentContainer;

    const childHook = runtime.mount(() => mod.exports.useDialogFocus(true, () => { childClosed += 1; }));
    const childRef = childHook.render();
    childRef.current = childContainer;

    // Focus sits inside childBtn1; pressing Tab must NOT be hijacked by parent dialog
    childBtn1.focus();
    const tabEvent = {
      key: 'Tab',
      shiftKey: false,
      prevented: false,
      preventDefault() {
        this.prevented = true;
      },
      stopPropagation() {},
    };
    for (const fn of keyListeners) fn(tabEvent as unknown as KeyboardEvent);
    assert.equal(tabEvent.prevented, false);
    assert.equal(fakeDoc.activeElement, childBtn1);

    // Pressing Escape closes ONLY the topmost (child) dialog
    const escEvent = {
      key: 'Escape',
      preventDefault() {},
      stopPropagation() {},
    };
    for (const fn of keyListeners) fn(escEvent as unknown as KeyboardEvent);
    assert.equal(childClosed, 1);
    assert.equal(parentClosed, 0);

    // After child unmounts, parent becomes topmost and handles Escape
    childHook.unmount();
    for (const fn of keyListeners) fn(escEvent as unknown as KeyboardEvent);
    assert.equal(parentClosed, 1);

    parentHook.unmount();
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDoc;
  }
});

test('HKS-C1-003: useGlobalShortcuts clamps rowIndexRef when rows shrink before pressing k', () => {
  const runtime = createHookRuntime();
  const keyListeners = new Set<(e: KeyboardEvent) => void>();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevDoc = (globalThis as Record<string, unknown>).document;
  const prevHtml = (globalThis as Record<string, unknown>).HTMLElement;

  class FakeRow {
    classes = new Set<string>();
    classList = {
      add: (c: string) => this.classes.add(c),
      remove: (c: string) => this.classes.delete(c),
    };
    scrollIntoView() {}
  }

  let rows = Array.from({ length: 10 }, () => new FakeRow());
  (globalThis as Record<string, unknown>).HTMLElement = class {};
  (globalThis as Record<string, unknown>).document = {
    querySelectorAll: (sel: string) => (sel === '[data-kbd-row="true"]' ? rows : []),
    querySelector: () => null,
  };
  (globalThis as Record<string, unknown>).window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
    addEventListener(type: string, fn: (e: KeyboardEvent) => void) {
      if (type === 'keydown') keyListeners.add(fn);
    },
    removeEventListener(type: string, fn: (e: KeyboardEvent) => void) {
      if (type === 'keydown') keyListeners.delete(fn);
    },
  };

  try {
    const code = transpileCommonJs(readRepoFile('src/hooks/useGlobalShortcuts.ts'), 'useGlobalShortcuts.ts');
    const mod = {
      exports: {} as {
        useGlobalShortcuts: (opts: { activeTab: string; onNavigate: (t: string) => void; onToggleHelp: () => void }) => void;
      },
    };
    new Function('exports', 'module', 'require', code)(mod.exports, mod, (id: string) =>
      id === 'react' ? runtime.react : {},
    );

    const inst = runtime.mount(() =>
      mod.exports.useGlobalShortcuts({ activeTab: 'revision', onNavigate: () => {}, onToggleHelp: () => {} }),
    );
    inst.render();

    const press = (key: string) => {
      const ev = { key, metaKey: false, ctrlKey: false, altKey: false, target: null, preventDefault() {} };
      for (const fn of keyListeners) fn(ev as unknown as KeyboardEvent);
    };

    for (let i = 0; i < 9; i += 1) press('j');
    assert.equal(rows[8].classes.has('is-kbd-focused'), true);

    // Shrink list from 10 rows to 3 rows (indices 0..2), then press 'k'
    rows = rows.slice(0, 3);
    press('k');
    assert.equal(rows[1].classes.has('is-kbd-focused'), true);

    inst.unmount();
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDoc;
    (globalThis as Record<string, unknown>).HTMLElement = prevHtml;
  }
});

test('HKS-C1-005: useToasts cleans up pausedToasts, evicted toast timers, and unmount exit timers', () => {
  const runtime = createHookRuntime();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  let nextTimerId = 1;
  const activeTimers = new Map<number, () => void>();
  const clearedTimers = new Set<number>();

  (globalThis as Record<string, unknown>).window = {
    setTimeout(fn: () => void) {
      const id = nextTimerId++;
      activeTimers.set(id, fn);
      return id;
    },
    clearTimeout(id: number) {
      clearedTimers.add(id);
      activeTimers.delete(id);
    },
  };

  try {
    const code = transpileCommonJs(readRepoFile('src/hooks/useToasts.ts'), 'useToasts.ts');
    const mod = {
      exports: {} as {
        useToasts: () => {
          toasts: Array<{ id: number; message: string; exiting?: boolean; durationMs: number; tone: 'cobalt' }>;
          notify: (msg: string) => void;
          dismissToast: (id: number) => void;
          pauseToast: (id: number) => void;
          resumeToast: (t: { id: number; message: string; exiting?: boolean; durationMs: number; tone: 'cobalt' }) => void;
        };
      },
    };
    new Function('exports', 'module', 'require', code)(mod.exports, mod, (id: string) =>
      id === 'react' ? runtime.react : {},
    );

    const inst = runtime.mount(() => mod.exports.useToasts());
    let api = inst.render();

    // Emit 5 rapid toasts -> toast #1 is evicted and its dismiss timer must be cleared immediately
    for (let i = 1; i <= 5; i += 1) {
      api.notify(`msg-${i}`);
    }
    api = inst.render();
    assert.equal(api.toasts.length, 4);
    assert.equal(clearedTimers.has(1), true);

    // Pause toast #2, dismiss it, then call resumeToast -> must NOT schedule a ghost timer
    const toast2 = api.toasts[0];
    api.pauseToast(toast2.id);
    const timersBeforeDismiss = activeTimers.size;
    api.dismissToast(toast2.id);
    // Only the 150ms exit timer was added; old auto-dismiss timer was already paused/cleared
    assert.equal(activeTimers.size, timersBeforeDismiss + 1);
    api.resumeToast(toast2);
    assert.equal(activeTimers.size, timersBeforeDismiss + 1);

    // Unmount clears every remaining timer (including exit timer)
    inst.unmount();
    assert.equal(activeTimers.size, 0);
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('HKS-C1-001 & HKS-C1-004: useUpdateLifecycle stops waiting without re-resuming and guards mount error race', async () => {
  const runtime = createHookRuntime();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;
  const prefs = new Map<string, string>();
  const notifications: Array<{ msg: string; tone?: string }> = [];
  let statusGetCount = 0;
  const initialStatus: { resolve: ((val: Record<string, unknown>) => void) | null } = { resolve: null };
  const dismissStatus = 409;

  globalThis.fetch = (async () => {
    throw new TypeError('offline during poll');
  }) as typeof fetch;

  (globalThis as Record<string, unknown>).window = {
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    location: { reload() {} },
  };

  try {
    const code = transpileCommonJs(
      readRepoFile('src/hooks/useUpdateLifecycle.ts'),
      'useUpdateLifecycle.ts',
    );
    const mod = {
      exports: {} as {
        useUpdateLifecycle: (notify: (m: string, t?: string) => void) => {
          updateJob: { state: string; error?: string };
          startingUpdate: boolean;
          updatingTarget: string | null;
          checkForUpdates: (force?: boolean) => Promise<void>;
          handleApplyUpdate: () => Promise<void>;
          handleDismissUpdateError: () => Promise<void>;
        };
      },
    };
    const fakeApi = {
      get: async (url: string) => {
        if (url === '/settings/update/status') {
          statusGetCount += 1;
          return new Promise((resolve) => {
            initialStatus.resolve = resolve;
          });
        }
        return {
          updateAvailable: true,
          currentVersion: '2.0.0',
          latestVersion: '2.1.0',
          installMode: 'portable',
          autoUpdateSupported: true,
          releaseUrl: 'https://example.test/release',
          source: 'github',
        };
      },
      post: async (url: string) => {
        if (url === '/settings/update/dismiss') {
          const err = new Error('Conflict') as Error & { status: number };
          err.status = dismissStatus;
          throw err;
        }
        return {
          started: true,
          status: { state: 'starting', targetVersion: '2.1.0', startedAt: '2027-01-01T00:00:00.000Z' },
        };
      },
    };

    const req = (id: string) => {
      if (id === 'react') return runtime.react;
      if (id === '@/demo/isDemoMode') return { IS_DEMO_MODE: false };
      if (id === '@/utils/api') return { api: fakeApi };
      if (id === '@/utils/theme') {
        return {
          readStringPref: (k: string) => prefs.get(k) ?? null,
          writeStringPref: (k: string, v: string) => prefs.set(k, v),
        };
      }
      return {};
    };

    new Function('exports', 'module', 'require', code)(mod.exports, mod, req);

    const inst = runtime.mount(() =>
      mod.exports.useUpdateLifecycle((msg, tone) => notifications.push({ msg, tone })),
    );
    let hook = inst.render();
    assert.equal(statusGetCount, 1);

    // Load updateStatus, start apply BEFORE initial mount GET resolves (HKS-C1-004)
    await hook.checkForUpdates(false);
    hook = inst.render();
    await hook.handleApplyUpdate();
    hook = inst.render();
    assert.equal(hook.updatingTarget, '2.1.0');

    // Now the stale initial mount GET resolves with a prior error -> must NOT overwrite
    initialStatus.resolve?.({ state: 'error', error: 'stale-error' });
    await Promise.resolve();
    await Promise.resolve();
    hook = inst.render();
    assert.notEqual(hook.updateJob.state, 'error');
    assert.equal(hook.updatingTarget, '2.1.0');

    // Click 'Stop waiting' when server returns HTTP 409 -> stops polling, surfaces amber warning,
    // stays 'idle' even if an in-flight poll rejects, and does NOT re-trigger mount resume GET (HKS-C1-001)
    await hook.handleDismissUpdateError();
    await Promise.resolve();
    hook = inst.render();
    assert.equal(hook.updatingTarget, null);
    assert.equal(hook.updateJob.state, 'idle');
    assert.equal(statusGetCount, 1);
    assert.ok(notifications.some((n) => n.tone === 'amber' && n.msg.includes('still active')));

    inst.unmount();
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('UTL-C1-001: recordStudySegment and flushPendingStudySessions retry 404 without subject and surface 400 failure', async () => {
  const storage = createFakeStorage();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevFetch = globalThis.fetch;
  (globalThis as Record<string, unknown>).window = {
    localStorage: storage,
    dispatchEvent: () => {},
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    document: { visibilityState: 'visible' },
  };

  const bodies: Array<Record<string, unknown>> = [];
  let mode: 'deleted-subject' | 'too-long' = 'deleted-subject';

  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    const payload = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    bodies.push(payload);
    if (mode === 'too-long') {
      return new Response(
        JSON.stringify({ error: 'Sessions cannot exceed 24 hours (1440 minutes).' }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (payload.subjectId) {
      return new Response(JSON.stringify({ error: 'Target subject not found.' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(
      JSON.stringify({
        session: {
          id: `sw-${bodies.length}`,
          source: 'stopwatch',
          kind: 'lecture',
          title: payload.title,
          startTime: payload.startTime,
          endTime: payload.endTime,
          durationMinutes: 10,
          date: '2026-12-26',
        },
        exceedsSixHours: false,
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    // Direct save with deleted subject retries without subjectId/subjectCode and succeeds
    const res1 = await recordStudySegment(
      { id: 'blk-1', subjectId: 'sub-gone', subjectCode: 'OLD', type: 'lecture', title: 'Recovered' },
      { startTime: '2026-12-26T09:00:00.000Z', endTime: '2026-12-26T09:10:00.000Z', durationSeconds: 600 },
    );
    assert.equal(res1.status, 'saved');
    if (res1.status === 'saved') assert.equal(res1.droppedSubject, true);
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].subjectId, 'sub-gone');
    assert.equal(bodies[1].subjectId, undefined);
    assert.equal(bodies[1].subjectCode, undefined);

    // Offline queued session with deleted subject also retries without subject and flushes cleanly
    bodies.length = 0;
    storage.setItem(
      'gcc-pending-study-sessions',
      JSON.stringify([
        {
          subjectId: 'sub-deleted-offline',
          subjectCode: 'DEL',
          kind: 'dpp',
          title: 'Offline Session',
          startTime: '2026-12-26T10:00:00.000Z',
          endTime: '2026-12-26T10:15:00.000Z',
        },
      ]),
    );
    const flushed = await flushPendingStudySessions();
    assert.equal(flushed, 1);
    assert.equal(storage.getItem('gcc-pending-study-sessions'), null);
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1].subjectId, undefined);

    // Permanent 400 rejection returns typed failed result instead of silently reporting success
    mode = 'too-long';
    const res2 = await recordStudySegment(
      { id: 'blk-long', type: 'lecture', title: 'Forgot Running' },
      { startTime: '2026-12-25T00:00:00.000Z', endTime: '2026-12-26T02:00:00.000Z', durationSeconds: 93600 },
    );
    assert.equal(res2.status, 'failed');
    if (res2.status === 'failed') {
      assert.equal(res2.httpStatus, 400);
      assert.match(res2.message, /24 hours/i);
    }
  } finally {
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('UTL-C1-002: startStopwatch preserves already-running timer and avoids regressing accumulatedSeconds', () => {
  const storage = createFakeStorage();
  const prevWindow = (globalThis as Record<string, unknown>).window;
  const prevNow = Date.now;
  let now = 1_700_000_000_000;
  Date.now = () => now;
  (globalThis as Record<string, unknown>).window = {
    localStorage: storage,
    dispatchEvent: () => {},
  };

  try {
    startStopwatch('sw-shared', 120, { title: 'OS Notes', kind: 'revision', isFreeform: true });
    now += 900_000; // 15 minutes pass in Tab A

    // Tab B holds stale elapsed=0 and running=false and calls startStopwatch on same ID
    startStopwatch('sw-shared', 0, { title: 'OS Notes', kind: 'revision', isFreeform: true });
    const live = readStopwatch('sw-shared');
    assert.equal(live.running, true);
    assert.equal(live.elapsedSeconds, 1020);
    assert.equal(listActiveStopwatches().filter((s) => s.blockId === 'sw-shared').length, 1);

    // Paused timer resumed with stale lower elapsedSeconds preserves stored accumulatedSeconds
    storage.setItem(
      'gcc-stopwatch:sw-paused',
      JSON.stringify({ accumulatedSeconds: 500, startedAtMs: null, updatedAtMs: now }),
    );
    startStopwatch('sw-paused', 100);
    assert.equal(readStopwatch('sw-paused').elapsedSeconds, 500);
  } finally {
    Date.now = prevNow;
    (globalThis as Record<string, unknown>).window = prevWindow;
  }
});

test('UTL-C1-003: localDateTimeToUtcIso rejects impossible calendar dates', () => {
  assert.equal(localDateTimeToUtcIso('2026-02-30', '09:00', '+0530'), null);
  assert.equal(localDateTimeToUtcIso('2026-13-01', '09:00', '+0530'), null);
  assert.equal(localDateTimeToUtcIso('2026-02-29', '09:00', '+0530'), null);
  assert.equal(localDateTimeToUtcIso('2024-02-29', '09:00', '+0530'), '2024-02-29T03:30:00.000Z');
});
