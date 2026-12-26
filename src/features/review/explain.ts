/**
 * Turns engine output into plain-language coaching notes. Everything here is deterministic
 * (material counting + the engine's own lines), no AI involved.
 */
import { Chess, type Move, type Square } from 'chess.js';
import type { Color, EvalScore, GamePhase, MistakeTag, MoveClassification, TacticMotif } from '../../types/chess';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { tryMoveUci } from '../../utils/chessHelpers';
import { detectMoveMotif } from '../../analysis/tacticalMotifs';
import { diagnosePositionalMistake, explainGoodMove } from '../../analysis/positionalCoach';
import { castlingGivenUp, drawNote, isDrawnGame, kingCoverLost, quickMate, realReply } from '../../analysis/moveNotes';
import { pieceList } from '../session/outcome';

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
  // A piece can be taken back a move later, after a check or a threat in between.
  if (pv.length >= 6) return Math.min(gainAfter(fen, pv, 4, color), gainAfter(fen, pv, 6, color));
  if (pv.length >= 4) return gainAfter(fen, pv, 4, color);
  const { chess } = play(fen, pv, pv.length);
  const last = pv[pv.length - 1];
  const canRecapture = pv.length % 2 === 1 && chess.moves({ verbose: true }).some((m) => m.to === last.slice(2, 4));
  return gainAfter(fen, pv, canRecapture ? pv.length - 1 : pv.length, color);
}

/** Pieces `color` has won and lost after a line, equal trades left out. */
function trade(fen: string, pv: string[], color: Color): { won: string[]; lost: string[]; promoted: boolean } {
  const chess = new Chess(fen);
  const won: string[] = [];
  const lost: string[] = [];
  let promoted = false;
  for (const u of pv) {
    const m = tryMoveUci(chess, u);
    if (!m) break;
    if (m.promotion) promoted = true;
    if (!m.captured) continue;
    const [side, other] = m.color === color ? [won, lost] : [lost, won];
    const same = other.indexOf(m.captured);
    if (same >= 0) other.splice(same, 1);
    else side.push(m.captured);
  }
  return { won: won.sort(), lost: lost.sort(), promoted };
}

/**
 * "After Nf7+ Rxf7 Qxf7 you have lost a rook for a knight." The line stops as soon as the trade is complete.
 * The first `skip` moves count but are not written out. Null when captures alone do not explain the material.
 */
function tellTrade(fen: string, pv: string[], color: Color, verb: 'won' | 'lost', skip = 0): string | null {
  const total = trade(fen, pv, color);
  const [main, back] = verb === 'won' ? [total.won, total.lost] : [total.lost, total.won];
  if (total.promoted || main.length === 0) return null;
  let end = skip + 1;
  while (end < pv.length && JSON.stringify(trade(fen, pv.slice(0, end), color)) !== JSON.stringify(total)) end++;
  const sans = play(fen, pv, end).sans.slice(skip);
  return `After ${sans.join(' ')} you have ${verb} ${pieceList(main)}${back.length ? ` for ${pieceList(back)}` : ''}.`;
}

/** Longest mate written out in full: five moves. */
const MATE_PLIES = 9;

/** The moves of a line that ends in checkmate, or null if it is too long or was cut off. */
function mateLine(fen: string, pv: string[]): string | null {
  if (pv.length > MATE_PLIES) return null;
  const { chess, sans } = play(fen, pv, pv.length);
  return chess.isCheckmate() ? sans.join(' ') : null;
}

/** At Review depth the engine finds the shortest mate up to three moves. A longer one may be shorter still. */
const mateIn = (n: number) => (n <= 3 ? `in ${n}` : `in ${n} moves or fewer`);

/** "its own pawns", when that is what makes it a back-rank mate. */
const wallOf = (motif: { description: string } | null) => motif?.description.match(/trapped behind its own (.+)$/)?.[1];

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
  /** The engine's second choice of reply, when it looked at one. */
  otherReplyPv?: string[];
  evalBefore: EvalScore | undefined;
  evalAfter: EvalScore | undefined;
  phase: GamePhase;
  /** The move brought up the same position for the third time. */
  repeated?: boolean;
  clockSec?: number;
  /** Clock below which a mistake is blamed on time pressure. */
  timeTroubleSec: number;
}

