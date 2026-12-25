/** Engine access and move judging shared by the Arcade games. No React here, so whole games can be simulated. */
import { Chess, type Square } from 'chess.js';
import { enginePool } from '../../engine/enginePool';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { terminalLines } from '../../engine/terminal';
import type { Color, EngineLine } from '../../types/chess';
import { tryMoveUci } from '../../utils/chessHelpers';

/** Resolves to null when cancelled. */
export type Search = (
  fen: string,
  depth: number,
  multipv: number,
  isCancelled: () => boolean
) => Promise<EngineLine[] | null>;

/** These searches take well under a second. An engine silent for this long has crashed. */
const SEARCH_TIMEOUT_MS = 20_000;

export const poolSearch: Search = async (fen, depth, multipv, isCancelled) => {
  const done = terminalLines(fen);
  if (done) return done;
  const engine = await enginePool.acquire({ isCancelled });
  if (!engine) return null;
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const silent = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`No answer from Stockfish for ${fen}`)), SEARCH_TIMEOUT_MS);
    });
    const lines = await Promise.race([engine.search(fen, depth, multipv, isCancelled), silent]).finally(() =>
      clearTimeout(timer)
    );
    enginePool.release(engine);
    return lines;
  } catch (error) {
    enginePool.release(engine, true);
    throw error;
  }
};

/** Depth used to judge the player's moves. */
export const JUDGE_DEPTH = 10;

export const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');
export const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'b' : 'w');
export const winFor = (line: EngineLine, color: Color): number => evalToPlayerWinPercent(line.score, color);

export const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAME: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

/** Material of `color` minus material of the other side. */
export function balance(chess: Chess, color: Color): number {
  let sum = 0;
  for (const row of chess.board()) {
    for (const p of row) if (p) sum += p.color === color ? PIECE_VALUE[p.type] : -PIECE_VALUE[p.type];
  }
  return sum;
}

/** Is a forced mate for `color` on the board? */
export function matesFor(line: EngineLine, color: Color): boolean {
  return line.score.type === 'mate' && (color === 'w' ? line.score.value > 0 : line.score.value < 0);
}

const LINE_PLIES = 8;

/** Material `winner` nets over an engine line, stopping where the exchanges have settled. */
export function lineGain(fen: string, pv: string[], winner: Color): number {
  const chess = new Chess(fen);
  const start = balance(chess, winner);
  let gain = 0;
  const moves = pv.slice(0, LINE_PLIES);
  for (let i = 0; i < moves.length; i++) {
    const mover = chess.turn() as Color;
    if (!tryMoveUci(chess, moves[i])) break;
    const next = moves[i + 1];
    const nextTakes = next ? Boolean(chess.get(next.slice(2, 4) as Square)) : false;
    // Only count a balance the other side has had the chance to answer.
    if (!nextTakes && (mover !== winner || !next)) gain = balance(chess, winner) - start;
  }
  return gain;
}

/** Squares (as they stand in `fen`) of the pieces `winner` goes after in this line. */
export function lineTargets(fen: string, line: EngineLine, winner: Color): string[] {
  const chess = new Chess(fen);
  const loser = other(winner);
  const origin = new Map<string, string>();
  const targets: string[] = [];
  for (const uci of line.pv.slice(0, 6)) {
    const mv = tryMoveUci(chess, uci);
    if (!mv) break;
    if (mv.color === winner && mv.captured) targets.push(origin.get(mv.to) ?? mv.to);
    origin.set(mv.to, origin.get(mv.from) ?? mv.from);
    origin.delete(mv.from);
  }
  if (matesFor(line, winner)) {
    const king = new Chess(fen).findPiece({ type: 'k', color: loser })[0];
    if (king) targets.unshift(king);
  }
  const board = new Chess(fen);
  return [...new Set(targets)].filter((sq) => board.get(sq as Square)?.color === loser);
}

/** "Nxe5 takes the bishop." */
export function describeWin(fen: string, line: EngineLine, winner: Color): string {
  const chess = new Chess(fen);
  const first = line.pv[0] ? tryMoveUci(chess, line.pv[0]) : null;
  if (!first) return '';
  if (chess.isCheckmate()) return `${first.san} is checkmate.`;
  if (matesFor(line, winner)) return `${first.san} forces checkmate.`;
  const board = new Chess(fen);
  const biggest = lineTargets(fen, line, winner)
    .map((sq) => ({ sq, type: board.get(sq as Square)!.type }))
    .sort((a, b) => PIECE_VALUE[b.type] - PIECE_VALUE[a.type])[0];
  if (biggest && biggest.sq === first.to) return `${first.san} takes the ${PIECE_NAME[biggest.type]}.`;
  return biggest ? `${first.san} goes after the ${PIECE_NAME[biggest.type]} on ${biggest.sq}.` : `${first.san} is best.`;
}

export interface Judgement {
  /** Win chance (0-100) the mover gave away. */
  drop: number;
  /** Material the mover ends up losing, counted from before the move. */
  loss: number;
  /** A mistake with a punishment a person can see: a forced mate or at least two pawns' worth of material. */
  clear: boolean;
}

/** Win chance (0-100) a safe move may give away at most. Shared by Quick Check and Today's session. */
export const SAFE_DROP = 8;
/** True when a move gives away less than SAFE_DROP of win chance. */
export const isSafeDrop = (drop: number): boolean => drop < SAFE_DROP;

/** A move that gives away this much win chance (0-100) and material or mate is a clear trap/blunder. */
export const CLEAR_DROP = 15;

/** `reply` is the opponent's best line after the move. `bestWin` is the mover's win chance before it. */
export function judgeMove(fenBefore: string, uci: string, bestWin: number, reply: EngineLine): Judgement {
  const mover = turnOf(fenBefore);
  const chess = new Chess(fenBefore);
  const before = balance(chess, mover);
  tryMoveUci(chess, uci);
  const taken = balance(chess, mover) - before;
  const loss = lineGain(chess.fen(), reply.pv, other(mover)) - taken;
  const drop = Math.max(0, bestWin - winFor(reply, mover));
  return { drop, loss, clear: drop >= CLEAR_DROP && (loss >= 2 || matesFor(reply, other(mover))) };
}
