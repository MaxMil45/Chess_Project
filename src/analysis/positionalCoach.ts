/**
 * Deterministic Middlegame Positional Coach (zero AI).
 * Translates engine moves and refutations into concrete middlegame concepts:
 * king safety, piece activity, pawn breaks, outposts, bad trades, and prophylaxis.
 */
import { Chess, SQUARES, type Move, type Square } from 'chess.js';
import type { Color, GamePhase, MistakeTag } from '../types/chess';
import { PIECE_NAME, sqToXY, tryMoveUci } from '../utils/chessHelpers';
import { analyzeBoardVision } from './boardVision';
import { castlingGivenUp, kingCoverLost } from './moveNotes';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const PIECE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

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
  // A friendly pawn must really be able to take back there. A pinned pawn protects nothing.
  const taken = new Chess(chess.fen());
  taken.put({ type: 'n', color: enemy }, sq as Square);
  const [squares, , castling] = taken.fen().split(' ');
  return new Chess(`${squares} ${color} ${castling} - 0 1`).moves({ verbose: true }).some((m) => m.piece === 'p' && m.to === sq);
}

/** Enemy pawns that a quiet pawn move attacks. Taking a pawn is told as a capture instead. */
function breakTargets(after: Chess, mv: Move): string[] {
  const [x, y] = sqToXY(mv.to);
  if (mv.piece !== 'p' || mv.captured || mv.promotion || x < 1 || x > 6) return [];
  const rank = (mv.color === 'w' ? y + 1 : y - 1) + 1;
  return [x - 1, x + 1].map((f) => `${FILES[f]}${rank}`).filter((sq) => {
    const p = after.get(sq as Square);
    return p?.type === 'p' && p.color !== mv.color;
  });
}

/** The most valuable piece the moved piece now threatens to take: unprotected, or worth more than the attacker. */
function newlyAttacked(before: Chess, after: Chess, mv: Move): Move | null {
  // The same position with the mover to move again shows what it could really take, pins included.
  const [board, , castling] = after.fen().split(' ');
  const again = new Chess(`${board} ${mv.color} ${castling} - 0 1`);
  const threats = again.moves({ square: mv.to, verbose: true }).filter(
    (m) =>
      m.captured &&
      !before.attackers(m.to, mv.color).includes(mv.from) &&
      (PIECE_VAL[m.captured] > PIECE_VAL[m.piece] || after.attackers(m.to, after.turn()).length === 0)
  );
  return threats.sort((a, b) => PIECE_VAL[b.captured!] - PIECE_VAL[a.captured!])[0] ?? null;
}

/** What the reply does on the board, in plain words. `plain` when there is nothing to add to its name. */
function tellReply(afterPlayed: Chess, played: Move, reply: Move): { text: string; plain: boolean } {
  const say = (text: string, plain = false) => ({ text: `After ${played.san}, ${text}.`, plain });
  if (reply.captured) {
    if (played.captured && reply.to === played.to) return say(`your opponent takes back with ${reply.san}`);
    const where = reply.isEnPassant() ? 'en passant' : `on ${reply.to}`;
    return say(`your opponent can take your ${PIECE_NAME[reply.captured]} ${where} with ${reply.san}`);
  }
  if (reply.san.startsWith('O-O')) return say(`your opponent castles with ${reply.san}`, true);
  const afterReply = new Chess(reply.after);
  if (afterReply.inCheck()) return say(`your opponent has the check ${reply.san}`);
  const target = newlyAttacked(afterPlayed, afterReply, reply);
  if (target) return say(`your opponent can play ${reply.san}, which attacks your ${PIECE_NAME[target.captured!]} on ${target.to}`);
  const [pawn] = breakTargets(afterReply, reply);
  if (pawn) return say(`your opponent has the pawn break ${reply.san}, which attacks your pawn on ${pawn}`);
  const [toX, toY] = sqToXY(reply.to);
  const [fromX, fromY] = sqToXY(reply.from);
  const file = filePawnStatus(afterReply, toX, reply.color);
  if (reply.piece === 'r' && fromX !== toX && file !== 'closed') {
    return say(`your opponent can put a rook on the ${file} ${FILES[toX]}-file with ${reply.san}`);
  }
  const inMyHalf = (y: number) => (played.color === 'w' ? y <= 3 : y >= 4);
  if (reply.piece !== 'p' && inMyHalf(toY) && !inMyHalf(fromY)) {
    return say(`${reply.san} brings their ${PIECE_NAME[reply.piece]} into your half of the board`);
  }
  return say(`your opponent's best reply is ${reply.san}`, true);
}

