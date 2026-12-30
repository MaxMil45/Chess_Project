# Chess_Project roadmap

## Readiness review · 30 December 2026

**9/10** across core usefulness (3/3), reliability evidence (2.5/3), ease of use (2/2) and release readiness (1.5/2).

KnightForge already turns reviewed games into spaced practice. Success on a familiar board gives limited evidence that the player recognises the idea elsewhere.

- [ ] After a player masters a mistake, offer an unseen puzzle with the same motif. Exclude previously attempted positions and duplicates by board position. Skip the prompt when the pool is empty.
- [ ] Show first-attempt accuracy on unseen positions separately from repeat solves, with sample counts. Test that hints, retries and reimporting the same game cannot inflate the result.

### Implemented in rated training

After finishing a puzzle, choose **Try the same idea in a new position**.
The trainer matches the primary theme, checks the board after the opponent's
setup move and hides the option when the eligible pool is empty. The separate
first-try result excludes hinted wins and repeat boards. It uses the attempt
history on this device. Solving a reviewed position in Games now offers a rated
follow-up when the detected motif matches a bank theme. Generic best moves
and exhausted themes do not offer a follow-up.

## What would earn 10/10

A learner can tell whether practice carries over to a different position in a real game.

- [ ] **Core usefulness (3 points)** — Start with a reviewed error, assign its verified motif and reserve a distinct puzzle before the next session. Keep the existing review schedule intact if the motif is ambiguous.
- [ ] **Reliability evidence (3 points)** — Test both colours, transpositions, promotion choices, reloads and imported duplicates. Use a fixed clock and puzzle set to prove that repeating an attempt never increases the unseen count.
- [ ] **Ease of use (2 points)** — Show the original mistake and the new solution after the attempt. Let the learner replay the critical reply, dismiss the explanation and return to Today without losing progress.
- [ ] **Release readiness (2 points)** — Run import, analysis, practice and progress recovery in a fresh browser profile and the desktop build. Test an engine load failure and verify a retry preserves the game. Record build versions and timings.

Reassess from 9/10 against the four categories above. Keep credit for existing evidence. For each completed check, record the build, environment, expected and observed result, and a link to the test or anonymised notes. Reserve full marks for demonstrated results with no unresolved critical failures in the supported workflow.

## Critical review · 30 December 2026

"Play from here" (`GameReviewView.tsx:1675`), human-like move choice (`stockfishController.ts:287`), a tag-filtered leaks view (`MiddlegameView.tsx:160-192`), and FEN-position deduplication (ignoring move counters) already exist; colour flips remain unhandled.

- **ADD (`partial`):** Weekly summary view of personal pattern leaks using stored win-probability loss and exact sample counts.
- **CUT:** Freeze new motif/bank-theme expansions until delayed unseen-puzzle retention and week-2 player retention are measured. Demote repeat-solve streaks from headline accuracy.
- **Real-world run:** Measure delayed retention on unseen puzzles. (Separately, run one simulated engine load failure + retry on a fresh profile.)
- **Owner decision:** Whether to keep maintaining the desktop build alongside the web app.
