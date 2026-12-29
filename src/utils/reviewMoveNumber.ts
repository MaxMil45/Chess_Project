import type { AnalyzedMove } from '../types/chess';

/** Ply is relative to the imported game. FEN carries the actual fullmove number. */
export function reviewMoveNumber(move: AnalyzedMove) {
  // Some older positions have a reset counter. A game cannot start before move one.
  const minimum = Math.ceil(move.ply / 2);
  return Math.max(minimum, Number(move.fenBefore?.split(' ')[5]) || minimum);
}