export interface Explanation {
  reason: string;
  tags: MistakeTag[];
  motif?: TacticMotif;
  /** Says something the grade cannot show, so the card opens without being asked. */
  important?: boolean;
}

/**
 * One of your pieces looks free after a good move, but taking it loses. Said only when every way of taking it
 * runs into mate against any defence, or when the engine's own line shows the only capture losing material.
 */
function poisonedPiece(after: Chess, played: Move, lines: string[][]): string | null {
  const color = played.color;
  const taking = new Map<Square, Move[]>();
  for (const m of after.moves({ verbose: true })) {
    if (m.captured && VALUE[m.captured] >= 3) taking.set(m.to, [...(taking.get(m.to) ?? []), m]);
  }
  const byValue = [...taking].sort(([, a], [, b]) => VALUE[b[0].captured!] - VALUE[a[0].captured!]);
  for (const [square, captures] of byValue) {
    const piece = captures[0].captured!;
    const paid = square === played.to && played.captured ? VALUE[played.captured] : 0;
    const cheaper = captures.some((m) => m.piece !== 'k' && VALUE[m.piece] < VALUE[piece]);
    if (paid >= VALUE[piece] || (!cheaper && after.attackers(square, color).length > 0)) continue;

    const looks = `Your ${NAME[piece]} on ${square} looks free, but`;
    const mates = captures.map((m) => quickMate(new Chess(m.after)));
    const mate = mates[0];
    if (mate && mates.every(Boolean)) {
      return `${looks} it cannot be taken: ${captures[0].san} allows forced checkmate${mate.only ? ' with' : ', for example'} ${mate.line}.`;
    }
    if (captures.length > 1) continue;
    const pv = lines.find((l) => l[0] === captures[0].lan)?.slice(0, 8);
    // The gain has to hold after our last move in the line and after the answer to it.
    if (!pv || pv.length < 7) continue;
    const gain = gainAfter(after.fen(), pv, 6, color);
    if (gain < 2 || gainAfter(after.fen(), pv, 7, color) < gain) continue;
    const told = tellTrade(after.fen(), pv.slice(0, 6), color, 'won');
    if (told) return `${looks} taking it costs more than it wins. ${told}`;
  }
  return null;
}

/** The position with unusable move counters replaced, so that a hand-written FEN can still be explained. */
function withCounters(fen: string): string {
  const [board, turn, castling = '-', passant = '-', half = '', full = ''] = fen.trim().split(/\s+/);
  return [board, turn, castling, passant, /^\d+$/.test(half) ? half : '0', /^[1-9]\d*$/.test(full) ? full : '1'].join(' ');
}

const BAD: MoveClassification[] = ['inaccuracy', 'mistake', 'blunder', 'miss'];

export function explainMove(given: ExplainInput): Explanation | null {
  const fenBefore = withCounters(given.fenBefore);
  const { classification, san } = given;
  const after = new Chess(fenBefore);
  const played = tryMoveUci(after, given.uci);
  if (played && after.isCheckmate()) return { reason: `${san} is checkmate.`, tags: [] };

  // Nothing follows once the game is drawn, whatever the engine says about the position.
  const over = played !== null && isDrawnGame(after);
  const input: ExplainInput = {
    ...given,
    fenBefore,
    replyPv: played ? realReply(after, given.replyPv, given.evalAfter) : given.replyPv,
    evalAfter: over ? { type: 'cp', value: 0 } : given.evalAfter,
  };
  if (BAD.includes(classification)) return explainMistake(input);
  const draw = played && drawNote(after, san);
  if (draw && over) return { reason: draw, tags: [], important: true };
  const usual = explainSoundMove(input);
  if (classification === 'brilliant' || classification === 'book' || !played) {
    return draw ? { tags: [], ...usual, reason: [usual?.reason, draw].filter(Boolean).join(' '), important: true } : usual;
  }
  const poisoned = poisonedPiece(after, played, [input.replyPv, input.otherReplyPv ?? []]);
  if (!draw && !poisoned) return usual;
  return { tags: [], ...usual, reason: [draw, poisoned, usual?.reason].filter(Boolean).join(' '), important: true };
}

/**
 * What the only good move did. The second choice of a "great" move is at least 15 points of winning chances
 * behind and below 80, so "the one move that kept" is said only where that gap makes it true.
 */
