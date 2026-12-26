/**
 * Deterministic Middlegame Positional Coach (zero AI).
 * Translates engine moves and refutations into concrete middlegame concepts:
 * king safety, piece activity, pawn breaks, outposts, bad trades, and prophylaxis.
 */
import { Chess, type Move } from 'chess.js';
import type { Color, EvalScore, GamePhase, MistakeTag } from '../types/chess';
import { tryMoveUci } from '../utils/chessHelpers';
import { analyzeBoardVision } from './boardVision';
import { castlingGivenUp, kingCoverLost } from './moveNotes';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const PIECE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

function sqToXY(sq: string): [number, number] {
  return [sq.charCodeAt(0) - 97, parseInt(sq[1], 10) - 1];
}

function centerDistance(sq: string): number {
  const [x, y] = sqToXY(sq);
  return Math.abs(x - 3.5) + Math.abs(y - 3.5);
}

function findKingSquare(chess: Chess, color: Color): string | null {
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const c = board[r][f];
      if (c && c.type === 'k' && c.color === color) return `${FILES[f]}${8 - r}`;
    }
  }
  return null;
}

function countPieces(chess: Chess, color: Color, type: string): number {
  let n = 0;
  for (const row of chess.board()) {
    for (const c of row) {
      if (c && c.color === color && c.type === type) n++;
    }
  }
  return n;
}

function filePawnStatus(chess: Chess, fileIdx: number, color: Color): 'open' | 'half-open' | 'closed' {
  let ownPawns = 0;
  let oppPawns = 0;
  const board = chess.board();
  for (let r = 0; r < 8; r++) {
    const c = board[r][fileIdx];
    if (c && c.type === 'p') {
      if (c.color === color) ownPawns++;
      else oppPawns++;
    }
  }
  if (ownPawns === 0 && oppPawns === 0) return 'open';
  if (ownPawns === 0 && oppPawns > 0) return 'half-open';
  return 'closed';
}

/** Two of your rooks stand on the back rank with nothing between them. */
function rooksConnected(chess: Chess, color: Color): boolean {
  const rank = chess.board()[color === 'w' ? 7 : 0].filter((p) => p !== null);
  return rank.some((p, i) => [p, rank[i + 1]].every((r) => r?.type === 'r' && r.color === color));
}

/** A rook that comes to an open or half-open file from one that was not open. Moving along a file changes nothing. */
function newOpenFile(before: Chess, after: Chess, mv: Move): 'open' | 'half-open' | null {
  const [fromX] = sqToXY(mv.from);
  const [toX] = sqToXY(mv.to);
  if (mv.piece !== 'r' || fromX === toX || filePawnStatus(before, fromX, mv.color) === 'open') return null;
  const status = filePawnStatus(after, toX, mv.color);
  return status === 'closed' ? null : status;
}

/** The reply in plain words: what it takes, or just its name. */
function tellReply(played: Move | null, reply: Move | null, playedSan: string, replySan: string): string {
  if (!reply?.captured) return `After ${playedSan}, your opponent gets ${replySan}.`;
  if (played?.captured && reply.to === played.to) return `After ${playedSan}, your opponent takes back with ${replySan}.`;
  const where = reply.isEnPassant() ? 'en passant' : `on ${reply.to}`;
  return `After ${playedSan}, your opponent can take your ${PIECE_NAME[reply.captured]} ${where} with ${replySan}.`;
}

function isOutpostSquare(chess: Chess, sq: string, color: Color): boolean {
  const [x, y] = sqToXY(sq);
  // Outpost is on ranks 4-6 for White (y=3..5) or ranks 3-5 for Black (y=2..4), central files c-f
  const inZone = color === 'w' ? y >= 3 && y <= 5 : y >= 2 && y <= 4;
  if (!inZone || x < 2 || x > 5) return false;
  const enemy: Color = color === 'w' ? 'b' : 'w';
  const board = chess.board();
  // Check if any enemy pawn on adjacent files can still advance to attack `sq`
  for (const dx of [-1, 1]) {
    const fx = x + dx;
    if (fx < 0 || fx > 7) continue;
    for (let rankIdx = 0; rankIdx < 8; rankIdx++) {
      const r = 7 - rankIdx; // board row
      const c = board[r][fx];
      if (c && c.color === enemy && c.type === 'p') {
        if (color === 'w' && rankIdx > y) return false;
        if (color === 'b' && rankIdx < y) return false;
      }
    }
  }
  // Ideally supported by a friendly pawn
  const supportRank = color === 'w' ? y - 1 : y + 1;
  if (supportRank < 0 || supportRank > 7) return false;
  for (const dx of [-1, 1]) {
    const fx = x + dx;
    if (fx < 0 || fx > 7) continue;
    const c = board[7 - supportRank][fx];
    if (c && c.color === color && c.type === 'p') return true;
  }
  return false;
}

