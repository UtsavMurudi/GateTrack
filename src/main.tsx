import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/themes/gategrind.css';
import './styles/primitives.css';
import './styles/layout.css';
import { IS_DEMO_MODE } from './demo/isDemoMode';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { readStringPref, writeStringPref } from './utils/theme';
import App from './App';

// Recover once if a deployment updates hashed asset chunks while a tab holds an older index.html.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const key = 'gcc-preload-reload-at';
  const lastReload = Number(readStringPref(key) ?? 0);
  if (!Number.isFinite(lastReload) || Date.now() - lastReload > 15_000) {
    writeStringPref(key, String(Date.now()));
    window.location.reload();
  }
});

if (!IS_DEMO_MODE && 'serviceWorker' in navigator && import.meta.env.PROD) {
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
