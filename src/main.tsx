import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/themes/workbench.css';
import './styles/primitives.css';
import './styles/layout.css';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { readStringPref, writeStringPref } from './utils/theme';
import App from './App';

// Recover once if a deployment updates hashed asset chunks while a tab holds an older index.html.
const PRELOAD_RELOAD_KEY = 'gcc-preload-reload-at';
const PRELOAD_RELOAD_COOLDOWN_MS = 15_000;
const PRELOAD_WINDOW_NAME_PREFIX = 'gcc-preload-reload-at:';

function readPreloadReloadTimestamp(): number {
  const fromStorage = Number(readStringPref(PRELOAD_RELOAD_KEY) ?? 0);
  if (Number.isFinite(fromStorage) && fromStorage > 0) return fromStorage;
  try {
    const match = (window.name ?? '').match(/(?:^|\|)gcc-preload-reload-at:(\d+)/);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  } catch {
    // Ignore window.name read errors
  }
  return 0;
}

function persistPreloadReloadTimestamp(now: number): boolean {
  const value = String(now);
  writeStringPref(PRELOAD_RELOAD_KEY, value);
  if (readStringPref(PRELOAD_RELOAD_KEY) === value) return true;
  try {
    const cleaned = (window.name ?? '')
      .split('|')
      .filter((part) => part && !part.startsWith(PRELOAD_WINDOW_NAME_PREFIX));
    cleaned.push(`${PRELOAD_WINDOW_NAME_PREFIX}${value}`);
    const nextName = cleaned.join('|');
    window.name = nextName;
    return window.name === nextName;
  } catch {
    return false;
  }
}

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const now = Date.now();
  const lastReload = readPreloadReloadTimestamp();
  if (!Number.isFinite(lastReload) || now - lastReload > PRELOAD_RELOAD_COOLDOWN_MS) {
    // Only reload after confirming the throttle marker actually persisted so blocked storage cannot loop.
    if (persistPreloadReloadTimestamp(now)) {
      window.location.reload();
    }
  }
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      // Non-fatal: app still works normally without SW cache.
    });
  });
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root container #root not found in index.html');
}

createRoot(rootEl).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>
);
