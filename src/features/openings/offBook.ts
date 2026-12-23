/**
 * Off-book training: when the opponent leaves the opening book, Stockfish plays their moves and grades yours.
 * Everything runs locally (single-threaded Stockfish worker); positions are analysed at a modest depth.
 */
import { Chess } from 'chess.js';
import type { Color, EvalScore } from '../../types/chess';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { explainBookMove } from './learn';

const DEPTH = 11;

export type Grade = 'great' | 'good' | 'inaccuracy' | 'mistake';

export interface MoveGrade {
  grade: Grade;
  /** Win-probability points lost versus the engine's best move. */
  drop: number;
  bestUci: string | null;
  bestSan: string | null;
  /** Plain-words idea behind the better move (empty if you played it). */
  idea: string;
  /** Short label for chips. */
  label: string;
  /** The engine's line after your move, starting with the opponent's reply. */
  replyPv: string[];
  evalAfter?: EvalScore;
}

export interface OpponentMove {
  uci: string;
  san: string;
  /** True when this is a sound move that is not in the book. */
  offBook: boolean;
}

/**
 * Choose the opponent's move from the engine's top candidates. With `avoid` (book moves) the pick is a
 * sound move that is NOT in the book, so you practise meeting a deviation. Falls back to the best move.
 */
export async function chooseOpponentMove(
  fen: string,
  opponent: Color,
  avoid: string[] = [],
  rng: () => number = Math.random
): Promise<OpponentMove | null> {
  const res = await stockfishEngine.analyze({ fen, depth: DEPTH, multipv: 6 });
  const lines = res.lines.filter((l) => l.pv.length > 0 && l.score);
  if (lines.length === 0) return null;
  const top = evalToPlayerWinPercent(lines[0].score, opponent);
  const sound = lines.filter((l) => top - evalToPlayerWinPercent(l.score, opponent) <= 12);
  const pool = sound.filter((l) => !avoid.includes(l.pv[0]));
  const chosen = pool.length > 0 ? pool[Math.floor(rng() * pool.length)] : lines[0];
  const uci = chosen.pv[0];
  return { uci, san: uciToSan(fen, uci), offBook: pool.length > 0 && avoid.length > 0 };
}

export async function bestReply(fen: string): Promise<{ uci: string; san: string } | null> {
  const res = await stockfishEngine.analyze({ fen, depth: DEPTH, multipv: 1 });
  const uci = res.bestMove ?? res.lines[0]?.pv[0] ?? null;
  return uci ? { uci, san: uciToSan(fen, uci) } : null;
}

/** Compare your move with the engine's best from the same position. */
export async function gradeMove(fenBefore: string, uci: string, color: Color): Promise<MoveGrade> {
  const after = new Chess(fenBefore);
  if (!tryMoveUci(after, uci)) {
    return { grade: 'mistake', drop: 100, bestUci: null, bestSan: null, idea: '', label: 'Illegal', replyPv: [] };
  }
  const fenAfter = after.fen();
  // Stockfish is a single-worker singleton; analyze sequentially so the 2nd call never cancels the 1st.
  const pre = await stockfishEngine.analyze({ fen: fenBefore, depth: DEPTH, multipv: 1 });
  const post = await stockfishEngine.analyze({ fen: fenAfter, depth: DEPTH, multipv: 1 });
  const s1 = pre.lines[0]?.score;
  const s2 = post.lines[0]?.score;
  const bestUci = pre.bestMove ?? pre.lines[0]?.pv[0] ?? null;
  const drop = s1 && s2 ? Math.max(0, evalToPlayerWinPercent(s1, color) - evalToPlayerWinPercent(s2, color)) : 0;
  const grade: Grade = bestUci === uci || drop <= 2 ? 'great' : drop <= 6 ? 'good' : drop <= 14 ? 'inaccuracy' : 'mistake';
  const label = { great: 'Great move', good: 'Good move', inaccuracy: 'Inaccuracy', mistake: 'Mistake' }[grade];
  let idea = '';
  let bestSan: string | null = null;
  if (bestUci) {
    bestSan = uciToSan(fenBefore, bestUci);
    if (bestUci !== uci) {
      const ex = explainBookMove(fenBefore, bestUci);
      idea = [ex.headline ? `${ex.headline}.` : '', ex.text].filter(Boolean).join(' ');
    }
  }
  return { grade, drop, bestUci, bestSan, idea, label, replyPv: post.lines[0]?.pv.slice(0, 6) ?? [], evalAfter: s2 };
}

export const GRADE_TONE: Record<Grade, 'good' | 'info' | 'bad'> = {
  great: 'good',
  good: 'good',
  inaccuracy: 'info',
  mistake: 'bad',
};
