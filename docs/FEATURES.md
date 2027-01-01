# KnightForge feature guide

A detailed tour of every training module. For setup and development, see the [README](../README.md).

## Training modules

- **Coached battles (Train → Middlegame)** give you six moves to improve a piece, protect material or hold a lead. Pick one of 12 set battles or choose **Fresh position** for a Stockfish-checked variation. Changing the level or position starts a new round.
  - Auto adapts separately for each mission. Guided offers explanations, warnings and hints. Assisted waits for a hint request and still warns before a mistake. Independent gives feedback after a costly move. Match saves feedback for the end. Bot settings range from 750 to 1200 and are approximate.
  - **Take back move** rewinds your move and the bot reply. Try another move, compare Stockfish’s replies and choose which move to play. Using a takeback counts as help, including in Match mode.
  - After finishing, select a move and choose **Retry this turn** to practise without scoring the round again. **Play on from finish** opens the final position in Situations.
  - **My skills** shows results from the last 30 rounds. Suggestions use weak skills, falling back to the last 12 reviewed games. Battle clears and up to 100 recent results are saved locally and included in backups.

- **Tactics & Checkmates (`Tactics`)**: 32 Stockfish-verified puzzles across 8 core motifs (**Fork, Pin, Skewer, Discovered Attack, Back-Rank Mate, Removing the Defender, Mate in 1, Mate in 2+**) with multi-move Stockfish-verified solving (accepts any equally winning move or mate), **3-Strike Survival Mode**, and **From My Games** pulling your own missed tactics straight from reviewed games.
- **Situational Sparring (`Situations`)**: 25 Stockfish-verified endgame, defensive, pawn-structure, checkmate ladder, and attacking drills (Lucena, Philidor, K+Q mate, 2-Rook Ladder, 2-Bishop mate, Wrong-Color Bishop fortress, Queen vs 7th-rank rook pawn stalemate draw, IQP, Carlsbad, Greek Gift, etc.) + **Custom FEN Creator** + optional **Anti-Blunder Coach Shield** (live threat arrows + second-chance warning before dropping a piece).
  - **Escalating Pressure Ladder**: 4 Mastery Tiers (Learn 1350 → Solidify 1650 → Practical Swindler 1950 → Clutch 30s+2s clock).
  - **Practical Swindler Engine**: Uses Stockfish `MultiPV` lines to keep tension and practical counterplay alive instead of random bot blunders.
  - **Live Accuracy % & Side-by-Side Arrows**: Inspect any mistake to see your move (red) vs Stockfish's best move (green) right on the board.
  - **Board Vision X-Ray**: Deterministic loose/undefended piece alerts & isolated pawn markers.
- **Pawn Race Lab (`Pawn Races`)**: 12 verified classic studies + **Infinite Procedural Pawn-Race Generator** verified live with Stockfish 19.
  - **Predict first**: choose the result before the board unlocks. The goal, move count and engine evaluation stay hidden until you answer.
  - **Live Geometry HUD**: Dynamic SVG Rule of the Square box, key squares, opposition parity, and race tempo counter.
