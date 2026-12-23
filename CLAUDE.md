# KnightForge

Vite + React 19 + TypeScript chess trainer. Static site (Vercel) and Tauri desktop app share all code.

## Commands
- `npm run dev` / `npm run build` (`tsc -b` + vite) / `npx vite preview`
- `npm test`: Vitest, tests in `tests/`
- `npm run setup-engine`: copies Stockfish into `public/stockfish/<version>/` (runs on postinstall)
- `npm run verify-drills`, `npm run build-opening-tree`
- `npm run app:dev` / `app:build`: Tauri desktop

## Architecture
- `src/App.tsx` is a tab switcher (no router); views live in `src/features/<tab>/`, mostly `React.lazy`.
- `src/engine/stockfishController.ts`: UCI wrapper over a Web Worker. URL is versioned via `__STOCKFISH_VERSION__` (vite `define`).
- `src/db/database.ts`: Dexie (IndexedDB) plus export/import and storage persistence helpers.
- `src/data/*.json` are build-time data loaded lazily via `?url`.
- `public/sw.js`: hand-written service worker (cache `knightforge-static-vN`; bump N when changing strategy).

## Invariants
- Web and Tauri share code. CSP lives in BOTH `vercel.json` and `src-tauri/tauri.conf.json`; update both.
- Dexie: never edit an existing `this.version(n)`; only add a new one.
- No SPA catch-all rewrite in `vercel.json` (it would turn missing-chunk 404s into HTML).
- Stockfish is the single-threaded build: no COOP/COEP headers (they would block Chess.com/Lichess fetches).
- User data is per-origin; changing the domain loses it unless exported.
- Don't read `src/data/*.json` or `src-tauri/target/` (huge).

## Workflow
- The user makes all git commits. Don't commit or push unless asked. No `Co-Authored-By` trailers.
- Plan: `docs/plans/vercel-deploy.md`.
