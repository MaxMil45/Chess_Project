/** After the board flips: help that gets clearer with every miss, until the player finds the punishment. */
import { Chess, type Square } from 'chess.js';
import type { EngineLine } from '../../types/chess';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { describeWin, JUDGE_DEPTH, lineTargets, PIECE_NAME, turnOf, winFor, type Search } from './engine';

export interface FlipState {
  /** The player's move being examined. */
  san: string;
  /** What led here: the opponent's move before it, if any. */
  before: string | null;
  misses: number;
  /** Red: pieces in trouble. */
  danger: string[];
  /** Green: the piece to use, then also where it goes. */
  help: string[];
}

/** From this many misses on, the answer is partly shown, so finding it no longer counts as the player's own. */
export const HELPED_AT = 3;

export const newFlip = (san: string, before: string | null): FlipState => ({ san, before, misses: 0, danger: [], help: [] });

export interface Tried {
  good: boolean;
  /** The best answer to the player's try. */
  reply: EngineLine | null;
}

/** Any move that keeps most of the advantage counts, not only the engine's. Null when cancelled. */
export async function tryAnswer(
  fen: string,
  uci: string,
  best: EngineLine,
  slack: number,
  search: Search,
  stale: () => boolean
): Promise<Tried | null> {
  if (uci === best.uciMove) return { good: true, reply: null };
  const chess = new Chess(fen);
  if (!tryMoveUci(chess, uci)) return { good: false, reply: null };
  const lines = await search(chess.fen(), JUDGE_DEPTH, 1, stale);
  if (!lines || stale()) return null;
  const reply = lines[0] ?? null;
  return { good: Boolean(reply) && winFor(reply!, turnOf(fen)) >= winFor(best, turnOf(fen)) - slack, reply };
}

/** The next rung after a miss. `uci` is null when the player called a real mistake safe. */
export function nextRung(
  flip: FlipState,
  fen: string,
  best: EngineLine,
  uci: string | null,
  reply: EngineLine | null
): { flip: FlipState; text: string } {
  const side = turnOf(fen);
  const misses = uci === null ? Math.max(2, flip.misses + 1) : flip.misses + 1;
  const targets = lineTargets(fen, best, side);
  const danger = misses >= 2 ? targets.slice(0, 1) : [];
  const from = best.uciMove.slice(0, 2);
  const to = best.uciMove.slice(2, 4);
  const help = misses >= HELPED_AT + 1 ? [from, to] : misses >= HELPED_AT ? [from] : [];

  let answer = '';
  if (uci === null) answer = `It isn't safe. `;
  else {
    const after = new Chess(fen);
    tryMoveUci(after, uci);
    const back = reply?.uciMove ? ` could be met by ${uciToSan(after.fen(), reply.uciMove)}` : ' does not punish it';
    answer = `${uciToSan(fen, uci)}${back}. `;
  }
  let hint = 'Look at every check and capture.';
  if (misses >= HELPED_AT + 1) hint = 'Move the green piece to the other green square.';
  else if (misses >= HELPED_AT) hint = 'Use the piece on the green square.';
  else if (misses === 2) {
    const piece = danger[0] ? new Chess(fen).get(danger[0] as Square) : undefined;
    hint = piece ? `The ${PIECE_NAME[piece.type]} on the red square is in trouble. How do you go after it?` : 'Look for a forcing move.';
  }
  return { flip: { ...flip, misses, danger, help }, text: answer + hint };
}

export const foundIt = (fen: string, uci: string, best: EngineLine): string =>
  uci === best.uciMove ? describeWin(fen, best, turnOf(fen)) : `${uciToSan(fen, uci)} works.`;