- **Openings (`Openings`)**: One library and one practice screen per opening: they move, you answer, you see why (details below). With an **Opening Encyclopedia** (famous players, style & difficulty tags, core plans, and trap warnings), role/difficulty filters, your personal win-rate badge on every opening card, personalized **Recommended for You** picks based on your strengths & weaknesses and spaced repetition for every position.
- **Stats (`Stats`)**: type your Chess.com username for all-time records, current/best ratings, and full game history sync—now with **White vs. Black normal opening breakdowns**, **reactionary repertoire detection** (spots when you lack a dedicated Black defense), **openings you commonly lose to with 1-click counter-opening fixes**, and a **Strengths & Weaknesses** profile combining your archive and Stockfish-reviewed games.
- **Vision Speed Gym (`Vision`)**: 3 zero-AI pattern-reflex blitz drills—**Race the Pawn** (you move as White: push the pawn if it outruns the king, otherwise move your king), **Hanging Piece Sniper** (click undefended pieces on real middlegames), and **Blind Coordinate Blitz** with personal best tracking.
- **Game Review with Chess.com & Lichess import (`Review`)**: import recent games directly from **Chess.com** or **Lichess** (free public APIs, no login/Premium needed) or open, drop or paste a PGN. Choose your side first. For collections, select a game by player, date, event or result. Files stay on your device (up to 10 MiB and 50,000 games, with up to 120,000 characters and 600 half-moves per game). A FEN tag sets the starting position. Stockfish 19 grades every move locally with deterministic **tactical motif detection** (forks, pins, skewers, discovered attacks, back-rank mates, removing the defender) and lets you **Watch Refutation** or **Watch Best Line** animated right on the board. **Progress & plan** analyses your last 5/10/20 games, estimates your rating, detects opening habits, and deep-links directly into filtered My Mistakes sessions, Tactics, or Opening courses. After the scan a **recap** shows the move where the game turned, why, and what to practise next; up to five of your biggest mistakes are saved to My Mistakes.
- **Today (`Today`)**: the usual overview (next steps, streak, ratings, latest games, lesson progress), led by one 10-minute session made from your own games. New games from the linked Chess.com or Lichess account are read in the background. You replay moments where you missed a win (mixed with one where the point is only to stay safe), solve three puzzles with the same idea, tap the piece you were about to lose before finding a safe move, and finish a winning game that got away. A wrong move is answered on the board and taken back. Mistakes that are due come first, at most three per session and whatever today's pattern is: the ones you missed last time, then the ones that have rested longest, then saved ones you never tried. Up to two of them come from My Mistakes (reviewed games and puzzles). They take the place of new moments, so the session stays the same length, and one place is kept for your most recent game with something new in it. A moment you solve is checked again after 3, 14 and 45 days; a miss starts it over. A puzzle you miss is saved to My Mistakes. After a wrong move you get a short reason when the reply on the board proves it. Below it are three numbers from your latest 20 games against the 20 before: winning positions won, two- and three-move wins found, and pieces or mates given away per game. It ends with two questions to take into your next game. The session appears once an account is linked or a game is analysed. The logic is in `src/features/session/` (`outcome.ts` says what a line wins, `plan.ts` picks the session and measures the numbers).
- **My Mistakes (`Train` > `Tactics` > `My mistakes`)**: positions you got wrong in puzzles, drills, openings and reviewed games come back on an SM-2 schedule. A session goes through the cards that are due, explains each wrong try, moves on by itself and ends with a summary. Moves as good as Stockfish's best are accepted, and you can replay why your move lost or play the position out.

- **Arcade (`Arcade`)**: **Flip Side** is the main game. Its quick game starts where one of your real games turned and gives you ten moves on a 3-minute or 1-minute clock that runs only while you think. Good moves in a row are worth more, punishing the bot's mistakes pays a bonus, and a blunder flips the board so you punish your own move, with hints. Three lives; a life goes only when you need to be shown the piece. It keeps your best score and your accuracy over recent games. There is also a full game with no clock. Captured pieces sit beside each name, and the arrows (or arrow keys) step back through the moves. **Quick Check** shows ten positions from your analysed games, with no clock. Either the arrow is a move you played and you say if it is safe, or your opponent has just moved and you say if they gave you something. About half the time nothing is wrong. If something is, you tap the piece in danger or play the winning move. After you spot an unsafe move you can look for a safe one in the same position: any safe move is accepted, it can be skipped, and it never changes your result. Every position is searched again, deeper, before you see it, and left out if the answer changes. What you miss comes back at the end of the run and in a later one. **Second Chance** is slower practice on up to five of your own mistakes. **Endgames** reads your analysed games, says which kind of endgame costs you the most, and lets you replay the ones where a win or draw got away. Ten short lessons (basic mates, king and pawn, rook endings) come in the order your games suggest. You play each to the end against best defence; a move that lets it slip is answered on the board and taken back, hints come in three steps, and you earn up to three stars.

## Openings in depth

Each opening is one screen, always from move 1:

- **Their turn** lists everything the opponent can play, how often to expect it and what it is for. Choose
  one, play any legal move on the board, or switch to **Surprise me**. Every move in the list has a numbered
  arrow on the board; tapping where it points plays it. The arrow keys look back through the moves.
- **Your turn**: a new position shows your move with a green arrow and the reason, and you play it. Seen
  before, it is asked from memory, with hints. A wrong move shows what the opponent does about it; a
  move that is just as good is never marked wrong and can become your own choice.
- **No dead ends**: moves come from hand-written notes, playbooks or the opening book, and where those
  stop Stockfish finds the replies and your answer.