function isPawnBreak(chessBefore: Chess, from: string, to: string, color: Color): boolean {
  const after = new Chess(chessBefore.fen());
  const mv = tryMoveUci(after, `${from}${to}`);
  if (!mv || mv.piece !== 'p') return false;
  const [tx, ty] = sqToXY(to);
  if (tx < 1 || tx > 6) return false;
  // Taking a piece wins material. Only pawn takes pawn opens the centre.
  if (mv.captured) return mv.captured === 'p';
  // Does this pawn now attack an enemy pawn in the center/flank?
  const enemy: Color = color === 'w' ? 'b' : 'w';
  const attackRank = color === 'w' ? ty + 1 : ty - 1;
  if (attackRank < 0 || attackRank > 7) return false;
  for (const dx of [-1, 1]) {
    const fx = tx + dx;
    if (fx < 0 || fx > 7) continue;
    const targetSq = `${FILES[fx]}${attackRank + 1}`;
    const p = after.get(targetSq as never);
    if (p && p.color === enemy && p.type === 'p') return true;
  }
  return false;
}

function moverAdvantageCp(score: EvalScore | undefined, color: Color): number {
  if (!score) return 0;
  const w = score.type === 'mate' ? (score.value > 0 ? 1000 : -1000) : score.value;
  return color === 'w' ? w : -w;
}

export interface PositionalDiagnosis {
  tag: MistakeTag;
  reason: string;
}

export interface PositionalInput {
  fenBefore: string;
  color: Color;
  playedUci: string;
  playedSan: string;
  bestUci: string;
  bestSan: string;
  replyUci?: string;
  replySan?: string;
  evalBefore?: EvalScore;
  phase: GamePhase;
  lostPawn: boolean;
}

/**
 * Diagnoses WHY a non-blunder/positional move lost ground in concrete middlegame terms.
 */
