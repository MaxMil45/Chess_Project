# Plan: training that targets what costs points

Status: **Parts 1 and 2 and the gifts metric are implemented. Part 3 remains open.** Written 2026-12-24; status updated 2026-12-30.

> **For whoever builds remaining parts:** do one part at a time, on its own branch, and stop at each
> **CHECKPOINT** so the user can try it. Don't commit or push unless asked. No attribution trailers.

## Why these three

From 119 analysed rapid games (7 to 24 December 2026, Stockfish depth 12):

| What happens | How often |
|---|---|
| Big mistakes (20+ points of winning chance lost) | 1.8 per game |
| ...that lose material within three moves | 116 of 219 |
| Opponent's mistake that offered material or mate, not taken | 35 of 96 |
| Mistakes (15+ points) made in under 8 seconds with over 3 minutes left | 105 of 278 |
| Clock unused at the end of a typical 10-minute loss | 5 to 6 minutes |

The user is motivated by seeing how to win a piece, not by counts and streaks. They like pictures and
arrows, and don't want another redesign, menus that hide things, or more tabs.

| Part | What it is | Size | Order | Status |
|---|---|---|---|---|
| 1. Quick Check | Fast "safe?" and "did they slip?" questions from your games | Medium | First | Shipped (PRs #10, #13, #17) |
| 2. Clock notes | "4 seconds on this move, 6 minutes left" in Review | Small | With part 1 | Shipped (PR #9); summary renders in Full summary (`CoachPanel.tsx`) |
| 3. Guess the turn | Guess where a lost game turned before the app says | Small to medium | Later | Not built |
| Metrics: gifts taken | Opponent `slip` conversion alongside "pieces or mates given away" | Small | With part 3 | Implemented in the training summary |

### Near-term acceptance checks

See [`docs/FEATURES.md`](../FEATURES.md) for the user-facing summary of shipped features and [`vercel-deploy.md`](vercel-deploy.md) for the deployment plan.

1. **Quick Check (shipped — playtest checkpoint remaining)**
   - Automated: `npx vitest run tests/quickCheck.test.ts tests/backup.test.ts` passes (10-question runs, 4–6 traps, no consecutive same-game items, deeper re-search drops disagreements, `kf-quick-check` merged in [`localProgress.ts`](../../src/db/localProgress.ts)).
   - Manual (Checkpoint 1): play two runs on a phone. Confirm "safe" moves still look tempting, the safe-move follow-up ("Show me") feels helpful, and difficulty is not trivial.
2. **Clock notes (shipped — review checkpoint & minor copy decision remaining)**
   - Automated: `npx vitest run tests/thinkTime.test.ts tests/clockPattern.test.ts` passes (increments, first move edge case, missing clocks, recaptures excluded, shared `timeControlOf`).
   - Manual (Checkpoint 2): open five recent losses. Confirm move-level notes match the actual clock spent/left, feel factual (not nagging), and decide whether the summary line stays in **Full summary** (`CoachPanel.tsx`) or also appears in **Game recap** (`GameRecap.tsx`).
3. **Guess the turn (not built — next implementation slice)**
   - Build `src/features/review/GuessTurn.tsx` shown before `GameRecap` on losses/draws the first time a game is opened (remembered per game).
   - Distractors are two low-cost player moves at least three moves away from `turningMove(moves, userColor)`; question skips cleanly when no turning move or fair distractors exist.
   - Zero spoilers before answer or Skip: verify all 8 surfaces in `GameReviewView.tsx` are hidden/deferred while guessing — `showRecap` auto-jumping `viewPly` to `turningMove`, `EvalBar`, `AdvantageGraph`, `moveBadge`, `MoveListPanel` colors/tooltips, `ReviewCoachCard`, `CoachPanel` report tab, and `GameRecap`.
   - Manual (Checkpoint 3): review two losses. If the user presses Skip both times, remove the feature instead of expanding it.
4. **Outcome metric: "gifts taken" (implemented)**
   - The training summary counts each eligible opponent slip using the same trap rules as Quick Check. Repeated opportunities count each time in games, even though the drill removes duplicates.
   - A best reply or an alternative costing less than five percentage points of win probability counts as taken. Unanswered moves and non-best replies without a measured drop are excluded.
   - With no opportunities the row shows ?No chances?. Comparisons appear only when both windows have scored chances.
   - Evaluation gate: once 20+ comparable rapid games are analysed before and after, compare `given` (target < 0.6/game) and `gifts taken` (target ≥ 75%). Treat 20 games as directional only; revisit the drill after ~40 games if neither moves.

---

## Part 1: Quick Check

### What the player sees

Ten positions, about four minutes. A card in **Arcade**, next to Second Chance. No new tab.

**Question A: "Is this safe?"** An arrow shows a move, which is the one played in the game.

```
   [board, arrow on the move]
   You want to play Nxe5.
   [ Safe ]   [ Not safe ]

   Not safe -> "Right. Tap the piece you would lose."
            -> their reply plays on the board: "Qa5+ wins the knight."
```

**Question B: "Did they slip?"** Their last move plays on the board.

```
   They just played Bg4.
   [ Nothing there ]   [ I can win something ]

   I can win something -> play the winning move
                       -> "Bxf7+, then Ne5+. You win a queen for a bishop."
```

At the end: how many dangers you saw, how many gifts you took, and how many false alarms you had.

### Rules that make it work

- **About half the answers are "safe" or "nothing there".** Otherwise "there's a trick" is always right.
- **Safe moves must look risky.** Prefer captures, checks, and moves to a square the opponent attacks.
  A quiet pawn move teaches nothing.
- **A and B are mixed**, and nothing on screen hints at the answer.
- **No timer.** The habit being trained is looking before moving. Speed is Flip Side's job.
- **A wrong answer is shown on the board**, then asked once more. It returns in a later run.
- **Not two positions from the same game in a row.**

### How it differs from what exists

- **Second Chance**: five moments, three moves each against the engine. Slow and deep.
- **Today's session**: at most two danger questions, and it always says there is a danger.
- **Quick Check**: many quick judgements where the answer may be "nothing".

### Build

1. `src/features/arcade/quickCheck.ts` (pure, no React)
   - `findChecks(games)` returns `{ id, kind: 'safe' | 'slip', trap: boolean, ... }`.
   - Reuse `realGames` (`arcade/moments.ts`), `outcomeOf` and `tellWin` (`session/outcome.ts`).
     Export `givesAway` from `session/plan.ts` rather than copying it.
   - `safe` + trap: `givesAway(move)`.
   - `safe` + no trap: `winProbDrop < 3`, `outcomeOf(fenAfter, replyPv)` is null, and the move looks risky.
   - `slip` + trap: the opponent's `winProbDrop >= 15`, and `outcomeOf(fenBefore, bestPv)` is set.
   - `slip` + no trap: the opponent's `winProbDrop < 4`, and that outcome is null.
   - Skip book moves, moves before ply 9, and positions already decided (under 10% or over 90%).
   - `pickRun(checks, progress, now, random)`: ten questions, four to six traps, spread across games.
2. `src/features/arcade/quickCheckRun.ts`: the state machine, in the style of `session/solveRun.ts`.
   - Search each question again with `poolSearch` before showing it, one question ahead. If the deeper
     result disagrees with the saved one, drop it and use a spare. A wrong "safe" would teach the wrong thing.
   - Finding the piece at risk: reuse `lineTargets` (`arcade/engine.ts`), as `session/threat.ts` does.
   - Playing the win: accept any move about as good as the best, as elsewhere in the app.
3. `src/features/arcade/QuickCheckView.tsx`: reuse `GameLayout`, `NoteBox`, `squares`, `btn` and `primary`.
   Add the card in `ArcadeView.tsx`. With no analysed games, show `HistoryLoader`, as Second Chance does.
4. Progress in localStorage, key `kf-quick-check`, using the `MomentRow` shape. Don't share
   `kf-second-chance`: the ids are the same, so solving one would mark the other as fixed. Check that
   backup and restore merge the new key. No Dexie version change is needed.

**Supply:** 119 games hold about 118 unsafe moves and 96 slips, plus well over 1,000 candidates for each
kind of "nothing" (before the "looks risky" filter). That is roughly 40 runs before anything repeats.

### Tests (`tests/quickCheck.test.ts`)

- A move that hangs a piece is `safe` + trap; an equal trade is not.
- A run has ten questions, four to six traps, and never two in a row from one game.
- A question is dropped when the deeper search disagrees.
- With few games, the run is shorter instead of failing.
- Saying "not safe" to everything can't score well.

**CHECKPOINT 1:** the user plays two runs on their phone. Ask: were the safe ones tempting? Was it too easy?

---

## Part 2: Clock notes in Review

### What exists already

Clock times are saved on each move (`clockSec`). Review shows both clocks, and Progress has a "Move time
and errors" card comparing quick and slow moves across games. Nothing says anything about the move being
looked at.

### What the player sees

- On a big mistake: **"You took 4 seconds here, with 6:10 left."**
- In the recap, when it fits: **"3 of your 4 big mistakes took under 8 seconds, and you finished with
  5:40 on the clock."**

It states facts and never says the speed caused the mistake. In these games slow moves went wrong at least
as often as quick ones, probably because hard positions take longer. The point is only that there was time
to check.

### Build

1. `src/features/review/thinkTime.ts`: `thinkTime(moves, index, timeControl)` returns seconds spent and left.
   Move the time-control parsing out of `clockPattern.ts` so both share it. Count the increment.
   Return null for daily games, multi-stage controls, missing clocks and negative results.
2. Show the note in `ReviewCoachCard.tsx` only for a serious mistake, under 8 seconds, with over 30% of the
   starting time left. Skip book moves, recaptures and forced moves.
3. Add the summary line to `GameRecap.tsx` only when at least two big mistakes match.

**Tests:** increments, a player's first move, missing clocks, and that recaptures are left out.
`clockPattern.test.ts` must still pass unchanged.

**CHECKPOINT 2:** open five recent losses and check that the notes are correct and not nagging.

---

## Part 3: Guess the turn

### What exists already

The recap says "The game turned on move 18" straight away, so the player never has to think about it.

### What the player sees

After a loss or a draw, before the recap:

```
   Where did this game turn?
   [ Move 11: Bd3 ]   [ Move 18: Nxe5 ]   [ Move 24: h4 ]      Skip
```

Tapping a move shows that position. After confirming, the normal recap opens and says whether you were
right. Trying to remember before being told is one of the best supported study methods.

### Build

- New `src/features/review/GuessTurn.tsx`, shown before `GameRecap` in `GameReviewView.tsx`.
- The answer is `turningMove(moves, userColor)`. The two others are the player's own moves that cost little,
  at least three moves away. Skip the question when there is no turning move or no fair alternatives.
- **Main risk:** the evaluation bar, graph, move badges and coach text all give the answer away. Hide them
  all until the player answers or skips. List every place first; if it needs changes all over
  `GameReviewView.tsx`, stop and simplify.
- Ask only the first time a game is opened, and remember that.

**CHECKPOINT 3:** the user reviews two losses. If they press Skip both times, remove it.

---

## Is it working?

Compare the 20 rapid games before with the 20 after, using the figures already on Today:

- **Pieces or mates given away per game**: 0.9 now. Aim for under 0.6.
- **New: gifts taken**, from the `slip` test above. 61 of 96 now (64%). Aim for 75%.

Twenty games is a small sample and swings on its own, so read it as a hint. Rating follows later.
If neither moves after about 40 games, change the drill instead of adding more to it.

## Not now

- **More puzzles, openings or streaks.** They don't address the table at the top.
- **Tilt warnings.** The user scores the same after a loss as after a win.
- **Human-like bots.** Useful, but bigger work, and Play already has a "like real players" opponent.

## Evidence

- Southwick et al. 2026, *Psychological Science* (doi 10.1177/09567976261452568), 44,213 Chess.com players:
  practice went with about 3.1 rating points an hour, playing with 0.9. Review and lessons did best, and
  puzzles did about as well as playing. Read through summaries only. It shows a link, not a cause.
- Dan Heisman, danheisman.com/finding-safe-moves.html: ask "is that move safe?" Coaching opinion.
- Aimchess has a similar "Blunder Preventer". Quick Check adds your own games and "nothing there" answers.
- Dunlosky et al. 2013: practice testing and spacing were rated the most useful study methods.
