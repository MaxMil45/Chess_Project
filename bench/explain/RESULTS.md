# Results

One position can have a fault in more than one column. Judged by hand against the frozen answers, on everything the
coach card says about the move.

- **False**: the card states something the answer file disproves.
- **Missing**: the move or loss that exposes the mistake is never named.
- **Unclear**: true, but it points at the wrong thing or a beginner could not follow it.

## First run, app unchanged (`first-results.json`)

| | Count | Positions |
|---|---|---|
| Forced mates called mate | 11 of 11 | |
| False mates on controls | 0 of 9 | |
| False claims | 5 | A5 M4 C1 C4 C7 |
| Missing claims | 7 | A6 A7 M2 M3 M4 C1 C3 |
| Unclear claims | 8 | A1 A2 A3 A4 A7 M1 M4 C9 |
| No fault | 4 | C2 C5 C6 C8 |

The board never showed the opponent's reply. It drew only the move played and the better move.

**False.** A5: taking a knight is called a "timely pawn break". M4: "checkmate in 5", it is 4. C1: the pawn move a5
"centralized and improved your worst-placed piece". C4: the fork wins "about 9 pawns' worth", but the knight is taken
back, so it is a queen for a knight. C7: "You have to move it again" about a queen that is pinned and cannot leave.

**Missing.** A6, A7: the line stops before the mate. M2, M3, M4: only the first move of the missed mate is given.
C1: the lost bishop is not mentioned. C3: the check is named, but not the rook it wins.

**Unclear.** A1, A2, A3, M1: the mating move is repeated ("starting with Qh4# — Qh4# delivers checkmate"), and A1 adds
that pieces "can settle" on the mating square. A4, A7, M4: a mate is explained as a fork. C9: "losing about 2 pawns" for
a rook given up for a knight.

## Final run on the same 20 (`final-results.json`)

| | First | Final |
|---|---|---|
| Forced mates called mate | 11 of 11 | 11 of 11 |
| False mates on controls | 0 of 9 | 0 of 9 |
| False claims | 5 | 0 |
| Missing claims | 7 | 0 |
| Unclear claims | 8 | 0 |

The frozen positions and answers did not change. No move changed grade.

What changed:

- A mate is given as the whole line, with one move that would have stopped it. It is no longer described as a fork.
- A loss is named by the pieces that change hands ("a rook for a knight"), after the exchange has finished.
- A mate of 4 to 6 moves gets one deeper search, because the first search can give a length that is too long.
- A pinned piece is no longer told to move. Taking a piece is no longer called a pawn break.
- The board draws the opponent's reply as an amber arrow marked "!". When the fault is a missed chance, it does not: the
  better move is what matters there.

## 10 further positions, run once after the fixes (`heldout-results.json`)

Their answers were frozen in the same commit as the first 20. Nothing was changed after seeing these results.

| | Count | Positions |
|---|---|---|
| Forced mates called mate | 6 of 6 | |
| False mates on controls | 0 of 4 | |
| False claims | 0 | |
| Missing claims | 0 | |
| Unclear claims | 1 | H8 |

H8: 1...f6 is met with general advice about development. It never says that the move weakens the king.

## Limits

- The sentences were judged by hand by the author of the fixes. Nobody else has checked that judging.
- "In 4 moves or fewer" is deliberate: the engine finds a mate of that length but does not prove there is no shorter one.
- When a chance was missed, the opponent's reply appears only as text ("Likely next"). In C4 that reply, Rae8, also
  punishes the move played, and the card does not say so.

## Castling, king cover, pieces that only look free, and the fifty-move rule (`rules-results.json`)

**The author of these sentences also judged them. Nobody else has checked that judging.**

| Set | Positions | Sentence changed | False claims | Forced mates named | False mates |
|---|---|---|---|---|---|
| Original | 20 | C8 | 0 | 11 of 11 | 0 |
| Held back | 10 | H7, H8 | 0 | 6 of 6 | 0 |
| Independent | 10 | N9 | 0 | 4 of 4 | 0 |
| New | 24 | 10, two more only lost a mark | 0 | none missed or allowed | 0 |

No move changed grade. F3 plays a checkmate and its text, as before, only calls it the only move. On the new set the sentence appears in 9 of the 11 positions where the frozen answer asks for it,
and in none of the 13 where it must stay away. The two that miss:

- **W2** (g4 in front of the castled king): Review calls the move a book move, so it gives no reason. A game that starts from
  a set-up position is matched against the opening list as if it started from move 1. A unit test covers the sentence.
- **T7** (the queen that looks free): the frozen answer is wrong by the rule used here. White wins a queen and a bishop
  but loses a bishop and a queen, so taking costs nothing. The app stays silent. The answer was not changed.

In 494 half-moves from 10 made-up games, king cover came up 2 times, castling 2, and a piece that only looks free 3. The
draw note did not come up. Each one was read against its board and is true.

Limits

- The draw note appears only on the move that reaches 50 or 75 moves each, not on the moves after it.
- The search for a mate after a capture goes 2 moves deep. A longer mate is not mentioned.
- Lost material is mentioned only when there is one way to capture and it is among the engine's two best replies.