export function diagnosePositionalMistake(input: PositionalInput): PositionalDiagnosis {
  const { fenBefore, color, playedUci, playedSan, bestUci, bestSan, replyUci, replySan, evalBefore, phase, lostPawn } =
    input;

  const before = new Chess(fenBefore);
  const afterPlayed = new Chess(fenBefore);
  const played = tryMoveUci(afterPlayed, playedUci);
  const afterBest = new Chess(fenBefore);
  const best = bestUci ? tryMoveUci(afterBest, bestUci) : null;
  const afterReply = new Chess(afterPlayed.fen());
  const reply = replyUci ? tryMoveUci(afterReply, replyUci) : null;

  const pawnSuffix = lostPawn && replySan ? ` (and you lose a pawn after ${replySan})` : '';
  const oppReplyText = replySan ? ` ${tellReply(played, reply, playedSan, replySan)}` : '';

  if (!played || !best) {
    return {
      tag: 'missed-plan',
      reason: `${bestSan} was stronger here${pawnSuffix}.${oppReplyText} Compare your plan with your opponent's threats.`,
    };
  }

  const kingSqBefore = findKingSquare(before, color);
  const homeRank = color === 'w' ? 0 : 7;
  const [bestToX, bestToY] = sqToXY(best.to);
  const [, bestFromY] = sqToXY(best.from);
  const [, playedFromY] = sqToXY(played.from);
  const [playedToX, playedToY] = sqToXY(played.to);

  // 1. KING SAFETY: Best move castled while you delayed castling
  if (best.san.startsWith('O-O') && !played.san.startsWith('O-O')) {
    return {
      tag: 'king-safety',
      reason: `${bestSan} gets your king out of the center${rooksConnected(afterBest, color) ? ' and connects your rooks' : ''}. ${
        castlingGivenUp(before, afterPlayed, played, phase) ? playedSan : `Delaying castling with ${playedSan}`
      } leaves your king exposed${pawnSuffix}.${oppReplyText}`,
    };
  }

  // 2. KING SAFETY: Pushed a pawn that covered your own king
  const cover = kingCoverLost(before, afterPlayed, played, best, phase);
  if (cover) {
    return { tag: 'king-safety', reason: `${cover} ${bestSan} was stronger${pawnSuffix}.${oppReplyText}` };
  }

  // 3. KING SAFETY: Opponent reply directly checks or targets uncastled king in center
  if (kingSqBefore && phase !== 'endgame') {
    const [kx, ky] = sqToXY(kingSqBefore);
    if (ky === homeRank && (kx === 3 || kx === 4) && reply && afterReply.inCheck()) {
      return {
        tag: 'king-safety',
        reason: `Your king is still in the center, and ${playedSan} allows ${replySan} with check. ${bestSan} protected your king and kept control.`,
      };
    }
  }

  // 4. BAD TRADE: Trading bishop pair or helping opponent activate a passive piece
  if (played.captured && PIECE_VAL[played.piece] >= 3 && PIECE_VAL[played.captured] >= 3) {
    const hadBishopPair = countPieces(before, color, 'b') === 2;
    if (hadBishopPair && played.piece === 'b' && played.captured === 'n' && best.san !== played.san) {
      return {
        tag: 'bad-trade',
        reason: `${playedSan} gives up your bishop pair for a knight without enough compensation. Keeping the tension with ${bestSan} preserved your long-term activity.${oppReplyText}`,
      };
    }
    if (reply && reply.captured && reply.to === played.to && reply.piece !== 'p') {
      const [, replyFromY] = sqToXY(reply.from);
      const enemyBackRank = color === 'w' ? 7 : 0;
      if (replyFromY === enemyBackRank) {
        return {
          tag: 'bad-trade',
          reason: `Trading with ${playedSan} helps your opponent activate their ${PIECE_NAME[reply.piece]} with ${replySan}. Maintaining tension with ${bestSan} was stronger.`,
        };
      }
    }
    if (best.captured === undefined) {
      return {
        tag: 'bad-trade',
        reason: `Initiating the trade with ${playedSan} relieves pressure and improves your opponent's coordination.${oppReplyText} ${bestSan} kept your active pieces on the board.`,
      };
    }
  }

  // 5. ADVANTAGE CONVERSION: Already clearly winning (+2.0+), best simplifies
  if (moverAdvantageCp(evalBefore, color) >= 200 && best.captured && !played.captured) {
    const isQueenTrade = best.piece === 'q' && best.captured === 'q';
    return {
      tag: 'missed-plan',
      reason: isQueenTrade
        ? `You are already ahead — ${bestSan} trades queens to shut down counterplay and cruise into a winning endgame. ${playedSan} keeps unnecessary complications alive.${oppReplyText}`
        : `When you are clearly ahead, look to simplify: ${bestSan} reduces your opponent's counterplay cleanly, whereas ${playedSan} lets them stay active.${oppReplyText}`,
    };
  }

  // 6. PAWN STRUCTURE: Created isolated/doubled pawns or missed a key pawn break
  if (played.piece === 'p') {
    const visBefore = analyzeBoardVision(fenBefore);
    const visAfter = analyzeBoardVision(afterPlayed.fen());
    const ownIsoBefore = visBefore.isolatedPawns.filter((sq) => before.get(sq as never)?.color === color).length;
    const ownIsoAfter = visAfter.isolatedPawns.filter((sq) => afterPlayed.get(sq as never)?.color === color).length;
    const ownDblBefore = visBefore.doubledPawns.filter((sq) => before.get(sq as never)?.color === color).length;
    const ownDblAfter = visAfter.doubledPawns.filter((sq) => afterPlayed.get(sq as never)?.color === color).length;

    if (ownIsoAfter > ownIsoBefore || ownDblAfter > ownDblBefore) {
      return {
        tag: 'pawn-structure',
        reason: `${playedSan} damages your pawn structure (creating ${ownIsoAfter > ownIsoBefore ? 'an isolated pawn' : 'doubled pawns'} that become long-term targets). ${bestSan} kept your pawns healthier.${oppReplyText}`,
      };
    }
  }

  if (best.piece === 'p' && isPawnBreak(before, best.from, best.to, color) && played.piece !== 'p') {
    return {
      tag: 'pawn-structure',
      reason: `${bestSan} was the key pawn break to challenge the center and open lines for your pieces. ${playedSan} was too passive and lets your opponent take the initiative.${oppReplyText}`,
    };
  }

  // 7. PIECE ACTIVITY: Best activates a rook onto an open/half-open file or the enemy pawns' first rank
  if (best.piece === 'r') {
    const status = newOpenFile(before, afterBest, best);
    const seventhRank = color === 'w' ? 6 : 1;
    if (bestToY === seventhRank && bestFromY !== seventhRank) {
      return {
        tag: 'piece-activity',
        reason: `${bestSan} brings your rook to the rank where your opponent's pawns start, deep in their position. ${playedSan} missed that.${oppReplyText}`,
      };
    }
    if (status) {
      return {
        tag: 'piece-activity',
        reason: `Activate your rooks onto open files: ${bestSan} puts your rook on the ${status} ${FILES[bestToX]}-file.${played.piece === 'r' ? '' : ` ${playedSan} left your rook passive.`}${oppReplyText}`,
      };
    }
  }

  // 8. PIECE ACTIVITY: Best plants a piece on a strong outpost
  if ((best.piece === 'n' || best.piece === 'b') && isOutpostSquare(afterBest, best.to, color)) {
    return {
      tag: 'piece-activity',
      reason: `${bestSan} claims a strong central outpost on ${best.to} where enemy pawns can't easily kick it. ${playedSan} missed the chance to dominate key squares.${oppReplyText}`,
    };
  }

  // 9. PIECE ACTIVITY: Best develops a back-rank minor piece or improves a rim/passive piece
  if (
    (best.piece === 'n' || best.piece === 'b') &&
    bestFromY === homeRank &&
    playedFromY !== homeRank
  ) {
    return {
      tag: 'piece-activity',
      reason: `Finish developing before starting side plans: ${bestSan} brings your ${PIECE_NAME[best.piece]} off the back rank into the game, while ${playedSan} ${played.piece === 'p' ? 'spends a move on a pawn' : 'moves a piece that was already out'}${pawnSuffix}.${oppReplyText}`,
    };
  }

  if (
    played.piece !== 'p' &&
    best.piece !== 'p' &&
    (playedToX === 0 || playedToX === 7 || centerDistance(played.to) > centerDistance(played.from) + 1) &&
    centerDistance(best.to) < centerDistance(best.from)
  ) {
    return {
      tag: 'piece-activity',
      reason: `${playedSan} drifts your ${PIECE_NAME[played.piece]} away from the center. ${bestSan} centralized and improved your worst-placed piece instead.${oppReplyText}`,
    };
  }

  // 10. THE REPLY: it takes something, comes into your half, breaks with a pawn or takes over a file
  if (reply) {
    const [rx, ry] = sqToXY(reply.to);
    const [replyFromX, replyFromY] = sqToXY(reply.from);
    const inMyHalf = (y: number) => (color === 'w' ? y <= 3 : y >= 4);
    const comesIn = inMyHalf(ry) && !inMyHalf(replyFromY);
    if (reply.piece !== 'p' && (reply.captured || comesIn)) {
      const what = reply.captured
        ? oppReplyText.trim()
        : `After ${playedSan}, ${replySan} brings their ${PIECE_NAME[reply.piece]} into your half of the board.`;
      return {
        tag: 'missed-plan',
        reason: `${what}${lostPawn ? ' You end up losing a pawn.' : ''} ${bestSan} was stronger.`,
      };
    }
    const takesPiece = reply.captured !== undefined && reply.captured !== 'p';
    if (reply.piece === 'p' && !takesPiece && isPawnBreak(afterPlayed, reply.from, reply.to, color === 'w' ? 'b' : 'w')) {
      return {
        tag: 'missed-plan',
        reason: `${playedSan} lets your opponent strike with the ${replySan} pawn break${pawnSuffix}. Ask "what is my opponent's next break?" — ${bestSan} contested it first.`,
      };
    }
    if (reply.piece === 'r' && replyFromX !== rx && filePawnStatus(afterPlayed, rx, color === 'w' ? 'b' : 'w') !== 'closed') {
      return {
        tag: 'missed-plan',
        reason: `${playedSan} hands over the ${FILES[rx]}-file to ${replySan}${pawnSuffix}. ${bestSan} was stronger.`,
      };
    }
  }

  // 11. Phase-aware fallback (still concrete!)
  if (phase === 'opening') {
    const canCastle = [...(fenBefore.split(' ')[2] ?? '')].some((c) => (color === 'w' ? 'KQ' : 'kq').includes(c));
    return {
      tag: 'piece-activity',
      reason: `${bestSan} was stronger${pawnSuffix} — prioritize rapid development${canCastle ? ', central control, and castling' : ' and central control'}.${oppReplyText}`,
    };
  }
  if (phase === 'endgame') {
    return {
      tag: 'missed-plan',
      reason: `${bestSan} was stronger${pawnSuffix} — in the endgame, activate your king, push passed pawns, and keep rooks active.${oppReplyText}`,
    };
  }
  return {
    tag: 'missed-plan',
    reason: `${bestSan} improved your coordination more cleanly${pawnSuffix}.${oppReplyText} Before moving, check your worst-placed piece and your opponent's best reply.`,
  };
}

