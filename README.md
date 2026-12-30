<div align="center">

<img src="src-tauri/icons/128x128@2x.png" alt="KnightForge logo" width="96" height="96" />

# KnightForge

**A free chess training lab powered by Stockfish 19, running entirely in your browser.**

Tactics, openings, endgames, game review and vision drills, all in one place.
No account, no API keys, no server.

### ▶ [Try it live: knight-ochre.vercel.app](https://knight-ochre.vercel.app)

[![Live demo](https://img.shields.io/badge/live%20demo-knight--ochre.vercel.app-81b64c?style=for-the-badge&logo=vercel&logoColor=white)](https://knight-ochre.vercel.app)

[![CI](https://github.com/MaxMil45/Chess_Project/actions/workflows/ci.yml/badge.svg)](https://github.com/MaxMil45/Chess_Project/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
![Stockfish 19](https://img.shields.io/badge/engine-Stockfish%2019-81b64c)
![React 19](https://img.shields.io/badge/React-19-149eca)

</div>

---

## See why a move was wrong

Most trainers tell you a move was bad. KnightForge explains what it leads to and shows it on the board:

- **What your move gives up:** a pawn that becomes a target, squares your pawns can no longer guard, a piece that lost its only defender, or a line opened towards your king.
- **On the board:** tap a point to mark the squares and see the route the enemy piece takes.
- **What happens next:** the likely continuation, and why the better move was better.
- **Straight into practice:** Game Review shows where you left the opening book and lets you practise from that exact position.

It is worked out from the position and Stockfish's own line, with no AI-written text. You get it in Game Review,
puzzles, My Mistakes, Situations, the middlegame lessons and opening practice.

## Features

| Module | What it does |
|---|---|
| **Today** | A daily plan, streak and consistency heatmap. Links to your Chess.com or Lichess account to show rating changes and new games since your last visit. |
| **Playground** | A free board: move either side, take back, step through moves, see the best move and engine lines, play Stockfish at any strength, or load a FEN/PGN. Create a room and send the link to study the same board live with a friend. |
| **Tactics** | About 4,800 rated Lichess puzzles across 21 themes, a personal puzzle rating, Puzzle Rush, a theme radar, and motif lessons. |
| **Situations** | Stockfish-verified endgame, defence and attacking drills (Lucena, Philidor, Greek Gift and more) across four difficulty tiers, plus a custom FEN creator. |
| **Pawn Races** | Classic pawn-race studies and an endless generator, with a rule-of-the-square overlay and a "predict before you move" mode. |
| **Openings** | Learn, Courses (149 openings), Play, Study and spaced-repetition Drills, with an opening encyclopedia and personal recommendations. Finds where your own games left your repertoire and adds those positions to your practice. |
| **Game Review** | Import games from Chess.com or Lichess, open or drop a .pgn file, or paste moves. Pick a game if there are several. Stockfish grades every move, spots tactical motifs, explains what each mistake leads to, and lets you retry it. |
| **Stats** | All-time Chess.com records, rating history, opening breakdowns, and a strengths and weaknesses profile. |
| **Vision Gym** | Fast pattern drills: pawn races, hanging-piece spotting and coordinate blitz. |
| **My Mistakes** | Serious mistakes from the games you review and puzzles you miss, saved automatically and brought back with spaced repetition. |

See the full **[feature guide](docs/FEATURES.md)** for details. Current training priorities and near-term acceptance checks live in [`docs/plans/better-training.md`](docs/plans/better-training.md).

## How it works

- **Engine:** Stockfish 19 (lite, single-threaded WASM) runs in a Web Worker on your device.
- **Board:** [chessground](https://github.com/lichess-org/chessground), the board used by Lichess.
- **Storage:** all progress is kept in your browser (IndexedDB). Use **Settings → Export** to back it up or move it to another device.
- **Network:** the only outside requests go to the public Chess.com and Lichess APIs, and only when you import games or look up stats.
- **Offline:** a service worker caches the app after your first visit.

## Getting started

Requires **Node.js 22**.

```bash
npm install      # also copies the Stockfish engine into public/stockfish/
npm run dev      # http://localhost:5173
```

| Command | Purpose |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Type-check and build for production (`dist/`) |
| `npx vite preview` | Serve the production build locally |
| `npm run verify-drills` | Check every drill and opening line against Stockfish |
| `npm run build-opening-tree` | Regenerate the opening tree from `scripts/data/*.tsv` |
| `npm run app:dev` / `npm run app:build` | Run or build the desktop app |

## Deployment

The web app is live at **https://knight-ochre.vercel.app**. It is a static site deployed on
[Vercel](https://vercel.com), and every push to `main` redeploys it automatically. `vercel.json` sets the
build, security headers (strict Content-Security-Policy) and caching. There is no backend.
See [`docs/plans/vercel-deploy.md`](docs/plans/vercel-deploy.md) for the deployment checklist.

### Playground rooms (optional)

Rooms use [Supabase Realtime](https://supabase.com/docs/guides/realtime) on the free plan; there is
no database and no server code. To switch them on:

1. Create a free project at [supabase.com](https://supabase.com).
2. In **Project Settings → API**, copy the **Project URL** and the **publishable (anon) key**.
3. In Vercel → **Settings → Environment Variables**, add `VITE_SUPABASE_URL` and
   `VITE_SUPABASE_PUBLISHABLE_KEY`, then redeploy. For local development, put them in `.env.local`
   (see `.env.example`).

Without these variables the Playground works normally and the rooms card says rooms are off.
Free Supabase projects pause after a week without use; restore it from the Supabase dashboard.

## Desktop app

KnightForge can also be built as a desktop app for Windows, macOS and Linux with [Tauri 2](https://tauri.app).
There is no ready-made download: you build it yourself. It uses the system webview, so the Windows installer is
about 2.5 MB.

**Prerequisites:** Node 22, the Rust toolchain (`rustup`), and on Windows the Visual Studio C++ Build Tools.

```bash
npm install
npm run app:build
```

Installers are written to `src-tauri/target/release/bundle/`. Desktop progress is stored in the app's
own data folder, separate from any browser. Use **Settings → Export / Import** to move it.

### Releasing

No desktop version has been released yet. These are the steps for when one is.

1. Bump `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`.
2. Tag and push: `git tag v1.0.1 && git push origin v1.0.1`.
3. The **Release** workflow builds installers for every platform, signs the update packages, and
   publishes them with `latest.json` to GitHub Releases. Installed apps update via
   **Settings → Check for updates**.

One-time setup: add the updater signing key as the repository secrets `TAURI_SIGNING_PRIVATE_KEY`
and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Back the key up and never commit it.

## Project structure

```
src/
  features/        one folder per tab (tactics, openings, review, ...)
  engine/          Stockfish UCI controller and move classifier
  analysis/        deterministic chess helpers (motifs, pawn geometry, advisor)
  data/            bundled drills, puzzle bank and opening tree
  db/              IndexedDB schema (Dexie), backup and restore
public/            static files, service worker, manifest, icons
scripts/           engine setup and offline data builders
src-tauri/         desktop app shell
```

## Contributing

Issues and suggestions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

KnightForge is free software, licensed under the [GNU GPL v3.0 or later](LICENSE), because it
bundles Stockfish (GPL-3.0) and chessground (GPL-3.0-or-later). Third-party components and data
sources are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Puzzles and opening names come from the [Lichess open database](https://database.lichess.org) (CC0).
KnightForge is not affiliated with Chess.com or Lichess.

[Project roadmap](ROADMAP.md)
