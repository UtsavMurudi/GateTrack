import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/themes/gategrind.css';
import './styles/primitives.css';
import './styles/layout.css';
import { IS_DEMO_MODE } from './demo/isDemoMode';
import App from './App';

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
    <App />
  </StrictMode>
);
