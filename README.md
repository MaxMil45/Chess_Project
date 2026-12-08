# KnightForge — Zero-AI Local Chess Training Lab

A clean, Chess.com-inspired chess training suite running **100% locally in your browser** using **Stockfish 19 WASM** (`stockfish-19-lite-single`), **Chessground** (Lichess's open-source board), and pure deterministic chess geometry—zero AI, zero API keys, and $0 running cost.

## Features

- **Tactics & Checkmates (`Tactics`)**: 32 Stockfish-verified puzzles across 8 core motifs (**Fork, Pin, Skewer, Discovered Attack, Back-Rank Mate, Removing the Defender, Mate in 1, Mate in 2+**) with multi-move Stockfish-verified solving (accepts any equally winning move or mate), **3-Strike Survival Mode**, and **From My Games** pulling your own missed tactics straight from reviewed games.
- **Situational Sparring (`Situations`)**: 25 Stockfish-verified endgame, defensive, pawn-structure, checkmate ladder, and attacking drills (Lucena, Philidor, K+Q mate, 2-Rook Ladder, 2-Bishop mate, Wrong-Color Bishop fortress, Queen vs 7th-rank rook pawn stalemate draw, IQP, Carlsbad, Greek Gift, etc.) + **Custom FEN Creator** + optional **Anti-Blunder Coach Shield** (live threat arrows + second-chance warning before dropping a piece).
  - **Escalating Pressure Ladder**: 4 Mastery Tiers (Learn 1350 → Solidify 1650 → Practical Swindler 1950 → Clutch 30s+2s clock).
  - **Practical Swindler Engine**: Uses Stockfish `MultiPV` lines to keep tension and practical counterplay alive instead of random bot blunders.
  - **Live Accuracy % & Side-by-Side Arrows**: Inspect any mistake to see your move (red) vs Stockfish's best move (green) right on the board.
  - **Board Vision X-Ray**: Deterministic loose/undefended piece alerts & isolated pawn markers.
- **Pawn Race Lab (`Pawn Races`)**: 12 verified classic studies + **Infinite Procedural Pawn-Race Generator** verified live with Stockfish 19.
  - **Calculation Lock-In Mode**: Predict the winner and draw numbered visualization arrows *before* unlocking the board.
  - **Live Geometry HUD**: Dynamic SVG Rule of the Square box, key squares, opposition parity, and race tempo counter.
- **Openings (`Openings`)**: Streamlined 4-tab hub (**Learn · Courses · Play · Drills**) with threat-aware move explanations, curated strategy & trap guides, optional Quiz confidence check with Stockfish sound-move fallback, 149-opening Courses catalogue (with Move Tree Study inside), live **Coach Shield** in Play, and SM-2 spaced-repetition Drills.
- **Stats (`Stats`)**: type your Chess.com username for your all-time records straight from Chess.com's free public data: current and best rating for rapid, blitz, bullet and daily (with dates), win/draw/loss and timeout rates, best puzzle rating and Puzzle Rush. One click downloads your full game history (stored on your computer; later updates only fetch new months) for longest win/loss streaks, biggest upset, highest-rated win, busiest day, best month, rating history charts, how you win and lose, your openings with scores, and your results by weekday and time of day.
- **Vision Speed Gym (`Vision`)**: 3 zero-AI pattern-reflex blitz drills—**Race the Pawn** (you move as White: push the pawn if it outruns the king, otherwise move your king), **Hanging Piece Sniper** (click undefended pieces on real middlegames), and **Blind Coordinate Blitz** with personal best tracking.
- **Game Review with Chess.com & Lichess import (`Review`)**: import recent games directly from **Chess.com** or **Lichess** (free public APIs, no login/Premium needed) or paste any PGN. Stockfish 19 grades every move locally with deterministic **tactical motif detection** (forks, pins, skewers, discovered attacks, back-rank mates, removing the defender) and lets you **Watch Refutation** or **Watch Best Line** animated right on the board. **Progress & plan** analyses your last 5/10/20 games, estimates your rating, detects opening habits, and deep-links directly into filtered Nemesis puzzles, Tactics, or Opening courses.
- **Today (`Home`)**: default startup hub showing your personalized daily plan with direct deep-links, streak, 4-week consistency heatmap, and progress bars.
- **Auto-Captured Nemesis Deck (`Nemesis`)**: Any move dropping ≥12% win probability is saved here for SM-2 spaced-repetition review—now with Stockfish-verified equivalent-move acceptance, multi-move tactical follow-ups, **Watch Why My Move Lost** refutation replay, and 1-click **Play Out vs Stockfish**.

## Quick Start

```bash
npm install
npm run dev
```

Open the local URL printed by Vite (typically `http://localhost:5173`).

## Useful Commands

- `npm run dev` — Start the local dev server
- `npm run build` — Typecheck and build the production bundle
- `npm run verify-drills` — Run Stockfish 19 locally against every drill & opening line to verify FEN legality and evaluations
- `npm run app:dev` — Run KnightForge as a desktop window with hot reload
- `npm run app:build` — Build the optimized Windows app + installers

## Desktop App (Windows)

KnightForge ships as a native desktop app built with [Tauri 2](https://tauri.app). It uses the
WebView2 runtime that comes with Windows 11, so the installer is only ~2.5 MB.

**Prerequisites (one-time):** Node 20+, the Rust toolchain (`rustup`), and the
Visual Studio C++ Build Tools.

```bash
npm install
npm run app:build
```

Outputs, in `src-tauri/target/release/`:

| File | Use |
| --- | --- |
| `bundle/nsis/KnightForge_<ver>_x64-setup.exe` | Recommended installer (per-user, no admin needed) |
| `bundle/msi/KnightForge_<ver>_x64_en-US.msi` | MSI installer for managed installs |
| `knightforge.exe` | Portable executable (needs WebView2, preinstalled on Windows 11) |

The app runs fully offline: Stockfish 19 (WASM), fonts and all drills are bundled, and a
strict Content-Security-Policy blocks all outbound network requests. Your progress lives in
the app's own IndexedDB store under `%LOCALAPPDATA%\com.knightforge.app`, separate from any
browser. To move progress from the browser version, use **Settings → Export** there and
**Import** in the app.

### Performance notes
- Each trainer view is code-split and prefetched while idle, so startup only loads the shell + dashboard.
- Fonts are self-hosted (Latin variable subsets only, ~90 KB total).
- The Rust shell is compiled with LTO, `opt-level = "s"`, and stripped symbols.

## Releasing & auto-update

1. Bump `version` in `src-tauri/tauri.conf.json` (and `src-tauri/Cargo.toml`).
2. Tag and push: `git tag v1.0.1 && git push origin v1.0.1`.
3. The **Release** workflow builds Windows, macOS (Apple Silicon + Intel) and Linux installers,
   signs the update packages, and publishes them with `latest.json` to GitHub Releases.
4. Installed apps pick it up via **Settings → Check for updates**.

One-time setup: add the updater private key as repo secrets `TAURI_SIGNING_PRIVATE_KEY`
(contents of `~/.knightforge/updater.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty).
**Back this key up** — without it, installed apps can no longer verify updates. Never commit it.
Local signed build: `TAURI_SIGNING_PRIVATE_KEY=~/.knightforge/updater.key npm run app:build`.

## Openings

**Openings** has five tabs:

- **Learn** - the teaching mode. Choose your colour and what your opponent played ("White opened 1.e4");
  you see every sound reply with the reason behind it, a "still to bring out" checklist (knights,
  bishops, castling) and the plan that follows. **Learn this** walks the whole opening from move 1 with an
  explanation of every move and the alternatives; **Test me** has you play your side from memory with
  hints; **Quiz me** drops you into random positions ("they played Nc3 - what do you bring out?").
  All explanations are generated from the opening book and chess rules, no AI.
- **Courses** - one course per opening (149 of them: Four Knights, Caro-Kann, Sicilian...). A course
  page lists every variation as a chapter, with a board preview, an honest engine verdict for your side
  ("Equal", "Risky for you" for gambits...) and a "replies faced" progress bar. Press **Save to my
  openings** (the star) on any variation to keep it on your **My openings** list; saved openings can be
  played in one click and their exact lines are added to Drills automatically.
- **Play** - play a *whole game* from any opening or saved opening. The opponent answers with a
  different book variation every game (it favours variations you haven't faced yet), and when the
  book runs out Stockfish takes over, so the game never just stops. Off-book moves are graded and
  big mistakes go to the Nemesis Deck. Hint, take-back, and a "variations faced" tracker included.
- **Study** - walk the whole move tree. Click any continuation (or drag a move); each move shows the
  engine eval and how much worse it is than the best book move. Percentages are Stockfish ratings of
  the *position*, not human results.
- **Drills** - the exact-line repertoire trainer. Saved openings appear first (starred).

Saved openings are stored as custom repertoires, so they are included in the Settings backup.

The tree comes from the public-domain Lichess `chess-openings` list (`scripts/data/*.tsv`), scored
at every position by the bundled Stockfish. Regenerate with `npm run build-opening-tree`.
