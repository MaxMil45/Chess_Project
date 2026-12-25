import { Chess } from 'chess.js';
import { reportWrongMove, type WrongMoveReport } from '../../analysis/engineCoach';
import { mateScoreOfLine } from '../../analysis/mistakeCoach';
import { THEME_INFO, themeLabel, type BankPuzzle } from '../../data/puzzleBank';
import { addNemesisMistake } from '../../db/database';
import { uciToSan } from '../../utils/chessHelpers';
import type { PuzzleMiss } from './PuzzleBoard';

export const explainPuzzleMiss = (miss: PuzzleMiss): Promise<WrongMoveReport | null> =>
  miss.playedUci
    ? reportWrongMove({
        fen: miss.fen,
        playedUci: miss.playedUci,
        bestUci: miss.bestUci,
        bestPv: miss.pv,
        evalBefore: mateScoreOfLine(miss.fen, miss.pv),
      })
    : Promise.resolve(null);

/** Puts a missed puzzle in My Mistakes, at the exact move that went wrong. */
export async function savePuzzleMiss(puzzle: BankPuzzle, miss: PuzzleMiss, report: WrongMoveReport | null): Promise<void> {
  await addNemesisMistake({
    fen: miss.fen,
    playerColor: new Chess(miss.fen).turn(),
    bestMoveUci: miss.bestUci,
    bestMoveSan: uciToSan(miss.fen, miss.bestUci) || miss.bestUci,
    yourBadMoveSan: miss.playedUci ? uciToSan(miss.fen, miss.playedUci) : 'missed',
    yourBadMoveUci: miss.playedUci,
    // Keep the full puzzle line so mate-in-4 and longer tactics are not cut off on recall.
    bestPv: [...miss.pv],
    replyPv: report?.replyPv,
    winProbDrop: 20,
    why: report?.coaching?.why ?? THEME_INFO[puzzle.primary]?.tip,
    tags: report?.coaching?.tags,
    sourceModule: 'tactics',
    sourceTitle: `${themeLabel(puzzle.primary)} (${puzzle.rating})`,
  });
}
