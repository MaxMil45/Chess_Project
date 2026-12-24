# KnightForge feature guide

A detailed tour of every training module. For setup and development, see the [README](../README.md).

## Training modules

- **Tactics & Checkmates (`Tactics`)**: 32 Stockfish-verified puzzles across 8 core motifs (**Fork, Pin, Skewer, Discovered Attack, Back-Rank Mate, Removing the Defender, Mate in 1, Mate in 2+**) with multi-move Stockfish-verified solving (accepts any equally winning move or mate), **3-Strike Survival Mode**, and **From My Games** pulling your own missed tactics straight from reviewed games.
- **Situational Sparring (`Situations`)**: 25 Stockfish-verified endgame, defensive, pawn-structure, checkmate ladder, and attacking drills (Lucena, Philidor, K+Q mate, 2-Rook Ladder, 2-Bishop mate, Wrong-Color Bishop fortress, Queen vs 7th-rank rook pawn stalemate draw, IQP, Carlsbad, Greek Gift, etc.) + **Custom FEN Creator** + optional **Anti-Blunder Coach Shield** (live threat arrows + second-chance warning before dropping a piece).
  - **Escalating Pressure Ladder**: 4 Mastery Tiers (Learn 1350 → Solidify 1650 → Practical Swindler 1950 → Clutch 30s+2s clock).
  - **Practical Swindler Engine**: Uses Stockfish `MultiPV` lines to keep tension and practical counterplay alive instead of random bot blunders.
  - **Live Accuracy % & Side-by-Side Arrows**: Inspect any mistake to see your move (red) vs Stockfish's best move (green) right on the board.
  - **Board Vision X-Ray**: Deterministic loose/undefended piece alerts & isolated pawn markers.
- **Pawn Race Lab (`Pawn Races`)**: 12 verified classic studies + **Infinite Procedural Pawn-Race Generator** verified live with Stockfish 19.
  - **Predict first**: choose the result before the board unlocks. The goal, move count and engine evaluation stay hidden until you answer.
  - **Live Geometry HUD**: Dynamic SVG Rule of the Square box, key squares, opposition parity, and race tempo counter.
- **Openings (`Openings`)**: Streamlined 4-tab hub (**Learn · Courses · Play · Drills**) featuring an **Opening Encyclopedia** (famous players, style & difficulty tags, core plans, and trap warnings), role/difficulty filters, your personal win-rate badge on every opening card, personalized **Recommended for You** picks based on your strengths & weaknesses, threat-aware move explanations, live **Coach Shield** in Play, and SM-2 spaced-repetition Drills.
- **Stats (`Stats`)**: type your Chess.com username for all-time records, current/best ratings, and full game history sync—now with **White vs. Black normal opening breakdowns**, **reactionary repertoire detection** (spots when you lack a dedicated Black defense), **openings you commonly lose to with 1-click counter-opening fixes**, and a **Strengths & Weaknesses** profile combining your archive and Stockfish-reviewed games.
- **Vision Speed Gym (`Vision`)**: 3 zero-AI pattern-reflex blitz drills—**Race the Pawn** (you move as White: push the pawn if it outruns the king, otherwise move your king), **Hanging Piece Sniper** (click undefended pieces on real middlegames), and **Blind Coordinate Blitz** with personal best tracking.
- **Game Review with Chess.com & Lichess import (`Review`)**: import recent games directly from **Chess.com** or **Lichess** (free public APIs, no login/Premium needed) or paste any PGN. Stockfish 19 grades every move locally with deterministic **tactical motif detection** (forks, pins, skewers, discovered attacks, back-rank mates, removing the defender) and lets you **Watch Refutation** or **Watch Best Line** animated right on the board. **Progress & plan** analyses your last 5/10/20 games, estimates your rating, detects opening habits, and deep-links directly into filtered My Mistakes sessions, Tactics, or Opening courses. After the scan a **recap** shows the move where the game turned, why, and what to practise next; up to five of your biggest mistakes are saved to My Mistakes.
- **Today (`Home`)**: one next step with the reason for it and how long it takes, then what to do after that, plus your streak. First-time visitors get three ways to start without an account. Adding a **Default Chess Account** (Chess.com or Lichess) is optional and shows rating changes and new games to review. **Review** and **Stats** can look up any player without changing that account.
- **My Mistakes (`Train` > `Tactics` > `My mistakes`)**: positions you got wrong in puzzles, drills, openings and reviewed games come back on an SM-2 schedule. A session goes through the cards that are due, explains each wrong try, moves on by itself and ends with a summary. Moves as good as Stockfish's best are accepted, and you can replay why your move lost or play the position out.

