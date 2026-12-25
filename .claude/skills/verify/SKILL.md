---
name: verify
description: Check a KnightForge change by running the app and trying to break it. Use before opening a pull request that changes what the app does, not for docs alone.
---

Keep it short: check what changed, once. GitHub runs every test, the build and the drill check on each pull request.

1. Run the tests for the files you touched: `npx vitest run tests/<name>.test.ts`. If `analyzeGame` times out at 5 seconds, the computer is busy: add `--testTimeout 30000`.
2. Build it: `npm run build`.
3. If the change is visible, run `npx vite preview` and use it at phone width (390 px) and on a desktop.
4. Try to break it. Pick what fits the change:
   - no games yet, one game, a game without clock times
   - playing as Black, promotion, castling, mate on the board
   - leaving halfway and coming back, or tapping twice
   - keyboard only, and text at 200%
   - an old backup restored in Settings (never edit an existing `this.version(n)` in `src/db/database.ts`)
5. Changes to `public/sw.js` or how files load: `node bench/offline.mjs <old dist> <new dist>`.
6. Stop any server you started.

Say what you ran, what you saw, and what you did not try. If it did not build or start, give the error.

Use made-up or public games only. This repository is public.