/** How many squares a piece attacks or protects. */
function reach(chess: Chess, sq: Square, color: Color): number {
  return SQUARES.filter((s) => chess.attackers(s, color).includes(sq)).length;
}

/** What a pawn move does to your own pawns: the first one it leaves isolated, or the file it doubles them on. */
function pawnDamage(before: Chess, after: Chess, mv: Move): string | null {
  if (mv.piece !== 'p' || mv.promotion) return null;
  const own = (chess: Chess, squares: string[]) => squares.filter((sq) => chess.get(sq as Square)?.color === mv.color);
  const old = analyzeBoardVision(before.fen());
  const now = analyzeBoardVision(after.fen());
  const was = own(before, old.isolatedPawns);
  const alone = own(after, now.isolatedPawns).find((sq) => !was.includes(sq === mv.to ? mv.from : sq));
  if (alone) return `leaves your pawn on ${alone} isolated: no pawn of yours stands on the files beside it to protect it`;
  if (own(after, now.doubledPawns).length > own(before, old.doubledPawns).length) return `doubles your pawns on the ${mv.to[0]}-file`;
  return null;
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
  phase: GamePhase;
  lostPawn: boolean;
}

/**
 * Diagnoses WHY a non-blunder/positional move lost ground in concrete middlegame terms.
 */
