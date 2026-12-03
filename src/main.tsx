import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';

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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