- **Picture guide**: boards that show their move in red and your answer in green. Click one to practise it.
- **Known** means right from memory on two different days. **Review now** asks only what is due.
- **Full game**, **My games** and **All moves**: play on against the bot, your own games compared with your
  moves, and the whole move tree with engine evaluations.

The Scandinavian (`scandinavian.ts`) has notes for 114 positions. To write notes for another opening, add
a file like it to `NOTES` in `trainerPrep.ts`; `tests/openingTrainer.test.ts` shows the checks it needs.

Saved openings are stored as custom repertoires, so they are included in the Settings backup.

The tree comes from the public-domain Lichess `chess-openings` list (`scripts/data/*.tsv`), scored
at every position by the bundled Stockfish. Regenerate with `npm run build-opening-tree`.

## Newer learning features

- **What a mistake leads to** (Review, My Mistakes, puzzles, Situations and full games in Openings): below the reason a move was wrong, you see what it leaves behind, for example squares your pawns can no longer guard and which enemy piece can use them, a piece that lost its only defender, or a line opened towards your king, followed by the likely continuation. The board marks the squares and draws the enemy piece's route; tap another point to see that one. In drills, where the board is already back for another try, tapping a point shows the position after your move until you touch the board. It is worked out from the board and Stockfish's line, no AI.
- **From your game to opening practice**: the Review summary shows the move where you left the book and what the book plays there, with a button to practise from that exact position. Under **My games** in an opening you can also add every position where you left your repertoire to today's practice.
- **Clock notes** (Review): on a big mistake you played in under 8 seconds with plenty of time left, the coach says how long you took and what was left. The full summary adds one line when at least two big mistakes were like that. It says what the clock showed, not that speed was the reason. Recaptures, daily games and games without clocks are left out.
- **Retry your mistakes** (Review): after a game is analysed, the button in the right panel replays each of your serious mistakes from the position before it. You get two tries to find a better move (any move about as good as the engine's counts; a hint highlights the piece), then the answer is shown. Mistakes you could not fix go to My Mistakes.
- **Tactics hub**: ~4,800 rated Lichess puzzles (CC0) across the main themes with a local puzzle rating, Puzzle Rush (3 and 5 minutes, three strikes), a theme radar showing what you spot fast and what you miss, and the original motif lessons and Survival mode.
- **Real-player opening data** (Openings > Explore by moves, and the "like real players" opponent in Play): shows what players of a chosen rating range actually play and how those moves score. Lichess requires a free personal token for this: create one at lichess.org/account/oauth/token (no permissions), paste it in Settings. The token stays in your browser and is only sent to Lichess.
- **Backup and restore** (Settings): one file holds everything saved in the browser. Restoring merges it with what is already there, keeping the newer or better progress of the two.
- **Keyboard and screen reader play**: tab to a board, move with the arrow keys or type a square such as `e4`, and press Enter to pick up and place a piece.

## Roadmap & active plans

- **[Training plan (`docs/plans/better-training.md`)](plans/better-training.md)** — targets material lost within three moves, missed opponent gifts, and quick mistakes with time on the clock:
  - **Quick Check** (Arcade) — shipped (PRs #10, #13, #17). Near-term check: play two phone runs to confirm safe moves feel tempting; `quickCheck.test.ts` and `backup.test.ts` pass.
  - **Clock notes** (Review) — shipped (PR #9; summary line renders in Full summary). Near-term check: inspect five recent losses for accuracy and tone; `thinkTime.test.ts` and `clockPattern.test.ts` pass.
  - **Guess the turn** (Review) — not built. Near-term checks: implement `GuessTurn.tsx`, keep all 8 spoiler surfaces hidden before answer/skip (including `showRecap` jump, `EvalBar`, `AdvantageGraph`, `moveBadge`, `MoveListPanel`, `ReviewCoachCard`, `CoachPanel`, and `GameRecap`), and verify on two losses whether Skip gets used immediately.
  - **Outcome metric: gifts taken** (Today) — not built (`pieces or mates given away` is live in `SessionHome.tsx`). Near-term check: add opponent `slip` conversion in `src/features/session/plan.ts` with unit tests for zero-opportunity cases.
- **[Deployment plan (`docs/plans/vercel-deploy.md`)](plans/vercel-deploy.md)** — static Vercel deployment checklist, CSP headers, caching, and offline setup.