export function diagnosePositionalMistake(input: PositionalInput): PositionalDiagnosis {
  const { fenBefore, color, playedUci, playedSan, bestUci, bestSan, replyUci, phase, lostPawn } = input;

  const before = new Chess(fenBefore);
  const afterPlayed = new Chess(fenBefore);
  const played = tryMoveUci(afterPlayed, playedUci);
  const afterBest = new Chess(fenBefore);
  const best = bestUci ? tryMoveUci(afterBest, bestUci) : null;
  const reply = replyUci ? tryMoveUci(new Chess(afterPlayed.fen()), replyUci) : null;

  if (!played || !best) return { tag: 'missed-plan', reason: `${bestSan} was stronger.` };

  const told = reply && tellReply(afterPlayed, played, reply);
  /** The reply and what it costs: the end of most explanations. */
  const then = `${told ? ` ${told.text}` : ''}${lostPawn ? ' You end up losing a pawn.' : ''}`;

  const kingSqBefore = findKingSquare(before, color);
  const homeRank = color === 'w' ? 0 : 7;
  const [bestToX, bestToY] = sqToXY(best.to);
  const [, bestFromY] = sqToXY(best.from);
  const [, playedFromY] = sqToXY(played.from);

  // 1. KING SAFETY: Best move castled while you did not
  if (best.san.startsWith('O-O') && !played.san.startsWith('O-O')) {
    return {
      tag: 'king-safety',
      reason: `${bestSan} gets your king out of the center${rooksConnected(afterBest, color) ? ' and connects your rooks' : ''}.${
        played.piece === 'k' ? '' : ` ${playedSan} leaves it there.`
      }${then}`,
    };
  }

  // 2. KING SAFETY: Pushed a pawn that covered your own king
  const cover = kingCoverLost(before, afterPlayed, played, best, phase);
  if (cover) return { tag: 'king-safety', reason: `${cover} ${bestSan} was stronger.${then}` };

  // 3. KING SAFETY: The reply checks a king that is still in the center
  if (kingSqBefore && phase !== 'endgame') {
    const [kx, ky] = sqToXY(kingSqBefore);
    if (played.piece !== 'k' && ky === homeRank && (kx === 3 || kx === 4) && reply && new Chess(reply.after).inCheck()) {
      return {
        tag: 'king-safety',
        reason: `Your king is still in the center, and ${playedSan} allows ${reply.san} with check.${lostPawn ? ' You end up losing a pawn.' : ''} ${bestSan} was stronger.`,
      };
    }
  }

  // 4. BAD TRADE: Gives up the bishop pair, or trades when a quiet move was better
  if (played.captured && PIECE_VAL[played.piece] >= 3 && PIECE_VAL[played.captured] >= 3 && reply?.captured && reply.to === played.to) {
    const pair = played.piece === 'b' && played.captured === 'n' && countPieces(before, color, 'b') === 2;
    const offBackRank = reply.piece !== 'p' && reply.piece !== 'k' && sqToXY(reply.from)[1] === 7 - homeRank && sqToXY(reply.to)[1] !== 7 - homeRank;
    return {
      tag: 'bad-trade',
      reason: `${playedSan} ${
        pair ? 'gives up your bishop pair for a knight' : `trades your ${PIECE_NAME[played.piece]} for a ${PIECE_NAME[played.captured]}`
      }.${then}${offBackRank ? ` That brings their ${PIECE_NAME[reply.piece]} off the back rank.` : ''} ${bestSan} was stronger.`,
    };
  }

  // 5. PAWN STRUCTURE: Damage the best move avoids, or a pawn break left out
  const damage = pawnDamage(before, afterPlayed, played);
  if (damage && !pawnDamage(before, afterBest, best)) {
    return { tag: 'pawn-structure', reason: `${playedSan} ${damage}. ${bestSan} was stronger.${then}` };
  }

  const [pawn] = breakTargets(afterBest, best);
  if (pawn && played.piece !== 'p') {
    return {
      tag: 'pawn-structure',
      reason: `${bestSan} was the pawn break to play: it attacks the pawn on ${pawn} and can open lines for your pieces.${then}`,
    };
  }

  // 6. PIECE ACTIVITY: Best activates a rook onto an open/half-open file or the enemy pawns' first rank
  if (best.piece === 'r') {
    const status = newOpenFile(before, afterBest, best);
    const seventhRank = color === 'w' ? 6 : 1;
    if (bestToY === seventhRank && bestFromY !== seventhRank) {
      return {
        tag: 'piece-activity',
        reason: `${bestSan} brings your rook to the rank where your opponent's pawns start.${then}`,
      };
    }
    if (status) {
      return {
        tag: 'piece-activity',
        reason: `Activate your rooks onto open files: ${bestSan} puts your rook on the ${status} ${FILES[bestToX]}-file.${then}`,
      };
    }
  }

  // 7. PIECE ACTIVITY: Best plants a piece on an outpost
  if ((best.piece === 'n' || best.piece === 'b') && isOutpostSquare(afterBest, best.to, color)) {
    return {
      tag: 'piece-activity',
      reason: `${bestSan} puts your ${PIECE_NAME[best.piece]} on an outpost: a pawn protects it on ${best.to}, and enemy pawns can't easily drive it away.${then}`,
    };
  }

  // 8. PIECE ACTIVITY: Best develops a back-rank minor piece or brings a piece towards the center
  if ((best.piece === 'n' || best.piece === 'b') && bestFromY === homeRank && playedFromY !== homeRank) {
    return {
      tag: 'piece-activity',
      reason: `Finish developing before starting side plans: ${bestSan} brings your ${PIECE_NAME[best.piece]} off the back rank into the game, while ${playedSan} ${played.piece === 'p' ? 'spends a move on a pawn' : 'moves a piece that was already out'}.${then}`,
    };
  }

  const moves = (mv: Move) => centerDistance(mv.to) - centerDistance(mv.from);
  if ('nbq'.includes(played.piece) && 'nbq'.includes(best.piece) && moves(played) > 1 && moves(best) < 0) {
    return {
      tag: 'piece-activity',
      reason: `${playedSan} takes your ${PIECE_NAME[played.piece]} away from the center. ${bestSan} brings your ${PIECE_NAME[best.piece]} towards it.${then}`,
    };
  }

  // 9. The reply itself, when there is something to say about it
  const why = explainGoodMove(fenBefore, bestUci, color, phase);
  const better = `${bestSan} was stronger.${why ? ` It ${why[0].toLowerCase()}${why.slice(1)}` : ''}`;
  const knight = phase === 'opening' && played.piece === 'p' ? { c3: 'b1', f3: 'g1', c6: 'b8', f6: 'g8' }[played.to as string] : undefined;
  const home = knight ? afterPlayed.get(knight as Square) : undefined;
  const blocked = home?.type === 'n' && home.color === color ? `${playedSan} takes the ${played.to} square away from your knight. ` : '';
  if (told && !told.plain) return { tag: 'missed-plan', reason: `${blocked}${then.trim()} ${better}` };

  // 10. Nothing stands out: what the better move does, and one habit
  if (phase === 'opening') {
    const canCastle = [...(fenBefore.split(' ')[2] ?? '')].some((c) => (color === 'w' ? 'KQ' : 'kq').includes(c));
    return {
      tag: 'piece-activity',
      reason: `${blocked}${better}${then} In the opening, bring your pieces out${canCastle ? ' and castle' : ''} early.`,
    };
  }
  if (phase === 'endgame') {
    return { tag: 'missed-plan', reason: `${better}${then} In an endgame, compare king moves and pawn moves before you choose.` };
  }
  return { tag: 'missed-plan', reason: `${better}${then} Before moving, look for your opponent's best reply.` };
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
      return `Takes your king out of the center${rooksConnected(after, color) ? ' and connects your rooks' : ''}.`;
    }

    const [toX, toY] = sqToXY(mv.to);
    const [, fromY] = sqToXY(mv.from);
    const homeRank = color === 'w' ? 0 : 7;

    if (mv.piece === 'r') {
      const seventh = color === 'w' ? 6 : 1;
      if (toY === seventh && fromY !== seventh) {
        const enemy: Color = color === 'w' ? 'b' : 'w';
        const pawnsLeft = after.board()[7 - toY].some((p) => p?.type === 'p' && p.color === enemy && after.attackers(p.square, color).includes(mv.to));
        const kingBehind = findKingSquare(after, enemy)?.[1] === (color === 'w' ? '8' : '1');
        const gains = [pawnsLeft && 'aims at the pawns still there', kingBehind && 'makes it harder for their king to come out'].filter(Boolean);
        return `Your rook reaches ${mv.to}, on the rank where your opponent's pawns start.${gains.length ? ` It ${gains.join(' and ')}.` : ''}`;
      }
      const status = newOpenFile(before, after, mv);
      if (status) {
        return `Activates your rook onto the ${status} ${FILES[toX]}-file.`;
      }
    }

    const [pawn] = breakTargets(after, mv);
    if (pawn) return `Attacks the pawn on ${pawn} with your own pawn, which can open lines for your pieces.`;

    if ((mv.piece === 'n' || mv.piece === 'b') && isOutpostSquare(after, mv.to, color)) {
      return `Plants your ${PIECE_NAME[mv.piece]} on an outpost: a pawn protects it on ${mv.to}, and enemy pawns can't easily drive it away.`;
    }

    if (mv.captured) {
      return `Takes the ${PIECE_NAME[mv.captured]}${mv.isEnPassant() ? ' en passant' : ` on ${mv.to}`}.`;
    }

    if ((mv.piece === 'n' || mv.piece === 'b') && fromY === homeRank) {
      return `Develops your ${PIECE_NAME[mv.piece]} off the back rank.`;
    }

    if (mv.piece === 'k' && phase === 'endgame' && centerDistance(mv.to) < centerDistance(mv.from)) {
      return 'Brings your king towards the center, where it can help in the endgame.';
    }

    if ('nbq'.includes(mv.piece) && centerDistance(mv.to) < centerDistance(mv.from) - 0.5) {
      const [was, now] = [reach(before, mv.from, color), reach(after, mv.to, color)];
      return `Brings your ${PIECE_NAME[mv.piece]} towards the center${now > was ? `, where it covers ${now} squares instead of ${was}` : ''}.`;
    }

    if (phase === 'opening' && mv.piece === 'p' && ['d4', 'e4', 'd5', 'e5'].includes(mv.to)) {
      return 'Puts a pawn in the center.';
    }

    return null;
  } catch {
    return null;
  }
}
