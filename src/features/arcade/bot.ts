/** The Arcade opponent: plays sensible, slightly loose chess and sometimes makes a mistake that can be punished. */
import { Chess, type Move, type Square } from 'chess.js';
import type { Color, EngineLine } from '../../types/chess';
import { tryMoveUci } from '../../utils/chessHelpers';
import { JUDGE_DEPTH, judgeMove, matesFor, other, turnOf, winFor, type Search } from './engine';

export type Level = 'easy' | 'normal' | 'hard';

/** `band`: most win chance an ordinary move may give away. `cp`: the same in centipawns. `heat`: how loosely it picks. */
const LEVELS: Record<Level, { band: number; cp: number; heat: number }> = {
  easy: { band: 14, cp: 160, heat: 6 },
  normal: { band: 9, cp: 110, heat: 3.5 },
  hard: { band: 5, cp: 60, heat: 1.5 },
};

export const BOT_DEPTH = 8;
const MAX_LINES = 50;
/** Verifying a mistake costs a search, so only this many are tried per turn. */
const MISTAKE_TRIES = 6;

export type Random = () => number;

export interface BotWish {
  level: Level;
  /** Try to make a mistake the player can punish. */
  mistake?: boolean;
}

/** How likely a person is to consider this move, engine opinion aside. */
export function naturalness(chess: Chess, mv: Move): number {
  let w = 1;
  const home = mv.color === 'w' ? '1' : '8';
  const early = chess.moveNumber() <= 10;
  if (mv.captured) w *= 2.5;
  if (mv.san.includes('+')) w *= 1.6;
  if (mv.flags.includes('k') || mv.flags.includes('q')) w *= 4;
  if ('cdef'.includes(mv.to[0]) && '3456'.includes(mv.to[1])) w *= 1.8;
  if (early) {
    if ((mv.piece === 'n' || mv.piece === 'b') && mv.from[1] === home) w *= 2.5;
    if (mv.piece === 'p' && 'abgh'.includes(mv.from[0])) w *= 0.3;
    if (mv.piece === 'p' && mv.from[0] === 'f') w *= 0.3;
    if (mv.piece === 'n' && 'ah'.includes(mv.to[0])) w *= 0.15;
    // Moving a developed piece again without taking anything wastes time.
    if ((mv.piece === 'n' || mv.piece === 'b') && mv.from[1] !== home && !mv.captured) w *= 0.4;
    if (mv.piece === 'r' || mv.piece === 'q') w *= 0.3;
    if (mv.piece === 'k' && !mv.flags.includes('k') && !mv.flags.includes('q')) w *= 0.1;
  }
  if (mv.piece !== 'p' && mv.to[1] === home) w *= 0.5;
  // Putting a piece where a pawn simply takes it looks like a gift, not a mistake.
  if (mv.piece !== 'p' && !mv.captured) {
    const byPawn = chess
      .attackers(mv.to as Square, other(mv.color as Color))
      .some((sq) => chess.get(sq)?.type === 'p');
    if (byPawn) w *= 0.1;
  }
  return w;
}

function pickWeighted<T>(items: T[], weight: (t: T) => number, random: Random): T {
  const total = items.reduce((s, t) => s + weight(t), 0);
  let r = random() * total;
  for (const t of items) {
    r -= weight(t);
    if (r <= 0) return t;
  }
  return items[items.length - 1];
}

const cpFor = (line: EngineLine, c: Color): number => {
  const v = line.score.type === 'mate' ? (line.score.value > 0 ? 2000 : -2000) : line.score.value;
  return c === 'w' ? v : -v;
};

export interface BotChoice {
  uci: string;
  /** The bot's win chance with its best move. */
  bestWin: number;
}

/** Null when cancelled or when there is no legal move. */
export async function chooseBotMove(
  fen: string,
  wish: BotWish,
  search: Search,
  random: Random,
  isCancelled: () => boolean
): Promise<BotChoice | null> {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (legal.length === 0) return null;
  const me = turnOf(fen);
  const lines = await search(fen, BOT_DEPTH, Math.min(MAX_LINES, legal.length), isCancelled);
  if (!lines || lines.length === 0) return null;

  const bestWin = winFor(lines[0], me);
  const bestCp = cpFor(lines[0], me);
  const options = lines.flatMap((line) => {
    const mv = legal.find((m) => `${m.from}${m.to}${m.promotion ?? ''}` === line.uciMove);
    // Nobody underpromotes by accident.
    if (!mv || (mv.promotion && mv.promotion !== 'q')) return [];
    return [{ line, mv, drop: bestWin - winFor(line, me), cp: bestCp - cpFor(line, me), nat: naturalness(chess, mv) }];
  });
  if (options.length === 0) return { uci: lines[0].uciMove, bestWin };
  type Option = (typeof options)[number];

  if (wish.mistake && bestWin > 15) {
    let pool = options.filter((o) => o.drop >= 12 && (chess.moveNumber() > 10 || !matesFor(o.line, other(me))));
    for (let i = 0; i < MISTAKE_TRIES && pool.length > 0; i++) {
      const o: Option = pickWeighted(pool, (x) => x.nat, random);
      pool = pool.filter((x) => x !== o);
      const after = new Chess(fen);
      tryMoveUci(after, o.line.uciMove);
      const reply = await search(after.fen(), JUDGE_DEPTH, 1, isCancelled);
      if (!reply) return null;
      if (!reply[0]) continue;
      const j = judgeMove(fen, o.line.uciMove, bestWin, reply[0]);
      // Throwing away the queen for nothing would decide the game by itself.
      if (j.clear && j.loss <= 6) return { uci: o.line.uciMove, bestWin };
    }
  }

  const { band, cp, heat } = LEVELS[wish.level];
  let sound = options.filter((o) => o.drop <= band && o.cp <= cp);
  if (sound.length === 0) sound = [options[0]];
  const pick = pickWeighted(sound, (o) => o.nat * Math.exp(-Math.max(0, o.drop) / heat), random);
  return { uci: pick.line.uciMove, bestWin };
}
