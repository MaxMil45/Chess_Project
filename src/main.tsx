import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { db } from './db/database';
import { isPreloading } from './utils/loadable';

// Inside the packaged desktop app, hide the browser's native context menu
// (Back / Reload / Inspect) so it feels like a native window. Text fields keep it
// so pasting PGN/FEN still works; the board handles its own right-click arrows.
if (import.meta.env.PROD && '__TAURI_INTERNALS__' in window) {
  window.addEventListener('contextmenu', (e) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, [contenteditable="true"]')) return;
    e.preventDefault();
  });
}

// Async failures (engine start-up, data loads) are not caught by React error
// boundaries; log them instead of letting them vanish silently.
window.addEventListener('unhandledrejection', (e) => {
  console.error('[KnightForge] Unhandled promise rejection:', e.reason);
});

// A redeploy replaced the hashed chunks this tab was built against, so a lazy tab
// failed to load. Reload once to pick up the new build; the timestamp guard stops a
// reload loop if the failure is real (e.g. offline), letting the ErrorBoundary show it.
window.addEventListener('vite:preloadError', (event) => {
  if (isPreloading()) return; // fetched ahead of time, nobody is waiting for it
  const KEY = 'kf-chunk-reload-at';
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(KEY) ?? 0);
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* storage blocked: still try one reload */
  }
  if (Date.now() - last < 10_000) return;
  event.preventDefault();
  window.location.reload();
});

// Every screen reads saved progress. The browser can open the database while React renders the first one.
db.open().catch(() => {}); // reported by whoever reads it

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

if (
  import.meta.env.PROD &&
  !('__TAURI_INTERNALS__' in window) &&
  'serviceWorker' in navigator
) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL })
      .catch((error: unknown) => console.error('Service worker registration failed:', error));
  });
}
