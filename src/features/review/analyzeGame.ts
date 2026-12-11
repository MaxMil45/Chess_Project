import { Chess } from 'chess.js';
import type { AnalyzedMove, Color, EngineLine, EvalScore } from '../../types/chess';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  classifyMove,
  computeSharpness,
  evalToPlayerWinPercent,
} from '../../engine/moveClassifier';
import { uciToSan } from '../../utils/chessHelpers';
import { loadOpeningTree } from '../../data/openingTree';
import { explainMove, gamePhase, isSacrifice } from './explain';

export interface ParsedGame {
  moves: AnalyzedMove[];
  headers: Record<string, string>;
  /** Initial seconds of the time control, when known. */
  baseSeconds?: number;
}

/** Reads a PGN into an unanalysed move list. Returns an error string for unreadable input. */
export function parseGame(pgn: string): ParsedGame | string {
  const text = pgn.trim();
  if (!text) return 'Paste a PGN first.';
  const loader = new Chess();
  try {
    loader.loadPgn(text);
  } catch {
    return 'Invalid PGN. Paste moves from Chess.com, Lichess, or standard SAN notation.';
  }
  const history = loader.history({ verbose: true });
  if (history.length === 0) return 'No moves found in PGN.';

  // Chess.com PGNs carry [%clk h:mm:ss] after every move; use them when they line up.
  const clocks = [...text.matchAll(/\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g)].map(
    (m) => Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
  );
  const hasClocks = clocks.length === history.length;

  const replay = new Chess();
  const moves: AnalyzedMove[] = history.map((m, idx) => {
    const fenBefore = replay.fen();
    replay.move(m);
    return {
      ply: idx + 1,
      san: m.san,
      uci: `${m.from}${m.to}${m.promotion ?? ''}`,
      fenBefore,
      fenAfter: replay.fen(),
      color: m.color,
      phase: gamePhase(fenBefore, idx + 1),
      clockSec: hasClocks ? clocks[idx] : undefined,
    };
  });

  const headers = loader.header() as Record<string, string>;
  const base = Number((headers.TimeControl ?? '').split('+')[0].replace(/^\d+\//, ''));
  return { moves, headers, baseSeconds: Number.isFinite(base) && base > 0 ? base : undefined };
}

export interface AnalyzeOptions {
  /** Search depth. 10 is quick, 14 is deeper. */
  depth: number;
  baseSeconds?: number;
  isCancelled: () => boolean;
  onProgress: (moves: AnalyzedMove[], done: number) => void;
}

const eloOf = (v?: string) => (v && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined);

/** Centipawns from the mover's side (mates count as +/-1000). */
function moverCp(score: EvalScore, color: Color): number {
  const white = score.type === 'mate' ? (score.value > 0 ? 1000 : score.value < 0 ? -1000 : 0) : Math.max(-1000, Math.min(1000, score.value));
  return color === 'w' ? white : -white;
}

const terminal = (fen: string, mover: Color): { lines: EngineLine[] } | null => {
  const end = new Chess(fen);
  if (end.isCheckmate()) {
    return {
      lines: [{ multipv: 1, depth: 0, score: { type: 'mate', value: mover === 'w' ? 1 : -1 }, pv: [], uciMove: '' }],
    };
  }
  if (end.isGameOver()) {
    return { lines: [{ multipv: 1, depth: 0, score: { type: 'cp', value: 0 }, pv: [], uciMove: '' }] };
  }
  return null;
};

/**
 * Scans every position once with Stockfish, grades each move, and attaches a coaching note.
 * Resolves to null if cancelled.
 */
export async function analyzeGame(
  parsed: ParsedGame,
  opts: AnalyzeOptions
): Promise<AnalyzedMove[] | null> {
  const moves = parsed.moves.map((m) => ({ ...m }));
  const tree = await loadOpeningTree().catch(() => null);

  // How far the game stays inside opening theory.
  let bookPlies = 0;
  if (tree) {
    const ucis = moves.map((m) => m.uci);
    while (bookPlies < ucis.length && tree.walk(ucis.slice(0, bookPlies + 1)) !== null) bookPlies++;
  }
  const timeTroubleSec = Math.max(15, (parsed.baseSeconds ?? 600) * 0.1);

  const run = (fen: string, depth = opts.depth) => stockfishEngine.analyze({ fen, depth, multipv: 2 });
  // Questionable moves are re-checked deeper so a shallow-search fluke can't be called a blunder.
  const verifyDepth = Math.min(18, opts.depth + 4);
  const ratings: Record<Color, number | undefined> = {
    w: eloOf(parsed.headers.WhiteElo),
    b: eloOf(parsed.headers.BlackElo),
  };

  const grade = (before: EngineLine[], after: EngineLine[], mv: AnalyzedMove) => {
    const best = before[0];
    const evalAfter = after[0]?.score;
    if (!best || !evalAfter) return null;
    const r = ratings[mv.color];
    const winBefore = evalToPlayerWinPercent(best.score, mv.color, r);
    const winAfter = evalToPlayerWinPercent(evalAfter, mv.color, r);
    const sharpness = computeSharpness(before, mv.color);
    const graded = classifyMove({
      winProbBefore: winBefore,
      winProbAfter: winAfter,
      playedUci: mv.uci,
      bestUci: best.uciMove,
      sharpness,
    });
    const stdDrop = Math.max(
      0,
      evalToPlayerWinPercent(best.score, mv.color) - evalToPlayerWinPercent(evalAfter, mv.color)
    );
    const cpLoss = Math.min(500, Math.max(0, moverCp(best.score, mv.color) - moverCp(evalAfter, mv.color)));
    return { best, evalAfter, winBefore, winAfter, sharpness, ...graded, stdDrop, cpLoss };
  };

  let prev = (await run(moves[0].fenBefore)).lines;
  if (opts.isCancelled()) return null;

  for (let i = 0; i < moves.length; i++) {
    if (opts.isCancelled()) return null;
    const mv = moves[i];
    let next = terminal(mv.fenAfter, mv.color) ?? (await run(mv.fenAfter));
    if (opts.isCancelled()) return null;

    let g = grade(prev, next.lines, mv);
    if (g && opts.depth >= 10 && g.drop >= 6 && g.classification !== 'book') {
      const deepBefore = (await run(mv.fenBefore, verifyDepth)).lines;
      if (opts.isCancelled()) return null;
      const deepAfter = terminal(mv.fenAfter, mv.color) ?? (await run(mv.fenAfter, verifyDepth));
      if (opts.isCancelled()) return null;
      const again = grade(deepBefore, deepAfter.lines, mv);
      if (again) {
        g = again;
        prev = deepBefore;
        next = deepAfter;
      }
    }

    if (g) {
      const { best, evalAfter, winBefore, winAfter, sharpness, drop } = g;
      let classification = g.classification;
      const bestUci = best.uciMove;
      const bestSan = bestUci ? uciToSan(mv.fenBefore, bestUci) : mv.san;

      if (
        (classification === 'best' || classification === 'great' || classification === 'excellent') &&
        drop <= 2 &&
        winBefore < 90 &&
        winAfter >= 45 &&
        isSacrifice(mv.fenBefore, mv.uci, next.lines[0]?.pv ?? [], mv.color)
      ) {
        classification = 'brilliant';
      }

      // Opponent just slipped and this move let them off the hook.
      const oppDrop = moves[i - 1]?.winProbDrop ?? 0;
      const missed =
        oppDrop >= 10 && winBefore >= 55 && drop > 5 && (classification === 'inaccuracy' || classification === 'mistake');
      if (missed) classification = 'miss';

      const inBook = i < bookPlies;
      if (
        inBook &&
        (classification === 'best' || classification === 'excellent' || classification === 'good' || classification === 'great')
      ) {
        classification = 'book';
      }

      const explanation = explainMove({
        fenBefore: mv.fenBefore,
        color: mv.color,
        san: mv.san,
        uci: mv.uci,
        classification,
        drop,
        bestUci,
        bestSan,
        bestPv: best.pv,
        replyPv: next.lines[0]?.pv ?? [],
        evalBefore: best.score,
        evalAfter,
        phase: mv.phase ?? 'middlegame',
        clockSec: mv.clockSec,
        timeTroubleSec,
      });

      moves[i] = {
        ...mv,
        classification,
        winProbBefore: winBefore,
        winProbAfter: winAfter,
        winProbDrop: drop,
        accuracyDrop: g.stdDrop,
        cpLoss: g.cpLoss,
        bestMoveUci: bestUci,
        bestMoveSan: bestSan,
        bestPv: best.pv.slice(0, 6),
        replyPv: (next.lines[0]?.pv ?? []).slice(0, 6),
        tacticalMotif: explanation?.motif,
        sharpness,
        evalAfter,
        reason: missed
          ? `Your opponent had just slipped, and ${mv.san} let them off the hook. ${explanation?.reason ?? ''}`.trim()
          : explanation?.reason,
        tags: explanation?.tags,
      };
    }

    prev = next.lines;
    if ((i + 1) % 3 === 0 || i === moves.length - 1) {
      opts.onProgress(moves.slice(), i + 1);
    }
  }
  return moves;
}

/** Opening name and where the game left known theory. */
export async function describeOpening(
  moves: AnalyzedMove[]
): Promise<{ name: string | null; leftBookPly: number | null }> {
  const tree = await loadOpeningTree().catch(() => null);
  if (!tree) return { name: null, leftBookPly: null };
  const ucis = moves.map((m) => m.uci);
  let name: string | null = null;
  let k = 0;
  for (; k < ucis.length; k++) {
    const node = tree.walk(ucis.slice(0, k + 1));
    if (node === null) break;
    const entry = tree.nameAt(node);
    if (entry) name = entry.n;
  }
  return { name, leftBookPly: k < ucis.length ? k + 1 : null };
}

/** What we know about a game being reviewed, wherever it came from. */
export interface GameMeta {
  id: string;
  source: 'chesscom' | 'lichess' | 'pgn';
  url?: string;
  pgn: string;
  userColor: Color;
  white: string;
  black: string;
  whiteElo?: number;
  blackElo?: number;
  result: 'win' | 'loss' | 'draw';
  timeClass?: string;
  playedAt: number;
  opening?: string;
  siteAccuracy?: number;
}

function hashText(s: string): string {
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