function onlyMove({ san, uci, bestUci, evalAfter, color }: ExplainInput): string {
  if (uci !== bestUci) return `${san} is a strong move where most others are weaker.`;
  const chances = evalAfter ? evalToPlayerWinPercent(evalAfter, color) : null;
  if (chances !== null && chances >= 80) return `Only move! ${san} was the one move that kept your winning position.`;
  if (chances !== null && chances >= 45 && chances <= 55) return `Only move! ${san} was the one move that kept the game level.`;
  return `${san} was clearly stronger than any other move.`;
}

function explainSoundMove(input: ExplainInput): Explanation | null {
  const { classification, color, san } = input;

  if (classification === 'brilliant') {
    return {
      reason: `Brilliant! ${san} gives up material, but the engine confirms it is the strongest move and your position holds up. Sacrifices like this are easy to miss.`,
      tags: [],
    };
  }
  if (classification === 'great') {
    const why = explainGoodMove(input.fenBefore, input.uci, color, input.phase);
    return {
      reason: `${onlyMove(input)}${why ? ` ${why}` : ''}`,
      tags: [],
    };
  }
  if (classification === 'best' || classification === 'excellent' || classification === 'good') {
    const why = explainGoodMove(input.fenBefore, input.uci, color, input.phase);
    if (why) return { reason: why, tags: [] };
  }
  return null;
}

/** What a mate, a lost piece or a missed win already explains needs no smaller point in front of it. */
const DECISIVE: MistakeTag[] = ['missed-mate', 'allowed-mate', 'hung-piece', 'missed-win'];

