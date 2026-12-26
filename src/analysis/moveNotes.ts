/**
 * Facts about one move that the evaluation alone does not tell: castling given up, cover taken away from
 * the king, a draw that can be claimed, a piece that only looks free. Each one stays silent unless it is
 * certain from the board. Deterministic, no AI.
 */
import type { Chess, Move, Square } from 'chess.js';
import type { Color, EvalScore, GamePhase } from '../types/chess';

const squaresOf = (chess: Chess, color: Color, type: string): Square[] =>
  chess.board().flat().flatMap((p) => (p && p.color === color && p.type === type ? [p.square] : []));

/**
 * "Ke2 gives up castling for good.", when this king or rook move is what ended the right. Null in an endgame
 * and when getting out of check, where the king has better things to do than castle.
 */
export function castlingGivenUp(before: Chess, after: Chess, played: Move, phase: GamePhase): string | null {
  if ((played.piece !== 'k' && played.piece !== 'r') || played.isKingsideCastle() || played.isQueensideCastle()) return null;
  if (phase === 'endgame' || before.inCheck()) return null;
  const had = before.getCastlingRights(played.color);
  const has = after.getCastlingRights(played.color);
  if (had.k === has.k && had.q === has.q) return null;
  const side = has.q ? ' on the king side' : has.k ? ' on the queen side' : '';
  return `${played.san} gives up castling${side} for good.`;
}

/**
 * A pawn move that takes cover away from a king still at home while the enemy queen is on the board.
 * One step by a rook pawn, or by a knight pawn that makes room for the bishop, is ordinary and says nothing.
 */
export function kingCoverLost(before: Chess, after: Chess, played: Move, best: Move | null, phase: GamePhase): string | null {
  const { color, from, to } = played;
  const [homeRank, pawnRank, front, side] = color === 'w' ? ['1', '2', '3', '4'] : ['8', '7', '6', '5'];
  if (played.piece !== 'p' || from[1] !== pawnRank || phase === 'endgame') return null;
  if (squaresOf(after, color === 'w' ? 'b' : 'w', 'q').length === 0) return null;
  const [king] = squaresOf(before, color, 'k');
  if (!king || king[1] !== homeRank) return null;

  if (king[0] === 'e') {
    const [beside, end] = [`g${front}`, `h${side}`] as Square[];
    if (from[0] !== 'f' || best?.from === from || after.get(beside) || after.get(end)?.color === color) return null;
    return `${played.san} weakens your king's cover: it opens the diagonal from ${end} to your king on ${king}, and a pawn cannot move back.`;
  }

  const shield = 'gh'.includes(king[0]) ? 'fgh' : 'abc'.includes(king[0]) ? 'abc' : '';
  if (!shield.includes(from[0]) || (best?.piece === 'p' && shield.includes(best.from[0]))) return null;
  if (to[1] === front) {
    if ('ah'.includes(from[0])) return null;
    const bishopHomes = from[0] === 'g' ? [`f${homeRank}`, `g${pawnRank}`] : from[0] === 'b' ? [`c${homeRank}`, `b${pawnRank}`] : [];
    if (bishopHomes.some((s) => squaresOf(before, color, 'b').includes(s as Square))) return null;
  }
  return `${played.san} weakens the pawn shield in front of your king, and pawns cannot move back to repair it.`;
}

/** The fifty-move rule, said once when the count gets there. At 75 moves the game is drawn without a claim. */
export function fiftyMoveDraw(after: Chess, san: string): string | null {
  const count = Number(after.fen().split(' ')[4]);
  if (count !== 100 && count !== 150) return null;
  if (after.isCheckmate() || after.isStalemate() || after.isInsufficientMaterial()) return null;
  return count === 100
    ? `After ${san} a draw can be claimed: each side has made 50 moves without a capture or a pawn move.`
    : `After ${san} the game is drawn: each side has made 75 moves without a capture or a pawn move.`;
}

/** 'over' when no move can follow, 'claim' when either player may stop the game. Repetition needs the whole game. */
function drawState(after: Chess): 'over' | 'claim' | null {
  if (after.isCheckmate()) return null;
  const count = Number(after.fen().split(' ')[4]);
  if (count >= 150 || after.isStalemate() || after.isInsufficientMaterial()) return 'over';
  return count >= 100 ? 'claim' : null;
}

export const isDrawnGame = (after: Chess) => drawState(after) === 'over';

/** Why the game is drawn, or can be, after this move. */
export function drawNote(after: Chess, san: string): string | null {
  if (after.isStalemate()) return `${san} draws by stalemate. Your opponent has no legal move and is not in check.`;
  if (after.isInsufficientMaterial()) return `After ${san} the game is drawn: neither side has enough pieces left to give checkmate.`;
  return fiftyMoveDraw(after, san);
}

/**
 * The engine's line after a move, or nothing when the game ends there. A player who can claim a draw plays on
 * only to win: then the line is kept if it leads to mate.
 */
export function realReply(after: Chess, replyPv: string[], evalAfter: EvalScore | undefined): string[] {
  const state = drawState(after);
  const mates = evalAfter?.type === 'mate' && evalAfter.value > 0 === (after.turn() === 'w');
  return state === 'over' || (state === 'claim' && !mates) ? [] : replyPv;
}

/**
 * The checks that mate within two moves whatever the opponent does, as move text. `only` is false when the
 * line shows one of several defences. The board is left as it was.
 */
export function quickMate(chess: Chess): { line: string; only: boolean } | null {
  const checks = chess.moves().filter((san) => /[+#]$/.test(san));
  const now = checks.find((san) => san.endsWith('#'));
  if (now) return { line: now, only: true };
  for (const check of checks) {
    chess.move(check);
    const defences = chess.moves();
    let line = '';
    const mates = defences.every((defence) => {
      chess.move(defence);
      const mate = chess.moves().find((san) => san.endsWith('#'));
      chess.undo();
      if (mate) line = `${check} ${defence} ${mate}`;
      return mate !== undefined;
    });
    chess.undo();
    if (mates) return { line, only: defences.length === 1 };
  }
  return null;
}
