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
