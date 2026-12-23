import { Chess } from 'chess.js';
import type { EngineLine } from '../types/chess';

/**
 * Stockfish sends no usable line for a finished game, so callers that grade "position after the
 * move" would see nothing at all after checkmate or stalemate. This gives those positions a real
 * score: a decided mate for whoever delivered it, 0.00 for any draw, or null while play continues.
 */
export function terminalLines(fen: string): EngineLine[] | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  const line = (score: EngineLine['score']): EngineLine[] => [{ multipv: 1, depth: 0, score, pv: [], uciMove: '' }];
  if (chess.isCheckmate()) return line({ type: 'mate', value: chess.turn() === 'b' ? 1 : -1 });
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return line({ type: 'cp', value: 0 });
  return null;
}