/**
 * Generates a DecodeChess-style plain-English strategic explanation for a GOOD / BEST / GREAT move
 * so clicking "Explain" on ANY move teaches the middlegame concept behind it.
 */
export function explainGoodMove(
  fenBefore: string,
  uci: string,
  color: Color,
  phase: GamePhase
): string | null {
  try {
    const before = new Chess(fenBefore);
    const after = new Chess(fenBefore);
    const mv = tryMoveUci(after, uci);
    if (!mv) return null;
    if (after.isCheckmate()) return 'It is checkmate.';

    if (mv.san.startsWith('O-O')) {
      return `Secures your king${rooksConnected(after, color) ? ' and connects your rooks' : ''}.`;
    }

    const [toX, toY] = sqToXY(mv.to);
    const [, fromY] = sqToXY(mv.from);
    const homeRank = color === 'w' ? 0 : 7;

    if (mv.piece === 'r') {
      const seventh = color === 'w' ? 6 : 1;
      if (toY === seventh && fromY !== seventh) {
        const enemy: Color = color === 'w' ? 'b' : 'w';
        const pawnsLeft = after.board()[7 - toY].some((p) => p?.type === 'p' && p.color === enemy);
        const kingBehind = findKingSquare(after, enemy)?.[1] === (color === 'w' ? '8' : '1');
        const gains = [pawnsLeft && 'aims at the pawns still there', kingBehind && 'makes it harder for their king to come out'].filter(Boolean);
        return `Your rook reaches ${mv.to}, on the rank where your opponent's pawns start.${gains.length ? ` It ${gains.join(' and ')}.` : ''}`;
      }
      const status = newOpenFile(before, after, mv);
      if (status) {
        return `Activates your rook onto the ${status} ${FILES[toX]}-file, increasing pressure down the board.`;
      }
    }

    if (mv.piece === 'p' && isPawnBreak(before, mv.from, mv.to, color)) {
      return `Timely pawn break (${mv.san}) that challenges the center and opens lines for your pieces.`;
    }

    if ((mv.piece === 'n' || mv.piece === 'b') && isOutpostSquare(after, mv.to, color)) {
      return `Plants your ${PIECE_NAME[mv.piece]} on a strong outpost at ${mv.to} where enemy pawns can't easily drive it away.`;
    }

    if ((mv.piece === 'n' || mv.piece === 'b') && fromY === homeRank) {
      return `Develops your ${PIECE_NAME[mv.piece]} off the back rank toward active central squares.`;
    }

    if (mv.piece === 'k' && phase === 'endgame' && centerDistance(mv.to) < centerDistance(mv.from)) {
      return 'Centralizes your king for the endgame — an active king is often worth a minor piece.';
    }

    if ('nbq'.includes(mv.piece) && centerDistance(mv.to) < centerDistance(mv.from) - 0.5) {
      return `Improves your ${PIECE_NAME[mv.piece]} toward the center, increasing its scope and coordination.`;
    }

    if (mv.captured) {
      return `Takes the ${PIECE_NAME[mv.captured]}${mv.isEnPassant() ? ' en passant' : ` on ${mv.to}`}.`;
    }

    return null;
  } catch {
    return null;
  }
}
