import { Chess } from 'chess.js';
import type { EvalScore } from '../types/chess';
import { stockfishEngine } from '../engine/stockfishController';
import { tryMoveUci } from '../utils/chessHelpers';
import { coachMistake, describeRefutation, type MistakeCoaching, type MistakeInput } from './mistakeCoach';

export interface WrongMoveReport {
  /** What the opponent does next. Safe to show while the player can still try again. */
  refutation: string | null;
  /** The full explanation, which names the better move. */
  coaching: MistakeCoaching | null;
  replyPv: string[];
  evalAfter?: EvalScore;
}

/** Explains a wrong move, asking Stockfish for the punishment when it is not known yet. */
export async function reportWrongMove(input: MistakeInput, depth = 12): Promise<WrongMoveReport> {
  let replyPv = input.replyPv ?? [];
  let evalAfter = input.evalAfter;
  if (replyPv.length === 0) {
    const after = new Chess(input.fen);
    if (tryMoveUci(after, input.playedUci) && !after.isGameOver()) {
      try {
        const res = await stockfishEngine.analyze({ fen: after.fen(), depth, multipv: 1 });
        replyPv = res.lines[0]?.pv.slice(0, 6) ?? [];
        evalAfter = res.lines[0]?.score ?? evalAfter;
      } catch {
        /* Offline or no engine: explain with what is known. */
      }
    }
  }
  return {
    refutation: describeRefutation(input.fen, input.playedUci, replyPv, evalAfter),
    coaching: coachMistake({ ...input, replyPv, evalAfter }),
    replyPv,
    evalAfter,
  };
}
