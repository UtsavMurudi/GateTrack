/**
 * GATE Command Center — The GATE Grind (thegategrind.online) authenticated API sync bridge.
 *
 * The shared extractor core (content/gategrind-api-core.js) uses the site's existing
 * same-origin session token to call the site's own /api/* endpoints, normalizes only progress
 * data, and never includes or exposes the token itself.
 */
(function () {
  'use strict';

  const extApi = globalThis.browser || globalThis.chrome;
  if (globalThis.__GCC_GATEGRIND_EXTRACTOR_LOADED__) {
    return;
  }
  globalThis.__GCC_GATEGRIND_EXTRACTOR_LOADED__ = true;

  const AUTO_SYNC_ENDPOINT = 'http://127.0.0.1:3001/api/sync/preview/gategrind';
  const AUTO_SYNC_STORAGE_KEY = 'gcc-gategrind-last-auto-sync-at';
  const AUTO_SYNC_INTERVAL_MS = 5 * 60 * 1000;
  const AUTO_SYNC_RETRY_MS = 60 * 1000;
  let autoSyncInFlight = false;

  async function extractGateGrindData() {
    if (typeof globalThis.__GCC_EXTRACT_GATEGRIND__ !== 'function') {
      throw new Error('GATE Grind API core did not load on this tab. Refresh the tab and retry.');
    }
    return globalThis.__GCC_EXTRACT_GATEGRIND__();
  }

  async function maybeAutoSync() {
    if (autoSyncInFlight) return;
    if (globalThis.document && globalThis.document.visibilityState === 'hidden') return;
    const store = globalThis.localStorage;
    if (!store) return;

    let hasToken = false;
    let lastAt = 0;
    try {
      hasToken = Boolean(store.getItem('pyq-gate-token'));
      lastAt = Number(store.getItem(AUTO_SYNC_STORAGE_KEY) || 0) || 0;
    } catch (_) {
      return;
    }
    if (!hasToken) return;

    const now = Date.now();
    if (lastAt > 0 && now - lastAt < AUTO_SYNC_INTERVAL_MS) return;
    if (typeof globalThis.fetch !== 'function') return;

    autoSyncInFlight = true;
    try {
      const payload = await extractGateGrindData();
      if (!payload) return;
      const controller =
        typeof globalThis.AbortController === 'function' ? new globalThis.AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), 15000) : null;
      let res;
      try {
        res = await globalThis.fetch(AUTO_SYNC_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined,
        });
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      if (!res || !res.ok) {
        throw new Error('Local sync returned HTTP ' + (res ? res.status : 'unknown'));
      }
      try {
        store.setItem(AUTO_SYNC_STORAGE_KEY, String(Date.now()));
      } catch (_) {
        // Ignore storage write errors
      }
    } catch (err) {
      // Back off briefly on failure instead of burning the full 5-min cooldown.
      try {
        store.setItem(
          AUTO_SYNC_STORAGE_KEY,
          String(Date.now() - AUTO_SYNC_INTERVAL_MS + AUTO_SYNC_RETRY_MS),
        );
      } catch (_) {
        // Ignore storage write errors
      }
      if (globalThis.console && typeof globalThis.console.warn === 'function') {
        globalThis.console.warn(
          '[GCC] GATE Grind auto-sync failed:',
          err && err.message ? err.message : 'unknown error',
        );
      }
    } finally {
      autoSyncInFlight = false;
    }
  }

  if (globalThis.document && typeof globalThis.document.addEventListener === 'function') {
    globalThis.document.addEventListener('visibilitychange', () => {
      if (globalThis.document.visibilityState === 'visible') {
        void maybeAutoSync();
      }
    });
  }
  if (typeof globalThis.addEventListener === 'function') {
    globalThis.addEventListener('focus', () => {
      void maybeAutoSync();
    });
  }
  if (typeof globalThis.setInterval === 'function') {
    globalThis.setInterval(() => {
      void maybeAutoSync();
    }, 60 * 1000);
  }
  void maybeAutoSync();

  if (extApi && extApi.runtime && extApi.runtime.onMessage) {
    extApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;
      if (message.type === 'GCC_PING') {
        sendResponse({ ok: true, extractor: 'gategrind-api', host: globalThis.location.hostname });
        return false;
      }
      if (message.type === 'GCC_EXTRACT_GATEGRIND') {
        extractGateGrindData()
          .then((payload) => sendResponse({ ok: true, payload }))
          .catch((err) => {
            sendResponse({
              ok: false,
              error:
                err && err.message
                  ? err.message
                  : 'Failed to read authenticated GATE Grind progress.',
            });
          });
        return true; // keep the message channel open for the async response
      }
      return false;
    });
  }
})();
