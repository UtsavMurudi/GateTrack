/* GATE Command Center — lightweight cache-first static asset service worker.
 * Never caches /api/* so server data stays authoritative; offline data snapshots
 * are mirrored in localStorage by src/utils/api.ts.
 */
// Bump CACHE_NAME whenever shell/static caching behavior changes so activate prunes old caches.
const CACHE_NAME = 'gcc-static-v6';
const SHELL_URLS = ['/', '/index.html'];
const PRECACHE_URLS = [
  ...SHELL_URLS,
  '/fonts/fonts.css',
  '/fonts/caveat-latin.woff2',
  '/fonts/inter-tight-latin.woff2',
  '/fonts/jersey-10-latin.woff2',
  '/fonts/jetbrains-mono-italic-latin.woff2',
  '/fonts/jetbrains-mono-latin.woff2',
];

function isCacheable200Basic(response) {
  return Boolean(response && response.status === 200 && response.type === 'basic');
}

function isHtmlResponse(response) {
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html');
}

function isImmutableAsset(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    (pathname.startsWith('/fonts/') && pathname.endsWith('.woff2'))
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('gcc-static-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation & shell URLs: always network-first; keep /index.html cache strictly for app shell URLs.
  if (request.mode === 'navigate' || SHELL_URLS.includes(url.pathname)) {
    const cacheKey = SHELL_URLS.includes(url.pathname) ? '/index.html' : request;
    let cacheWrite = Promise.resolve();
    const responsePromise = fetch(request).then((response) => {
      if (isCacheable200Basic(response)) {
        const copy = response.clone();
        cacheWrite = caches
          .open(CACHE_NAME)
          .then((cache) => cache.put(cacheKey, copy))
          .catch(() => undefined);
      }
      return response;
    });
    event.waitUntil(responsePromise.then(() => cacheWrite).catch(() => undefined));
    event.respondWith(
      responsePromise.catch(async () => {
        const cached =
          (await caches.match(cacheKey)) ||
          (await caches.match('/index.html')) ||
          (await caches.match('/'));
        return cached || Response.error();
      })
    );
    return;
  }

  // Immutable fingerprinted assets: cache-first with safe background fill (reject 206 & SPA fallback HTML).
  if (isImmutableAsset(url.pathname)) {
    let cacheWrite = Promise.resolve();
    const responsePromise = caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((response) => {
        if (isCacheable200Basic(response) && !isHtmlResponse(response)) {
          const copy = response.clone();
          cacheWrite = caches
            .open(CACHE_NAME)
            .then((cache) => cache.put(request, copy))
            .catch(() => undefined);
        }
        return response;
      });
    });
    event.waitUntil(responsePromise.then(() => cacheWrite).catch(() => undefined));
    event.respondWith(responsePromise);
    return;
  }

  // Mutable unhashed assets (fonts.css, manifest, icons, og image): stale-while-revalidate
  // so updates propagate without waiting for a manual CACHE_NAME bump while keeping offline support.
  const networkPromise = fetch(request).then(async (response) => {
    if (isCacheable200Basic(response) && !isHtmlResponse(response)) {
      const copy = response.clone();
      await caches
        .open(CACHE_NAME)
        .then((cache) => cache.put(request, copy))
        .catch(() => undefined);
    }
    return response;
  });
  event.waitUntil(networkPromise.catch(() => undefined));
  event.respondWith(
    caches.match(request).then((cached) => cached || networkPromise)
  );
});
