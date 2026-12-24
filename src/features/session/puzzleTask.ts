import { Chess } from 'chess.js';
import type { BankPuzzle } from '../../data/puzzleBank';
import type { Color } from '../../types/chess';
import { tryMoveUci } from '../../utils/chessHelpers';
import { winnerMoves } from './outcome';
import type { SolveTask } from './solveRun';

/** The first move of a bank puzzle is the opponent's; it leads into the position. */
export function puzzleTask(p: BankPuzzle): SolveTask {
  const chess = new Chess(p.fen);
  const lead = tryMoveUci(chess, p.moves[0]);
  if (!lead) throw new Error(`Puzzle ${p.id} starts with an illegal move`);
  const fen = chess.fen();
  const line = p.moves.slice(1);
  const color = chess.turn() as Color;
  for (const uci of line) tryMoveUci(chess, uci);
  return {
    color,
    fen,
    lead: [{ fenBefore: p.fen, san: lead.san, uci: p.moves[0] }],
    line,
    goal: 'win',
    story: `${winnerMoves(fen, line, line.length).join(', then ')}${chess.isCheckmate() ? ': checkmate' : ''}.`,
  };
}
