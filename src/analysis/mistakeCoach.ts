import { Chess } from 'chess.js';
import type { EvalScore, GamePhase, MistakeTag } from '../types/chess';
import { explainMove, gamePhase } from '../features/review/explain';
import { TAG_TIP } from '../features/review/gameStats';
import { computeMaterialDiff, tryMoveUci, uciToSan } from '../utils/chessHelpers';

export interface MistakeCoaching {
  /** What was wrong with the move, from the engine's own lines. */
  why: string;
  /** One habit to use next time. */
  nextTime: string;
  tags: MistakeTag[];
}

export interface MistakeInput {
  fen: string;
  playedUci: string;
  bestUci: string;
  bestPv?: string[];
  replyPv?: string[];
  evalBefore?: EvalScore;
  evalAfter?: EvalScore;
}

const DEFAULT_TIP = 'Before you move, list the checks, captures and threats for both sides.';

/** The habit to practise for a mistake, taken from its main tag. */
export function nextTimeTip(tags?: MistakeTag[], phase?: GamePhase): string {
  const main = tags?.find((t) => t !== 'time-trouble') ?? tags?.[0];
  const king = main === 'piece-activity' && phase === 'endgame' ? ' In an endgame it is often the king.' : '';
  return main ? TAG_TIP[main] + king : DEFAULT_TIP;
}

/** Explains one wrong move. The same wording is used in every training section and in Review. */
export function coachMistake(input: MistakeInput): MistakeCoaching | null {
  let chess: Chess;
  try {
    chess = new Chess(input.fen);
  } catch {
    return null;
  }
  const color = chess.turn();
  const ply = (chess.moveNumber() - 1) * 2 + (color === 'w' ? 1 : 2);
  const played = tryMoveUci(new Chess(input.fen), input.playedUci);
  const best = tryMoveUci(new Chess(input.fen), input.bestUci);
  if (!played || !best) return null;

  const phase = gamePhase(input.fen, ply);
  const result = explainMove({
    fenBefore: input.fen,
    color,
    san: played.san,
    uci: input.playedUci,
    classification: 'mistake',
    drop: 0,
    bestUci: input.bestUci,
    bestSan: best.san,
    bestPv: input.bestPv?.length ? input.bestPv : [input.bestUci],
    replyPv: input.replyPv ?? [],
    evalBefore: input.evalBefore,
    evalAfter: input.evalAfter,
    phase,
    timeTroubleSec: 0,
  });
  if (!result) return null;
  return { why: result.reason, nextTime: nextTimeTip(result.tags, phase), tags: result.tags };
}

const PIECE: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };

/**
 * What goes wrong after a move, without giving away the right answer. Used while the player can
 * still try again.
 */
export function describeRefutation(fen: string, playedUci: string, replyPv: string[], evalAfter?: EvalScore): string | null {
  const chess = new Chess(fen);
  const color = chess.turn();
  const start = computeMaterialDiff(fen).diff;
  const played = tryMoveUci(chess, playedUci);
  if (!played) return null;
  if (chess.isStalemate()) return `${played.san} is stalemate, so the game is a draw.`;
  const reply = replyPv[0] ? tryMoveUci(chess, replyPv[0]) : null;
  if (!reply) return null;

  if (evalAfter?.type === 'mate' && (color === 'w' ? evalAfter.value < 0 : evalAfter.value > 0)) {
    return chess.isCheckmate()
      ? `${played.san} allows ${reply.san}, which is checkmate.`
      : `${played.san} allows a forced checkmate, starting with ${reply.san}.`;
  }
  const line = [reply.san];
  for (const uci of replyPv.slice(1, replyPv.length >= 4 ? 4 : 2)) {
    const mv = tryMoveUci(chess, uci);
    if (!mv) break;
    line.push(mv.san);
  }
  const swing = (computeMaterialDiff(chess.fen()).diff - start) * (color === 'w' ? 1 : -1);
  if (swing <= -1) {
    return reply.captured
      ? `After ${played.san}, ${reply.san} takes your ${PIECE[reply.captured]}, and you end up losing material.`
      : `After ${played.san}, your opponent wins material with ${line.join(' ')}.`;
  }
  if (reply.san.includes('+')) return `After ${played.san}, your opponent has the check ${reply.san}, and you lose ground.`;
  return `After ${played.san}, your opponent answers ${reply.san}, and you lose ground.`;
}

/**
 * The hint shown while a blunder can still be taken back. It has to be about what Stockfish would really
 * do: the board is full of loose pieces that have nothing to do with the mistake.
 */
export function blunderHint(fen: string, playedUci: string, replyPv: string[], evalAfter?: EvalScore): string {
  return (
    describeRefutation(fen, playedUci, replyPv, evalAfter) ??
    `${uciToSan(fen, playedUci)} gives away a large part of your winning chances.`
  );
}

/** Plays a line out and returns the mate score it ends in, if it ends in checkmate. */
export function mateScoreOfLine(fen: string, pv: string[]): EvalScore | undefined {
  const chess = new Chess(fen);
  const color = chess.turn();
  for (const uci of pv) if (!tryMoveUci(chess, uci)) return undefined;
  if (!chess.isCheckmate() || chess.turn() === color) return undefined;
  const moves = Math.ceil(pv.length / 2);
  return { type: 'mate', value: color === 'w' ? moves : -moves };
}

/** A UCI line as move text, for example "Nxf7 Kxf7 Qxd8". */
export function lineToSan(fen: string, pv: string[]): string {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const uci of pv) {
    const mv = tryMoveUci(chess, uci);
    if (!mv) break;
    out.push(mv.san);
  }
  return out.join(' ');
}
