# Are the reasons for a mistake true?

20 made-up positions (`positions.json`) and 10 held back (`heldout-positions.json`), each with the move played.
`answers.json` and `heldout-answers.json` hold the right answers. They were worked out by `prove.mjs`, which does not
use the app's explanation code, and committed before any explanation was produced.

- **Forced mates** are proved by trying every legal defence. Every shorter mate is ruled out by trying every legal attack.
- **Controls** look dangerous but are not mate. No mate within 2 moves exists for either side (every line tried).
  Where a check looks like mate, `savingMoves` lists the defences that hold.
- Stockfish at depth 20 gives the scores and the best line. `expected` states what is really lost, written by hand from that line.

Two draft positions were replaced before the freeze because the search showed they were not what they claimed to be.

    node bench/explain/prove.mjs bench/explain/positions.json out.json 20 1/2   # half of them; run 2/2 beside it
