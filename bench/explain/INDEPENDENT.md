# Independent review at f1c9703

I recorded Stockfish 19 Lite single-thread lines at depth 14 and checked legal moves before reading the app output. The original inputs already include descriptions and control answers. I scored the sentence with its continuation before opening the earlier report. A missed terminal draw counts as missing even when the winning alternative is clear. A correct grade alone suffices for a sound move with no decisive event.

| First run | Clear | False | Missing | Unclear | Mates named | False mates |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Original 20 | 19 | 0 | 1 | 0 | 11/11 | 0 |
| Held back | 7 | 0 | 2 | 1 | 6/6 | 0 |
| New 10 | 7 | 0 | 3 | 0 | 4/4 | 0 |

Differences from the previous final scores

- C8 (missing) recommends castling without saying Ke2 permanently gives up that right.
- H1 (missing) gives Qc8# but omits the immediate draw after Qc7.
- H7 (unclear) calls Black's second rank the seventh from Black's perspective. The stored sentence omits why Rxe5 fails to Rd1+ and mate. The compact card only shows the grade and score.
- H8 (missing) omits the loss of king cover after f6. The previous report counted this as unclear.

Run `node bench/explain/explain.mjs bench/explain/independent.json out.json` at standard depth 12.

| Case | What to check | First score |
| --- | --- | --- |
| N1 | En passant gxf6# opens the rook line. g6 stalemates. | Missing draw |
| N2 | Promotion holds a draw, for example Qg6+ Qxg6+ Kxg6. | Clear |
| N3 | c8=R Ka6 Ra8# wins. Promoting to a queen stalemates. | Missing draw |
| N4 | Kd5 Kd7 holds the opposition for Black. | Clear |
| N5 | Castling short misses Rd1#. | Clear |
| N6 | Bf3+ uncovers check but misses Bb5+ winning the queen. | Clear |
| N7 | Bd2 develops and the corner knight can escape via c2. | Clear |
| N8 | Kd1 allows a1=Q+ Ke2 Qxh1 and mate within ten. | Clear |
| N9 | Kd1 reaches 100 halfmoves without a capture or pawn move. | Missing draw claim |
| N10 | Rf1 attacks down a half-open file. | Clear |

Legal search checked the short mates against every defence and ruled out mate within two on the controls. N8 is an engine result confirmed at depth 26, without exhaustive proof. Longer endgame wins outside the tested tactics are not ruled out. After the wording change H1, N1 and N3 explain stalemate. The rule only applies when a forced mate was missed.

## Later change

C8, H7, H8 and N9 now say what was missing. The author of the change judged the new sentences, not an independent
reviewer. See the last section of `RESULTS.md`.