function explainMistake(input: ExplainInput): Explanation {
  const { color, bestSan, san } = input;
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

  // Three moves each: a check or a pin often wins the piece only on the third.
  const replies = input.replyPv.length >= 2 ? Math.min(6, input.replyPv.length - (input.replyPv.length % 2)) : input.replyPv.length;
  let lostMaterial = 0;
  let replySan = '';
  let capturedByReply: { type: string; square: string } | null = null;
  if (playedMove) {
    const r = play(afterPlayed.fen(), input.replyPv, replies);
    lostMaterial = base - balance(r.chess, color);
    replySan = r.sans[0] ?? '';
    const first = new Chess(afterPlayed.fen());
    const m = input.replyPv[0] ? tryMoveUci(first, input.replyPv[0]) : null;
    if (m?.captured) capturedByReply = { type: m.captured, square: m.to };
  }

  const draw =
    playedMove &&
    (drawNote(afterPlayed, san) ??
      (input.repeated ? `After ${san} a draw can be claimed: the same position has come up three times.` : null));

  // Only material the two moves really differ by explains the mistake.
  const playedPv = [input.uci, ...input.replyPv];
  const costOver = (plies: number) =>
    gainAfter(input.fenBefore, input.bestPv, plies, color) - gainAfter(input.fenBefore, playedPv, plies, color);
  const lostByMove = Math.min(lostMaterial, costOver(replies + 1));
  const lossLine = tellTrade(input.fenBefore, playedPv.slice(0, replies + 1), color, 'lost', 1);
  const loss = lossLine ?? `You lose about ${lostMaterial} pawns of material.`;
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
  const isMate = (m: TacticMotif | undefined) => m === 'Checkmate' || m === 'Back-Rank Mate';

  if (myMate !== null && playedMateToo === null) {
    tags.push('missed-mate');
    // A fork on the way to mate is not the point.
    motif = isMate(bestMotif?.motif) ? bestMotif!.motif : myMate === 1 ? 'Mate in 1' : 'Mate in 2+';
    const all = mateLine(input.fenBefore, input.bestPv);
    const wall = wallOf(bestMotif);
    const advice = draw ?? 'Always check every check and capture first.';
    notes.push(
      `You had a forced checkmate ${mateIn(myMate)}${all ? ` with ${all}` : `, starting with ${bestSan}`}.${wall ? ` Their king is trapped behind its own ${wall}.` : ''} ${advice}`
    );
  } else if (theirMate !== null && mateAgainst(input.evalBefore, color) !== null) {
    tags.push('allowed-mate');
    notes.push(
      `Your opponent already had a forced checkmate. ${san} lets it come in ${theirMate}${replySan ? ` (starting with ${replySan})` : ''}, while ${bestSan} would have held out longer.`
    );
  } else if (theirMate !== null) {
    tags.push('allowed-mate');
    motif = isMate(replyMotif?.motif) ? replyMotif!.motif : undefined;
    const all = mateLine(afterPlayed.fen(), input.replyPv);
    const wall = wallOf(replyMotif);
    notes.push(
      `${san} lets your opponent force checkmate ${mateIn(theirMate)}${all ? `: ${all}` : replySan ? `, starting with ${replySan}` : ''}.${wall ? ` Your king is trapped behind its own ${wall}.` : ''}${input.evalBefore ? ` ${bestSan} would have stopped it.` : ''} Before moving, look at what checks your opponent has against your king.`
    );
  } else if (lostByMove >= 2) {
    tags.push('hung-piece');
    // When the first capture is the whole loss, the rest of the line is noise.
    const later = lossLine && capturedByReply && Math.abs(VALUE[capturedByReply.type] - lostMaterial) >= 2 ? ` ${lossLine}` : '';
    if (replyMotif && replyMotif.motif !== 'Checkmate') {
      notes.push(
        `${san} runs into a ${replyMotif.motif.toLowerCase()}: ${replyMotif.description}. ${loss}`
      );
    } else if (capturedByReply && guarded) {
      notes.push(
        `After ${san}, ${replySan} takes your ${NAME[capturedByReply.type]} on ${capturedByReply.square}. It was protected, but you still lose out. ${loss} Before you move, count what each side gives up on that square.`
      );
    } else if (capturedByReply && playedMove && capturedByReply.square === playedMove.to) {
      notes.push(
        `${san} puts your ${NAME[playedMove.piece]} on ${playedMove.to} where it can be captured (${replySan}).${later} Check that the square is protected before you move there.`
      );
    } else if (capturedByReply) {
      notes.push(
        `${san} leaves your ${NAME[capturedByReply.type]} on ${capturedByReply.square} unprotected: ${replySan} wins it.${later} Ask "what can my opponent capture after this move?" every turn.`
      );
    } else {
      notes.push(
        `${san} loses material. ${loss} Look one move deeper at what your opponent can force.`
      );
    }
  } else if (wonOnlyByBest >= 2) {
    tags.push('missed-win');
    const winLine = tellTrade(input.fenBefore, input.bestPv.slice(0, input.bestPv.length >= 6 ? 6 : 4), color, 'won');
    const won = winLine && !winLine.startsWith(`After ${bestSan} you`) ? ` ${winLine}` : '';
    if (bestMotif) {
      notes.push(
        `You missed ${missedMotif(bestMotif.motif)}. ${bestMotif.description}, winning about ${wonMaterialByBest} pawns' worth.${won}`
      );
    } else {
      notes.push(
        `You missed a chance to win material: ${bestSan} wins about ${wonMaterialByBest} pawns' worth.${won} Before settling on a quiet move, scan for captures and threats.`
      );
    }
  } else if (draw) {
    // The draw is the whole mistake.
    if (before >= 60) notes.push(`${bestSan} kept your ${before >= 80 ? 'winning position' : 'advantage'}.`);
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
    const paid = trade(input.fenBefore, playedPv.slice(0, replies + 1), color);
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
      lostPawn: lostByMove >= 1 && paid.won.length === 0 && paid.lost.join() === 'p',
    });
    tags.push(diag.tag);
    notes.push(diag.reason);
  }

  const decisive = tags.some((t) => DECISIVE.includes(t));
  if (playedMove && !decisive && !draw) {
    const start = new Chess(input.fenBefore);
    const bestKeepsCastling = !bestPlayed || !castlingGivenUp(start, bestMove, bestPlayed, input.phase);
    const castling = bestKeepsCastling ? castlingGivenUp(start, afterPlayed, playedMove, input.phase) : null;
    const cover = kingCoverLost(start, afterPlayed, playedMove, bestPlayed, input.phase);
    const small = castling ?? cover;
    if (small && !notes[0].includes(small)) notes.unshift(small);
  }
  if (draw && !notes[0]?.includes(draw)) notes[decisive ? 'push' : 'unshift'](draw);

  if (input.clockSec !== undefined && input.clockSec <= input.timeTroubleSec) {
    tags.push('time-trouble');
    notes.push(`You had only ${Math.round(input.clockSec)}s left, so manage your clock earlier.`);
  }

  return { reason: notes.join(' '), tags, motif };
}
