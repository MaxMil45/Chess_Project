/** Turns a saved mistake from My Mistakes into a position for today's session. */
import { Chess } from 'chess.js';
import type { NemesisCard } from '../../types/chess';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { balance } from '../arcade/engine';
import { outcomeOf, prize, tellWin, winnerMoves, WORTH } from './outcome';
import type { SolveTask } from './solveRun';

/** Did the move in the game give a piece or checkmate away? */
function gaveAway(card: NemesisCard): boolean {
  if (!card.yourBadMoveUci || !card.replyPv?.length) return false;
  const chess = new Chess(card.fen);
  const before = balance(chess, card.playerColor);
  if (!tryMoveUci(chess, card.yourBadMoveUci)) return false;
  const taken = balance(chess, card.playerColor) - before;
  const o = outcomeOf(chess.fen(), card.replyPv);
  return o !== null && (o.mate || o.gain - taken >= WORTH);
}

/** Null when the session has no fair question for it. It then stays in My Mistakes as before. */
export function recallTask(card: NemesisCard): SolveTask | null {
  if (card.sourceModule !== 'review' && card.sourceModule !== 'tactics') return null;
  const { fen, playerColor: color, bestMoveUci: best } = card;
  try {
    const pv = card.bestPv?.[0] === best ? card.bestPv : [best];
    const base = { color, fen, lead: [] };
    const won = outcomeOf(fen, pv);
    if (won) return { ...base, line: pv.slice(0, won.plies), goal: 'win', story: tellWin(fen, pv), prize: prize(won) };
    if (card.sourceModule === 'tactics') return { ...base, line: pv, goal: 'win', story: `${winnerMoves(fen, pv, pv.length).join(', then ')}.` };
    // "Keep everything safe" is only fair where the move in the game lost something.
    if (!gaveAway(card)) return null;
    return { ...base, line: [best], goal: 'safe', story: `${uciToSan(fen, best)} was the safe move.` };
  } catch {
    return null;
  }
}
