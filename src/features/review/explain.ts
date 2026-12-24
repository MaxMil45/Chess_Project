/**
 * Turns engine output into plain-language coaching notes. Everything here is deterministic
 * (material counting + the engine's own lines), no AI involved.
 */
import { Chess, type Square } from 'chess.js';
import type { Color, EvalScore, GamePhase, MistakeTag, MoveClassification, TacticMotif } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { tryMoveUci } from '../../utils/chessHelpers';
import { detectMoveMotif } from '../../analysis/tacticalMotifs';
import { diagnosePositionalMistake, explainGoodMove } from '../../analysis/positionalCoach';

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

/** "a fork", "a discovered attack", "removing the defender": reads naturally after "You missed". */
const missedMotif = (motif: TacticMotif) =>
  motif === 'Removing the Defender' ? 'the chance to remove a defender' : `a ${motif.toLowerCase()}`;

/** Material balance from `color`'s point of view, in pawns. */
function balance(chess: Chess, color: Color): number {
  let mine = 0;
  let theirs = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq) continue;
      if (sq.color === color) mine += VALUE[sq.type];
      else theirs += VALUE[sq.type];
    }
  }
  return mine - theirs;
}

/** Plays the first `plies` moves of a UCI line and returns the resulting position + SAN. */
function play(fen: string, pv: string[], plies: number): { chess: Chess; sans: string[] } {
  const chess = new Chess(fen);
  const sans: string[] = [];
  for (const u of pv.slice(0, plies)) {
    const m = tryMoveUci(chess, u);
    if (!m) break;
    sans.push(m.san);
  }
  return { chess, sans };
}

/** Material `color` has gained after the first `plies` moves of a line. */
function gainAfter(fen: string, pv: string[], plies: number, color: Color): number {
  return balance(play(fen, pv, plies).chess, color) - balance(new Chess(fen), color);
}

/**
 * Material a line wins once the opponent has answered: stopping on our own capture would count a piece
 * that is about to be taken back.
 */
function settledGain(fen: string, pv: string[], color: Color): number {
  if (pv.length >= 4) return gainAfter(fen, pv, 4, color);
  const { chess } = play(fen, pv, pv.length);
  const last = pv[pv.length - 1];
  const canRecapture = pv.length % 2 === 1 && chess.moves({ verbose: true }).some((m) => m.to === last.slice(2, 4));
  return gainAfter(fen, pv, canRecapture ? pv.length - 1 : pv.length, color);
}

export function gamePhase(fen: string, ply: number): GamePhase {
  const chess = new Chess(fen);
  let heavy = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (sq && sq.type !== 'p' && sq.type !== 'k') heavy += VALUE[sq.type];
    }
  }
  if (heavy <= 24) return 'endgame';
  if (ply <= 20) return 'opening';
  return 'middlegame';
}

function mateFor(score: EvalScore | undefined, color: Color): number | null {
  if (!score || score.type !== 'mate') return null;
  const good = color === 'w' ? score.value > 0 : score.value < 0;
  return good ? Math.abs(score.value) : null;
}

function mateAgainst(score: EvalScore | undefined, color: Color): number | null {
  if (!score || score.type !== 'mate') return null;
  const bad = color === 'w' ? score.value < 0 : score.value > 0;
  return bad ? Math.abs(score.value) : null;
}

/**
 * True when the move gives up real material (at least a minor piece net, after the obvious
 * recaptures in the engine's line) - the raw material for a "brilliant" label.
 */
export function isSacrifice(fenBefore: string, uci: string, replyPv: string[], color: Color): boolean {
  const chess = new Chess(fenBefore);
  const base = balance(chess, color);
  const m = tryMoveUci(chess, uci);
  if (!m || m.promotion) return false;
  const n = replyPv.length >= 2 ? Math.min(4, replyPv.length - (replyPv.length % 2)) : 0;
  if (n === 0) return false;
  const r = play(chess.fen(), replyPv, n);
  return base - balance(r.chess, color) >= 2;
}

export interface ExplainInput {
  fenBefore: string;
  color: Color;
  san: string;
  uci: string;
  classification: MoveClassification;
  drop: number;
  bestUci: string;
  bestSan: string;
  /** Engine's best line from the position before the move. */
  bestPv: string[];
  /** Engine's best line after the move that was played (starts with the opponent's reply). */
  replyPv: string[];
  evalBefore: EvalScore | undefined;
  evalAfter: EvalScore | undefined;
  phase: GamePhase;
  clockSec?: number;
  /** Clock below which a mistake is blamed on time pressure. */
  timeTroubleSec: number;
}