- **Arcade (`Arcade`)**: **Flip Side** is the main game. Its quick game starts where one of your real games turned and gives you ten moves on a 3-minute or 1-minute clock that runs only while you think. Good moves in a row are worth more, punishing the bot's mistakes pays a bonus, and a blunder flips the board so you punish your own move, with hints. Three lives; a life goes only when you need to be shown the piece. It keeps your best score and your accuracy over recent games. There is also a full game with no clock. Captured pieces sit beside each name, and the arrows (or arrow keys) step back through the moves. **Second Chance** is slower practice on up to five of your own mistakes. **Endgames** reads your analysed games, says which kind of endgame costs you the most, and lets you replay the ones where a win or draw got away. Ten short lessons (basic mates, king and pawn, rook endings) come in the order your games suggest. You play each to the end against best defence; a move that lets it slip is answered on the board and taken back, hints come in three steps, and you earn up to three stars.

## Openings in depth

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
  big mistakes go to My Mistakes. Hint, take-back, and a "variations faced" tracker included.
- **Study** - walk the whole move tree. Click any continuation (or drag a move); each move shows the
  engine eval and how much worse it is than the best book move. Percentages are Stockfish ratings of
  the *position*, not human results.
- **Drills** - the exact-line repertoire trainer. Saved openings appear first (starred).

Saved openings are stored as custom repertoires, so they are included in the Settings backup.

The tree comes from the public-domain Lichess `chess-openings` list (`scripts/data/*.tsv`), scored
at every position by the bundled Stockfish. Regenerate with `npm run build-opening-tree`.

## Newer learning features

- **What a mistake leads to** (Review, My Mistakes, puzzles, Situations and Openings): below the reason a move was wrong, you see what it leaves behind, for example squares your pawns can no longer guard and which enemy piece can use them, a piece that lost its only defender, or a line opened towards your king, followed by the likely continuation. The board marks the squares and draws the enemy piece's route; tap another point to see that one. In drills, where the board is already back for another try, tapping a point shows the position after your move until you touch the board. It is worked out from the board and Stockfish's line, no AI.
- **From your game to opening practice**: the Review summary shows the move where you left the book and what the book plays there, with a button to practise from that exact position. In an opening's **My games** tab you can also add every position where you left your repertoire to today's practice.
- **Retry your mistakes** (Review): after a game is analysed, the button in the right panel replays each of your serious mistakes from the position before it. You get two tries to find a better move (any move about as good as the engine's counts; a hint highlights the piece), then the answer is shown. Mistakes you could not fix go to My Mistakes.
- **Tactics hub**: ~4,800 rated Lichess puzzles (CC0) across the main themes with a local puzzle rating, Puzzle Rush (3 and 5 minutes, three strikes), a theme radar showing what you spot fast and what you miss, and the original motif lessons and Survival mode.
- **Real-player opening data** (Openings > Learn, and the "like real players" opponent in Play): shows what players of a chosen rating range actually play and how those moves score. Lichess requires a free personal token for this: create one at lichess.org/account/oauth/token (no permissions), paste it in Settings. The token stays in your browser and is only sent to Lichess.
- **Backup and restore** (Settings): one file holds everything saved in the browser. Restoring merges it with what is already there, keeping the newer or better progress of the two.
- **Keyboard and screen reader play**: tab to a board, move with the arrow keys or type a square such as `e4`, and press Enter to pick up and place a piece.
