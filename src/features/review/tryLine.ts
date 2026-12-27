import { Chess } from 'chess.js';
import type { AnalyzedMove } from '../../types/chess';
import { tryMoveUci } from '../../utils/chessHelpers';

export interface TryMove {
  uci: string;
  san: string;
  fen: string;
}

/** Your own tries, kept while the game is open. The key is the game ply each line branches from. */
export type TryLines = Record<number, TryMove[]>;

/** Where you are in a try: after `idx` moves of the line that branches from `ply`. */
export interface TryPosition {
  ply: number;
  idx: number;
}

export function gameFen(moves: AnalyzedMove[], ply: number): string {
  return (ply === 0 ? moves[0]?.fenBefore : moves[ply - 1]?.fenAfter) ?? new Chess().fen();
}

export function tryFen(moves: AnalyzedMove[], lines: TryLines, at: TryPosition): string {
  return at.idx === 0 ? gameFen(moves, at.ply) : lines[at.ply]?.[at.idx - 1]?.fen ?? gameFen(moves, at.ply);
}

/**
 * Plays a move from a point in a try. Repeating the line's next move steps along it;
 * a different move replaces everything after that point. Returns null for an illegal move.
 */
export function playTry(
  moves: AnalyzedMove[],
  lines: TryLines,
  at: TryPosition,
  uci: string
): { lines: TryLines; at: TryPosition } | null {
  const next = { ply: at.ply, idx: at.idx + 1 };
  const line = lines[at.ply] ?? [];
  if (line[at.idx]?.uci === uci) return { lines, at: next };
  const chess = new Chess(tryFen(moves, lines, at));
  const played = tryMoveUci(chess, uci);
  if (!played) return null;
  const move: TryMove = { uci, san: played.san, fen: chess.fen() };
  return { lines: { ...lines, [at.ply]: [...line.slice(0, at.idx), move] }, at: next };
}