export interface Explanation {
  reason: string;
  tags: MistakeTag[];
  motif?: TacticMotif;
}

const BAD: MoveClassification[] = ['inaccuracy', 'mistake', 'blunder', 'miss'];

export function explainMove(input: ExplainInput): Explanation | null {
  const { classification, color, bestSan, san } = input;

  if (classification === 'brilliant') {
    return {
      reason: `Brilliant! ${san} gives up material, but the engine confirms it is the strongest move and your position holds up. Sacrifices like this are easy to miss.`,
      tags: [],
    };
  }
  if (classification === 'great') {
    const why = explainGoodMove(input.fenBefore, input.uci, color, input.phase);
    return {
      reason: `Only move! ${san} was the one move that kept your position healthy.${why ? ` ${why}` : ''}`,
      tags: [],
    };
  }
  if (!BAD.includes(classification)) {
    if (classification === 'best' || classification === 'excellent' || classification === 'good') {
      const why = explainGoodMove(input.fenBefore, input.uci, color, input.phase);
      if (why) return { reason: why, tags: [] };
    }
    return null;
  }

  const tags: MistakeTag[] = [];
  const notes: string[] = [];
  const before = input.evalBefore ? evalToPlayerWinPercent(input.evalBefore, color) : 50;
  const standing =
    before >= 60 ? 'kept more of your advantage' : before <= 40 ? 'gave you better chances to fight back' : 'kept your position healthier';

  const myMate = mateFor(input.evalBefore, color);
  const theirMate = mateAgainst(input.evalAfter, color);
  const playedMateToo = mateFor(input.evalAfter, color);

  // Replay both lines to count material.
  const afterPlayed = new Chess(input.fenBefore);
  const playedMove = tryMoveUci(afterPlayed, input.uci);
  const base = balance(new Chess(input.fenBefore), color);

  let lostMaterial = 0;
  let replySan = '';
  let capturedByReply: { type: string; square: string } | null = null;
  if (playedMove) {
    const replies = input.replyPv.length >= 2 ? Math.min(4, input.replyPv.length - (input.replyPv.length % 2)) : input.replyPv.length;
    const r = play(afterPlayed.fen(), input.replyPv, replies);
    lostMaterial = base - balance(r.chess, color);
    replySan = r.sans[0] ?? '';
    const first = new Chess(afterPlayed.fen());
    const m = input.replyPv[0] ? tryMoveUci(first, input.replyPv[0]) : null;
    if (m?.captured) capturedByReply = { type: m.captured, square: m.to };
  }

  // Only material the two moves really differ by explains the mistake.
  const playedPv = [input.uci, ...input.replyPv];
  const costOver = (plies: number) =>
    gainAfter(input.fenBefore, input.bestPv, plies, color) - gainAfter(input.fenBefore, playedPv, plies, color);
  const lostByMove = Math.min(lostMaterial, costOver(5));
  const wonMaterialByBest = input.bestPv.length > 0 ? settledGain(input.fenBefore, input.bestPv, color) : 0;
  const wonOnlyByBest = Math.min(wonMaterialByBest, costOver(4));
  const guarded = capturedByReply !== null && afterPlayed.attackers(capturedByReply.square as Square, color).length > 0;

  const bestMove = new Chess(input.fenBefore);
  const bestPlayed = input.bestUci ? tryMoveUci(bestMove, input.bestUci) : null;

  // Deterministic tactical motif detection for both missed best move and opponent's punishment!
  const bestMotif = input.bestUci ? detectMoveMotif(input.fenBefore, input.bestUci) : null;
  const replyMotif =
    playedMove && input.replyPv[0]
      ? detectMoveMotif(afterPlayed.fen(), input.replyPv[0])
      : null;
  let motif: TacticMotif | undefined = bestMotif?.motif ?? replyMotif?.motif;

  if (myMate !== null && playedMateToo === null) {
    tags.push('missed-mate');
    motif = bestMotif?.motif ?? (myMate === 1 ? 'Mate in 1' : 'Mate in 2+');
    notes.push(
      `You had a forced checkmate in ${myMate} with ${bestSan}${bestMotif ? ` (${bestMotif.description})` : ''}. Always check every check and capture first.`
    );
  } else if (theirMate !== null && mateAgainst(input.evalBefore, color) !== null) {
    tags.push('allowed-mate');
    notes.push(
      `Your opponent already had a forced checkmate. ${san} lets it come in ${theirMate}${replySan ? ` (starting with ${replySan})` : ''}, while ${bestSan} would have held out longer.`
    );
  } else if (theirMate !== null) {
    tags.push('allowed-mate');
    notes.push(
      `${san} lets your opponent force checkmate in ${theirMate}${replySan ? ` (starting with ${replySan})` : ''}${replyMotif ? ` — ${replyMotif.description}` : ''}. Before moving, look at what checks your opponent has against your king.`
    );
  } else if (lostByMove >= 2) {
    tags.push('hung-piece');
    if (replyMotif && replyMotif.motif !== 'Checkmate') {
      notes.push(
        `${san} runs into a ${replyMotif.motif.toLowerCase()}: ${replyMotif.description}, losing about ${lostMaterial} pawns of material.`
      );
    } else if (capturedByReply && guarded) {
      notes.push(
        `After ${san}, ${replySan} takes your ${NAME[capturedByReply.type]} on ${capturedByReply.square}. It was protected, but you still lose about ${lostMaterial} pawns of material. Before you move, count what each side gives up on that square.`
      );
    } else if (capturedByReply && playedMove && capturedByReply.square === playedMove.to) {
      notes.push(
        `${san} puts your ${NAME[playedMove.piece]} on ${playedMove.to} where it can be captured (${replySan}). Check that the square is protected before you move there.`
      );
    } else if (capturedByReply) {
      notes.push(
        `${san} leaves your ${NAME[capturedByReply.type]} on ${capturedByReply.square} unprotected: ${replySan} wins it. Ask "what can my opponent capture after this move?" every turn.`
      );
    } else {
      notes.push(
        `${san} loses about ${lostMaterial} pawns of material after ${replySan || 'your opponent’s reply'}. Look one move deeper at what your opponent can force.`
      );
    }
  } else if (wonOnlyByBest >= 2) {
    tags.push('missed-win');
    if (bestMotif) {
      notes.push(
        `You missed ${missedMotif(bestMotif.motif)}. ${bestMotif.description}, winning about ${wonMaterialByBest} pawns' worth.`
      );
    } else {
      notes.push(
        `You missed a chance to win material: ${bestSan} wins about ${wonMaterialByBest} pawns' worth. Before settling on a quiet move, scan for captures and threats.`
      );
    }
  } else if (bestMotif && input.bestUci !== input.uci) {
    tags.push('missed-forcing');
    notes.push(
      `Missed tactical motif (${bestMotif.motif}): ${bestMotif.description}. Look for forks, pins, skewers, and forcing moves first.`
    );
  } else if (bestPlayed?.captured && playedMove?.captured && bestPlayed.to === playedMove.to) {
    tags.push('missed-plan');
    notes.push(
      `Taking the ${NAME[bestPlayed.captured]} on ${bestPlayed.to} was right, but ${bestSan} ${standing}. When several pieces can capture, compare what each one leaves behind.`
    );
  } else if (bestPlayed && (bestPlayed.captured || bestMove.inCheck()) && input.bestUci !== input.uci) {
    tags.push('missed-forcing');
    notes.push(
      `${bestSan} was a ${bestMove.inCheck() ? 'check' : 'capture'} that ${standing}. Look at forcing moves (checks, captures, threats) first.`
    );
  } else {
    const diag = diagnosePositionalMistake({
      fenBefore: input.fenBefore,
      color,
      playedUci: input.uci,
      playedSan: san,
      bestUci: input.bestUci,
      bestSan,
      replyUci: input.replyPv[0],
      replySan,
      evalBefore: input.evalBefore,
      phase: input.phase,
      lostPawn: lostByMove >= 1,
    });
    tags.push(diag.tag);
    notes.push(diag.reason);
  }

  if (input.clockSec !== undefined && input.clockSec <= input.timeTroubleSec) {
    tags.push('time-trouble');
    notes.push(`You had only ${Math.round(input.clockSec)}s left, so manage your clock earlier.`);
  }

  return { reason: notes.join(' '), tags, motif };
}
