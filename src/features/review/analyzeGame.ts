import { bookExit, type BookExit } from '../openings/gameLeaks';
import { startingTags } from './pgnCollection';
import { Chess, DEFAULT_POSITION, validateFen } from 'chess.js';
import type { AnalyzedMove, Color, EngineLine, EvalScore, GameMeta } from '../../types/chess';
import { terminalLines } from '../../engine/terminal';
import { ENGINES_PER_GAME, enginePool } from '../../engine/enginePool';
import { withEngine, type EngineSession, type WithEngine } from '../../engine/positionSearch';
import type { PositionHistory } from '../../engine/uci';
import {
  classifyMove,
  computeSharpness,
  evalToPlayerWinPercent,
} from '../../engine/moveClassifier';
import { uciToSan } from '../../utils/chessHelpers';
import { loadOpeningTree } from '../../data/openingTree';
import { explainMove, gamePhase, isSacrifice } from './explain';
import { realReply } from '../../analysis/moveNotes';

export interface ParsedGame {
  moves: AnalyzedMove[];
  headers: Record<string, string>;
  /** Initial seconds of the time control, when known. */
  baseSeconds?: number;
}

const MAX_PGN_CHARS = 120_000;
const MAX_GAME_PLIES = 600;

/** Reads a PGN into an unanalysed move list. Returns an error string for unreadable input. */
export function parseGame(pgn: string): ParsedGame | string {
  const text = pgn.trim();
  if (!text) return 'Paste a PGN first.';
  if (text.length > MAX_PGN_CHARS) return 'Choose a game with at most 120,000 characters.';
  const { fen, setup } = startingTags(text);
  if (setup === '1' && !fen) return 'This game needs a starting position, but its FEN is missing.';
  if (setup !== undefined && setup !== '1' && setup !== '0') return 'Invalid SetUp tag. Use 1 or 0.';
  if (fen !== undefined && (fen.length > 128 || !validateFen(fen).ok)) {
    return 'This game has an invalid starting position (FEN).';
  }
  const replay = new Chess(fen);
  if (fen) {
    const turn = replay.turn();
    const [otherKing] = replay.findPiece({ type: 'k', color: turn === 'w' ? 'b' : 'w' });
    if (replay.isAttacked(otherKing, turn)) {
      return 'Invalid starting position (FEN). The side that just moved is still in check.';
    }
  }
  if (setup === '0' && replay.fen() !== DEFAULT_POSITION) {
    return 'SetUp says to use the normal start, but the FEN gives a different position.';
  }
  const loader = new Chess();
  try {
    loader.loadPgn(text);
  } catch {
    return fen ? 'Cannot review this game. Check the moves and starting position (FEN).'
      : 'Cannot read this PGN. Check the game moves.';
  }
  const history = loader.history({ verbose: true });
  if (history.length === 0) return 'No moves found in PGN.';
  if (history.length > MAX_GAME_PLIES) return `Game exceeds maximum supported length (${MAX_GAME_PLIES} plies).`;

  // Chess.com PGNs carry [%clk h:mm:ss] after every move; use them when they line up.
  const clocks = [...text.matchAll(/\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g)].map(
    (m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  );
  const hasClocks = clocks.length === history.length;

  const headers = loader.header() as Record<string, string>;
  if (history[0].before !== replay.fen()) {
    return 'Cannot review this game. The first move starts from a different position than the FEN.';
  }

  const moves: AnalyzedMove[] = [];
  for (let idx = 0; idx < history.length; idx++) {
    const m = history[idx];
    const fenBefore = replay.fen();
    try {
      replay.move(m);
    } catch {
      return 'Could not replay moves from this PGN.';
    }
    moves.push({
      ply: idx + 1,
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ''}`,
      fenBefore,
      fenAfter: replay.fen(),
      color: m.color,
      phase: gamePhase(fenBefore, idx + 1),
      clockSec: hasClocks ? clocks[idx] : undefined,
    });
  }

  const base = Number((headers.TimeControl ?? '').split('+')[0].replace(/^\d+\//, ''));
  return { moves, headers, baseSeconds: Number.isFinite(base) && base > 0 ? base : undefined };
}

export interface AnalyzeOptions {
  /** Search depth. 10 is quick, 12 is standard, 16 is deep (closest to Chess.com). */
  depth: number;
  baseSeconds?: number;
  isCancelled: () => boolean;
  /** Called with everything graded so far. `done` counts finished moves. */
  onProgress: (moves: AnalyzedMove[], done: number) => void;
  /** Lower runs first when several games are analysed at once. */
  priority?: number;
  /** How many engines this game starts with. The rest join when no other game is waiting. */
  lanes?: number;
  /** Tests and benchmarks supply their own engine. */
  engines?: number;
  withEngine?: WithEngine;
}

/** Centipawns from the mover's side (mates count as +/-1000). */
function moverCp(score: EvalScore, color: Color): number {
  const white =
    score.type === 'mate'
      ? score.value > 0
        ? 1000
        : score.value < 0
          ? -1000
          : 0
      : Math.max(-1000, Math.min(1000, score.value));
  return color === 'w' ? white : -white;
}

function isMateFor(score: EvalScore | undefined, color: Color): boolean {
  if (!score || score.type !== 'mate') return false;
  return color === 'w' ? score.value > 0 : score.value < 0;
}

/** Checks legal move count and whether `mv` is a routine recapture on the opponent's last capture square. */
function moveContext(
  mv: AnalyzedMove,
  prevMove?: AnalyzedMove
): { legalMovesCount: number; isSimpleRecapture: boolean } {
  try {
    const ch = new Chess(mv.fenBefore);
    const legal = ch.moves({ verbose: true });
    const played = legal.find(
      (m) => `${m.from}${m.to}${m.promotion ?? ''}` === mv.uci
    );
    const prevWasCapture = Boolean(prevMove && prevMove.san.includes('x'));
    const sameTargetSq = Boolean(prevMove && prevMove.uci.slice(2, 4) === mv.uci.slice(2, 4));
    const isSimpleRecapture = Boolean(played?.captured && prevWasCapture && sameTargetSq);
    return { legalMovesCount: legal.length, isSimpleRecapture };
  } catch {
    return { legalMovesCount: 2, isSimpleRecapture: false };
  }
}

const placement = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

/** The opening book only knows games that begin from the normal start. */
const fromStart = (moves: AnalyzedMove[]) => moves.length > 0 && placement(moves[0].fenBefore) === placement(DEFAULT_POSITION);

const DRAWN: EngineLine[] = [{ multipv: 1, depth: 0, score: { type: 'cp', value: 0 }, pv: [], uciMove: '' }];

function gradeMove(before: EngineLine[], after: EngineLine[], mv: AnalyzedMove, context: ReturnType<typeof moveContext>) {
  const best = before[0];
  const evalAfter = after[0]?.score;
  if (!best || !evalAfter) return null;

  const winBefore = evalToPlayerWinPercent(best.score, mv.color);
  const winAfter = evalToPlayerWinPercent(evalAfter, mv.color);
  const winSecond = before[1] ? evalToPlayerWinPercent(before[1].score, mv.color) : undefined;
  const sharpness = computeSharpness(before, mv.color);
  const isTop = Boolean(best.uciMove && mv.uci === best.uciMove);
  const cpLoss = isTop
    ? 0
    : Math.min(500, Math.max(0, moverCp(best.score, mv.color) - moverCp(evalAfter, mv.color)));
  const { legalMovesCount, isSimpleRecapture } = context;

  const graded = classifyMove({
    winProbBefore: winBefore,
    winProbAfter: winAfter,
    playedUci: mv.uci,
    bestUci: best.uciMove,
    sharpness,
    evalBefore: best.score,
    evalAfter,
    playerColor: mv.color,
    cpLoss,
    legalMovesCount,
    isSimpleRecapture,
    winProbSecond: winSecond,
  });

  return {
    best,
    evalAfter,
    winBefore,
    winAfter,
    sharpness,
    legalMovesCount,
    ...graded,
    cpLoss,
  };
}
type Graded = NonNullable<ReturnType<typeof gradeMove>>;

/** Turns a graded move into the stored result: final label, coaching note and the lines behind it. */
function finishMove(
  mv: AnalyzedMove,
  g: Graded,
  after: EngineLine[],
  ctx: { inBook: boolean; repeated: boolean; prevMove?: AnalyzedMove; timeTroubleSec: number }
): AnalyzedMove {
  const { inBook, repeated, prevMove, timeTroubleSec } = ctx;
  const { best, evalAfter, winBefore, winAfter, sharpness, drop, legalMovesCount } = g;
  let classification = g.classification;
  const bestUci = best.uciMove;
  const bestSan = bestUci ? uciToSan(mv.fenBefore, bestUci) : mv.san;

  if (
    !inBook &&
    legalMovesCount >= 2 &&
    (classification === 'best' || classification === 'great' || classification === 'excellent') &&
    drop <= 1.5 &&
    winBefore < 85 &&
    winAfter >= 45 &&
    isSacrifice(mv.fenBefore, mv.uci, after[0]?.pv ?? [], mv.color)
  ) {
    classification = 'brilliant';
  }

  // Chess.com Miss (✕):
  // 1) Opponent just blundered/mistook and you failed to punish (while staying equal/better), OR
  // 2) You had a forced checkmate and missed it (while still staying equal/better).
  const oppDrop = prevMove?.winProbDrop ?? 0;
  const missedPunishment =
    oppDrop >= 12 && winBefore >= 58 && drop >= 8 && winAfter >= 38;
  const missedForcedMate =
    isMateFor(best.score, mv.color) && !isMateFor(evalAfter, mv.color) && winAfter >= 45;
  const missed =
    !inBook &&
    (missedPunishment || missedForcedMate) &&
    (classification === 'inaccuracy' || classification === 'mistake' || classification === 'blunder');
  if (missed) classification = 'miss';

  if (inBook && drop <= 10) {
    classification = 'book';
  }

  const effectiveDrop = classification === 'book' || classification === 'best' ? 0 : drop;

  const replyPv = realReply(new Chess(mv.fenAfter), after[0]?.pv ?? [], evalAfter);
  const explanation = explainMove({
    fenBefore: mv.fenBefore,
    color: mv.color,
    san: mv.san,
    uci: mv.uci,
    classification,
    drop: effectiveDrop,
    bestUci,
    bestSan,
    bestPv: best.pv,
    replyPv,
    otherReplyPv: after[1]?.pv,
    evalBefore: best.score,
    evalAfter,
    phase: mv.phase ?? 'middlegame',
    repeated,
    clockSec: mv.clockSec,
    timeTroubleSec,
  });

  return {
    ...mv,
    classification,
    winProbBefore: winBefore,
    winProbAfter: winAfter,
    winProbDrop: effectiveDrop,
    accuracyDrop: effectiveDrop,
    cpLoss: classification === 'book' ? 0 : g.cpLoss,
    bestMoveUci: bestUci,
    bestMoveSan: bestSan,
    bestPv: best.pv.slice(0, 6),
    replyPv: replyPv.slice(0, 6),
    tacticalMotif: explanation?.motif,
    sharpness,
    evalAfter,
    reason:
      missed && missedPunishment
        ? `Your opponent had just slipped, and ${mv.san} missed the punishment (${bestSan}). ${explanation?.reason ?? ''}`.trim()
        : explanation?.reason,
    showReason: explanation?.important,
    tags: explanation?.tags,
  };
}

/**
 * Scans every position with Stockfish using Chess.com-aligned Expected Points classification,
 * horizon-matched deep verification on critical moves, and deterministic coaching notes.
 * Resolves to null if cancelled.
 *
 * Several engines share a game. Each works through a stretch of neighbouring moves in game order, exactly
 * as a single engine would: bench/quality.mjs checks that the grades stay within the variation a single
 * engine shows between runs.
 */
export async function analyzeGame(
  parsed: ParsedGame,
  opts: AnalyzeOptions
): Promise<AnalyzedMove[] | null> {
  const moves = parsed.moves.map((m) => ({ ...m }));
  const tree = await loadOpeningTree().catch(() => null);

  // How far the game stays inside opening theory.
  let bookPlies = 0;
  if (tree && fromStart(moves)) {
    const ucis = moves.map((m) => m.uci);
    while (bookPlies < ucis.length && tree.walk(ucis.slice(0, bookPlies + 1)) !== null) bookPlies++;
  }
  const timeTroubleSec = Math.max(15, (parsed.baseSeconds ?? 600) * 0.1);

  // Questionable & critical moves are re-checked deeper with horizon-matched depth (D before, D-1 after)
  // so shallow search swings don't misclassify moves compared to Chess.com.
  const verifyDepth = Math.min(18, Math.max(14, opts.depth + 4));

  /** Mates of 4 to 6 moves are often reported a move too long at verifyDepth. This usually finds the shortest. */
  const MATE_DEPTH = 24;
  const longMate = (lines: EngineLine[]) => {
    const score = lines[0]?.score;
    return score?.type === 'mate' && Math.abs(score.value) >= 4 && Math.abs(score.value) <= 6;
  };

  /** Position 0 is the start; position n is the board after move n. */
  const fens = [moves[0].fenBefore, ...moves.map((m) => m.fenAfter)];
  const finished = fens.map(terminalLines);
  /** Reaching this position for the third time lets either player claim a draw. */
  const repeated: boolean[] = fens.map(() => false);
  const histories: (PositionHistory | undefined)[] = new Array(fens.length);
  {
    let base = 0;
    let counts = new Map<string, number>();
    let hasRepeat = false;
    let prevCastling = fens[0].split(' ')[2];

    for (let pos = 0; pos < fens.length; pos++) {
      const fields = fens[pos].split(' ');
      const halfmove = Number(fields[4]);
      const castling = fields[2];
      // Pawn moves, captures (halfmove === 0) and castling-right changes cannot be undone,
      // so no position before this point can repeat again.
      if (pos > 0 && (halfmove === 0 || castling !== prevCastling)) {
        base = pos;
        counts = new Map();
        hasRepeat = false;
      }
      prevCastling = castling;

      const key = fields.slice(0, 4).join(' ');
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      if (count >= 2) hasRepeat = true;

      repeated[pos] = count >= 3 && !finished[pos];
      if (hasRepeat && pos > base) {
        histories[pos] = {
          baseFen: fens[base],
          moves: moves.slice(base, pos).map((m) => m.uci),
        };
      }
    }
  }
  const contexts = moves.map((mv, i) => moveContext(mv, moves[i - 1]));
  const grade = (before: EngineLine[], after: EngineLine[], i: number) => gradeMove(before, after, moves[i], contexts[i]);

  /** Non-book critical moves: boundary drops >= 3.5%, candidate great moves, or sacrifices. */
  const needsVerify = (g: Graded | null, after: EngineLine[], i: number): boolean => {
    const mv = moves[i];
    return Boolean(
      g &&
        i >= bookPlies &&
        verifyDepth > opts.depth &&
        (g.drop >= 3.5 ||
          g.classification === 'great' ||
          (g.drop <= 2 &&
            g.winBefore < 85 &&
            g.winAfter >= 45 &&
            isSacrifice(mv.fenBefore, mv.uci, after[0]?.pv ?? [], mv.color)))
    );
  };

  const at = async (engine: EngineSession, pos: number, depth: number) =>
    finished[pos] ?? (await engine.search(fens[pos], depth, 2, histories[pos]));

  /**
   * The position as the result of a move. A third repetition counts as the draw it allows, but if nobody
   * claims it and play goes on, the next move is judged on the position itself, through `at`.
   */
  const reached = async (engine: EngineSession, pos: number, depth: number) =>
    repeated[pos] ? DRAWN : at(engine, pos, depth);

  type Found = { g: Graded | null; after: EngineLine[] };
  const found: (Found | undefined)[] = [];

  /** Grades move `i`, looking deeper when the first look says it matters. */
  const settle = async (engine: EngineSession, i: number, before: EngineLine[], after: EngineLine[]) => {
    const g = grade(before, after, i);
    if (!needsVerify(g, after, i)) return { g, after };
    let deepBefore = await at(engine, i, verifyDepth);
    if (!deepBefore) return null;
    if (longMate(deepBefore)) deepBefore = await at(engine, i, MATE_DEPTH);
    if (!deepBefore) return null;
    let deepAfter = await reached(engine, i + 1, Math.max(10, verifyDepth - 1));
    if (!deepAfter) return null;
    if (longMate(deepAfter)) deepAfter = await reached(engine, i + 1, MATE_DEPTH);
    if (!deepAfter) return null;
    const again = grade(deepBefore, deepAfter, i);
    return again ? { g: again, after: deepAfter } : { g, after };
  };

  // A stretch is a run of moves still to be graded by one engine, in game order. Neighbouring positions
  // share most of their search tree, so long stretches are both faster and more accurate than scattered
  // moves. When an engine runs out of work it takes the back half of the longest stretch left.
  const lanes = Math.max(1, Math.min(opts.engines ?? Math.min(ENGINES_PER_GAME, enginePool.size), Math.ceil(moves.length / 4)));
  const primary = Math.min(opts.lanes ?? lanes, lanes);
  const size = Math.ceil(moves.length / primary);
  const stretches: Stretch[] = Array.from({ length: lanes }, (_, k) => ({
    next: Math.min(moves.length, k * size),
    to: k < primary ? Math.min(moves.length, (k + 1) * size) : Math.min(moves.length, k * size),
  }));

  const work = async (engine: EngineSession, mine: Stretch) => {
    // A lane without moves of its own must hold an engine before it takes moves away from another.
    if (mine.next === mine.to && !((await engine.ready()) && takeOver(stretches, mine))) return;
    let at0 = -1;
    let before: EngineLine[] | null = null;
    do {
      // The move before a stretch is worked out again (not reported) so that this engine starts from the
      // same knowledge it would have had after playing through the game.
      let i = at0 === mine.next ? at0 : Math.max(0, mine.next - 1);
      if (at0 !== i) before = await at(engine, i, opts.depth);
      for (; ; i++) {
        const mineToGrade = i === mine.next;
        if (mineToGrade && i >= mine.to) break;
        if (mineToGrade) mine.next++;
        const next: EngineLine[] | null = await reached(engine, i + 1, opts.depth);
        if (!before || !next) return;
        const r = await settle(engine, i, before, next);
        if (!r || opts.isCancelled()) return;
        if (mineToGrade) {
          found[i] = { g: r.g, after: r.after };
          report(i);
        }
        before = repeated[i + 1] && i + 1 < moves.length ? await at(engine, i + 1, opts.depth) : r.after;
        at0 = i + 1;
      }
    } while (takeOver(stretches, mine));
  };

  let done = 0;
  let allDone = () => {};
  const finish = (i: number) => {
    const f = found[i];
    if (f?.g) moves[i] = finishMove(parsed.moves[i], f.g, f.after, { inBook: i < bookPlies, repeated: repeated[i + 1], prevMove: moves[i - 1], timeTroubleSec });
  };
  const report = (i: number) => {
    done++;
    finish(i);
    // Whether a slip is a "miss" depends on the opponent's move before it, which may arrive later.
    if (found[i + 1]) finish(i + 1);
    opts.onProgress(moves.slice(), done);
    if (done === moves.length) allDone();
  };

  const lease = opts.withEngine ?? withEngine;
  const rank = opts.priority ?? 0;
  // Lanes still queueing for an engine when the last move is graded have nothing left to do.
  const isCancelled = () => done === moves.length || opts.isCancelled();
  await new Promise<void>((resolve, reject) => {
    allDone = resolve;
    Promise.all(
      stretches.map((mine, k) =>
        lease({ priority: k < primary ? rank : rank + HELPER, isCancelled }, (engine) => work(engine, mine))
      )
    ).then(() => resolve(), reject);
  });
  return done === moves.length && !opts.isCancelled() ? moves : null;
}

/** Added to a game's priority for lanes that only help out: every waiting game goes first. */
const HELPER = 1_000_000;

/** Shorter stretches stay with their engine: getting up to speed would cost another one more than it saves. */
const MIN_SHARED = 4;

/** Moves `next` up to (not including) `to` are not started yet. */
export interface Stretch {
  next: number;
  to: number;
}

/** Gives `mine` the back half of the longest stretch left. False when nothing is worth sharing. */
export function takeOver(all: Stretch[], mine: Stretch): boolean {
  let longest: Stretch | null = null;
  for (const s of all) if (s !== mine && s.to - s.next > (longest ? longest.to - longest.next : MIN_SHARED - 1)) longest = s;
  if (!longest) return false;
  const mid = longest.next + Math.ceil((longest.to - longest.next) / 2);
  mine.next = mid;
  mine.to = longest.to;
  longest.to = mid;
  return true;
}

export interface OpeningSummary {
  name: string | null;
  exit: BookExit | null;
}

/** Opening name and where the game left known theory. */
export async function describeOpening(
  moves: AnalyzedMove[],
  userColor?: Color
): Promise<OpeningSummary> {
  const tree = await loadOpeningTree().catch(() => null);
  if (!tree || !fromStart(moves)) return { name: null, exit: null };
  const ucis = moves.map((m) => m.uci);
  let name: string | null = null;
  for (let k = 0; k < ucis.length; k++) {
    const node = tree.walk(ucis.slice(0, k + 1));
    if (node === null) break;
    const entry = tree.nameAt(node);
    if (entry) name = entry.n;
  }
  return { name, exit: bookExit(tree, moves, userColor) };
}

export function hashText(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/** Builds metadata for a pasted PGN from its header tags. */
export function metaFromPgn(pgn: string, headers: Record<string, string>, userColor: Color): GameMeta {
  const r = headers.Result ?? '*';
  const result: GameMeta['result'] =
    r === '1/2-1/2' ? 'draw' : r === '1-0' ? (userColor === 'w' ? 'win' : 'loss') : r === '0-1' ? (userColor === 'b' ? 'win' : 'loss') : 'draw';
  const date = (headers.UTCDate ?? headers.Date ?? '').replace(/\./g, '-');
  const parsed = Date.parse(`${date}T${headers.UTCTime ?? '00:00:00'}Z`);
  const elo = (v?: string) => (v && Number.isFinite(Number(v)) ? Number(v) : undefined);
  return {
    id: `pgn-${hashText(pgn.replace(/\s+/g, ' ').trim())}`,
    source: 'pgn',
    pgn,
    userColor,
    white: headers.White && headers.White !== '?' ? headers.White : 'White',
    black: headers.Black && headers.Black !== '?' ? headers.Black : 'Black',
    whiteElo: elo(headers.WhiteElo),
    blackElo: elo(headers.BlackElo),
    result,
    playedAt: Number.isFinite(parsed) ? parsed : Date.now(),
  };
}
