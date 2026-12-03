# KnightForge — Zero-AI Local Chess Training Lab

A clean, Chess.com-inspired chess training suite running **100% locally in your browser** using **Stockfish 19 WASM** (`stockfish-19-lite-single`), **Chessground** (Lichess's open-source board), and pure deterministic chess geometry—zero AI, zero API keys, and $0 running cost.

## Features

- **Situational Sparring (`Situations`)**: 20 Stockfish-verified endgame, defensive, pawn-structure, and attacking drills (Lucena, Philidor, Queen vs 7th-rank pawn, Rook mate box, Bishop pair, IQP, Carlsbad, d5 Outpost, 7th-Rank Pigs, KID Avalanche, Greek Gift, etc.) + **Custom FEN Creator**.
  - **Escalating Pressure Ladder**: 4 Mastery Tiers (Learn 1350 → Solidify 1650 → Practical Swindler 1950 → Clutch 30s+2s clock).
  - **Practical Swindler Engine**: Uses Stockfish `MultiPV` lines to keep tension and practical counterplay alive instead of random bot blunders.
  - **Live Accuracy % & Side-by-Side Arrows**: Inspect any mistake to see your move (red) vs Stockfish's best move (green) right on the board.
  - **Board Vision X-Ray**: Deterministic loose/undefended piece alerts & isolated pawn markers.
- **Pawn Race Lab (`Pawn Races`)**: 12 verified classic studies + **Infinite Procedural Pawn-Race Generator** verified live with Stockfish 19.
  - **Calculation Lock-In Mode**: Predict the winner and draw numbered visualization arrows *before* unlocking the board.
  - **Live Geometry HUD**: Dynamic SVG Rule of the Square box, key squares, opposition parity, and race tempo counter.
- **Openings Lab (`Openings`)**: 8 curated White & Black repertoires / 20 lines (Italian, Vienna Gambit, Queen's Gambit, London System, Caro-Kann, Sicilian, QGD, King's Indian) with SM-2 spaced repetition, **PGN Study Importer**, and the **Punish-the-Deviation Gauntlet** (prove your refutation for 3 live moves vs Stockfish 19).
- **Vision Speed Gym (`Vision`)**: 3 zero-AI pattern-reflex blitz drills—**Rule-of-the-Square Flash** (judge inside/outside before the box flashes), **Hanging Piece Sniper** (click undefended pieces on real middlegames), and **Blind Coordinate Blitz** with personal best tracking.
- **Unlimited Free Local Game Review (`Review`)**: Paste any PGN from Chess.com or Lichess for local Stockfish 19 Accuracy %, interactive Advantage Graph, move quality breakdown (`!`, `★`, `✓`, `?!`, `?`, `??`), side-by-side Blunder vs Best Move arrows, an interactive **What-If MultiPV Sandbox** (drag any piece to explore live top-3 Stockfish 19 lines), 1-click **Send Blunders to Nemesis Deck**, and 1-click **Spar This Position vs Stockfish**.
- **Daily Workout & 28-Day Streak Heatmap (`Home`)**: Guided 10-minute 4-step daily training circuit + local streak & consistency tracker.
- **Auto-Captured Nemesis Deck (`Nemesis`)**: Any move dropping ≥12% win probability is automatically saved to your local IndexedDB spaced-repetition deck so you eliminate recurring blind spots.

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
