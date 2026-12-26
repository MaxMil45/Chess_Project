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

## Sentences that were false or misleading (`truth-results.json`)

An independent judge found nine kinds. `truth-positions.json` holds their positions and controls (28).

Old and new code were compared on the same recorded engine results: these 28, the 64 earlier positions and 24 made-up
games from `bench/games.json`, 1,667 moves in all. A script that uses chess.js and none of the app's code checked each kind.
It cannot judge advice, only facts on the board.

| Claim | Before: false of said | After: false of said |
|---|---|---|
| Rook "activated" onto a file it was on, or from another open file | 116 of 228 | 0 of 112 |
| Castling "connects your rooks" | 35 of 47 | 0 of 12 |
| "Kept your position healthy" in a won or lost position | 31 of 48 | not said |
| More than "checkmate" said about a mate | 11 of 11 | 0 of 11 |
| A reply after the game was drawn or could be claimed drawn | 4 | 0 |
| Book move in a set-up position | 5 | 0 |
| "Missed middlegame plan" outside a middlegame | 35 of 108 | not said |
| "Overlooks your opponent's plan", "invades", "prophylaxis" | 38 | not said |
| A capture described only as "your opponent gets" | 44 | 0 |
| "You lose a pawn" when something else was lost | 4 of 24 | 0 of 21 |

On the 64 earlier positions: 0 false claims of these kinds, every forced mate still named (11, 6 and 4), 0 false mates.

**5 grades changed, all because a set-up position is no longer matched against the opening book:** H4 blunder → miss, W2 book → mistake, W3 book → excellent, W6 book → inaccuracy, F2 blunder → miss.
H4 and F2 were matched because h3 and b2-b3 are also first moves of openings. The book skips the deeper check.

Every sentence that changed there (50 of 64 did not):

| Move | Before | After |
|---|---|---|
| A1 g4 | g4 lets your opponent force checkmate in 1: Qh4#. e4 would have stopped it. Before moving, look at what checks your opponent has against your king. | g4 lets your opponent force checkmate in 1: Qh4#. Nc3 would have stopped it. Before moving, look at what checks your opponent has against your king. |
| C4 h3 | You missed a fork. Ne7+ forks the king on g8 and queen on c6, winning about 6 pawns' worth. After Ne7+ Kh8 Nxc6 Rae8 Qf3 bxc6 you have won a queen for a knight. | You missed a fork. Ne7+ forks the king on g8 and queen on c6, winning about 6 pawns' worth. After Ne7+ Kh8 Nxc6 bxc6 you have won a queen for a knight. |
| C7 Qe5 | Why O-O-O is better: Secures your king and connects your rooks so they can claim open files in the middlegame. | Why O-O-O is better: Secures your king and connects your rooks. |
| K1 Ke2 | Ke2 gives up castling for good. O-O gets your king out of the center and connects your rooks. Ke2 leaves your king exposed. After Ke2, your opponent gets Nf6. | Ke2 gives up castling for good. O-O gets your king out of the center. Ke2 leaves your king exposed. After Ke2, your opponent gets Nf6. |
| K2 Rh7 | Missed middlegame plan | Missed a better plan |
| W1 f6 | f6 weakens your king's cover: it opens the diagonal from h5 to your king on e8, and a pawn cannot move back. Nc6 was stronger. After f6, your opponent gets Nxe5. | f6 weakens your king's cover: it opens the diagonal from h5 to your king on e8, and a pawn cannot move back. Nc6 was stronger. After f6, your opponent can take your pawn on e5 with Nxe5. |
| W2 g4 | (no sentence) | g4 weakens the pawn shield in front of your king, and pawns cannot move back to repair it. Be3 was stronger. After g4, your opponent gets Ng6. |
| W6 g4 | (no sentence) | Finish developing before starting side plans: Nge2 brings your knight off the back rank into the game, while g4 spends a move on a pawn. After g4, your opponent gets Nd4. |
| T7 Nxd5 | Only move! Nxd5 was the one move that kept your position healthy. Improves your knight toward the center, increasing its scope and coordination. | Only move! Nxd5 was the one move that kept your winning position. Improves your knight toward the center, increasing its scope and coordination. |
| F1 Rb2 | After Rb2 a draw can be claimed: each side has made 50 moves without a capture or a pawn move. Your rook reaches b2, on the rank where your opponent's pawns start. It makes it harder for their king to come out. | After Rb2 a draw can be claimed: each side has made 50 moves without a capture or a pawn move. |
| F2 Kb3 | After Kb3 a draw can be claimed: each side has made 50 moves without a capture or a pawn move. a4 was stronger — in the endgame, activate your king, push passed pawns, and keep rooks active. After Kb3, your opponent gets Kh7. / Missed middlegame plan | You had a forced checkmate in 7 moves or fewer, starting with a4. After Kb3 a draw can be claimed: each side has made 50 moves without a capture or a pawn move. |
| F3 Ra8# | Only move! Ra8# was the one move that kept your position healthy. Activates your rook onto the open a-file, increasing pressure down the board. | Ra8# is checkmate. |
| F4 e4 | Only move! e4 was the one move that kept your position healthy. | Only move! e4 was the one move that kept your winning position. |
| F6 Rb2 | After Rb2 the game is drawn: each side has made 75 moves without a capture or a pawn move. Your rook reaches b2, on the rank where your opponent's pawns start. It makes it harder for their king to come out. | After Rb2 the game is drawn: each side has made 75 moves without a capture or a pawn move. |

Limits

- Reviews saved earlier keep their old text until they are analysed again. Only the checkmate sentence, the labels and the
  tip are worked out when the card is shown.
- Other advice was left as it was: "challenges the center" about a pawn on the wing, "relieves pressure", "contested it first".
- A game past the 75-move limit that goes on is still graded move by move.
- Grades near a border can differ from run to run, because the engine keeps its memory between positions.
