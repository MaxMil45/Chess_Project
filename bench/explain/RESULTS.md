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
