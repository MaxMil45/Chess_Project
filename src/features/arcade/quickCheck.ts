import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
/** Quick Check: "is this safe?" and "did they slip?" from the player's own games, where often nothing is wrong. */
import { Chess, type Square } from 'chess.js';
import type { AnalyzedMove, Color, EngineLine, EvalScore, ReviewedGame } from '../../types/chess';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { outcomeOf, tellWin, type Outcome } from '../session/outcome';
import { givesAway, rank } from '../session/plan';
import { CLEAR_DROP, describeWin, isSafeDrop, judgeMove, lineGain, lineTargets, matesFor, other, PIECE_VALUE, turnOf, winFor, type Search } from './engine';
import { positionKey, realGames, type MomentProgress } from './moments';

/** What a player notices about the move first. */
export type Look = 'capture' | 'check' | 'attacked' | 'quiet';

export interface Check {
  id: string;
  /** 'safe': the player's own move. 'slip': the opponent's move. */
  kind: 'safe' | 'slip';
  /** The move gives something away. */
  trap: boolean;
  look: Look;
  /** How much it looks as if something could be taken: 0 not at all, 2 a lot. */
  tempting: number;
  game: string;
  color: Color;
  opponent: string;
  playedAt: number;
  moveNo: number;
  fen: string;
  fenAfter: string;
  uci: string;
  san: string;
  /** Up to four half-moves that led here, oldest first. */
  lead: { fenBefore: string; san: string; uci: string }[];
  /** The other side's best line and its score, from the saved analysis. */
  saved: { pv: string[]; score: EvalScore };
}

const FIRST_PLY = 9;

/** What the eye is drawn to after a move: pieces of that side that look as if they could be taken. */
function lookOf(m: AnalyzedMove): { look: Look; tempting: number } {
  const chess = new Chess(m.fenAfter);
  const to = m.uci.slice(2, 4);
  const enemy = other(m.color);
  const worth = (sq: Square) => PIECE_VALUE[chess.get(sq)!.type] || 10;
  let tempting = 0;
  let attacked = false;
  for (const cell of chess.board().flat()) {
    if (!cell || cell.color !== m.color || cell.type === 'k') continue;
    const moved = cell.square === to;
    if (cell.type === 'p' && !moved) continue;
    const by = chess.attackers(cell.square, enemy);
    if (by.length === 0) continue;
    if (moved) attacked = true;
    const guards = chess.attackers(cell.square, m.color).length;
    const cheapest = Math.min(...by.map(worth));
    const here = worth(cell.square);
    // Nobody is tempted to give a queen for a guarded knight.
    tempting = Math.max(tempting, guards === 0 || cheapest < here ? 2 : cheapest === here || by.length > guards ? 1 : 0);
  }
  const look = m.san.includes('x') ? 'capture' : m.san.includes('+') ? 'check' : attacked ? 'attacked' : 'quiet';
  return { look, tempting };
}

/** Two loose pawns are not worth a lesson. */
const worthIt = (o: Outcome | null): o is Outcome => Boolean(o && (o.mate || o.won.length === 0 || o.won.some((p) => p !== 'p')));

/**
 * Is nothing lost in this line, not even a pawn? Taking back on the same square is an even swap. Losing a piece
 * elsewhere counts, also when the move took something first: a player who sees that piece hang is not wrong.
 */
function losesNothing(c: Check, pv: string[]): boolean {
  const to = c.uci.slice(2, 4);
  const took = c.san.includes('x') ? PIECE_VALUE[new Chess(c.fen).get(to as Square)?.type ?? 'p'] : 0;
  return lineGain(c.fenAfter, pv, other(turnOf(c.fen))) <= (pv[0].slice(2, 4) === to ? took : 0);
}

/** Every question the games could give. The ones without a trap still have to pass `losesNothing`. */
export function findChecks(games: ReviewedGame[]): Check[] {
  const found: Check[] = [];
  const seen = new Set<string>();
  for (const g of realGames(games)) {
    for (let i = 0; i < g.moves.length; i++) {
      const m = g.moves[i];
      const before = m.winProbBefore;
      if (m.ply < FIRST_PLY || m.classification === 'book' || before === undefined || before < 10 || before > 90 || !m.replyPv?.length || !m.evalAfter) continue;
      const kind = m.color === g.userColor ? 'safe' : 'slip';
      // After their capture there is nearly always something to take back, which would make "nothing there" a trick question.
      if (/[#=]/.test(m.san) || (kind === 'slip' && m.san.includes('x'))) continue;
      const trap = givesAway(m) && worthIt(outcomeOf(m.fenAfter, m.replyPv));
      if (!trap && (m.winProbDrop ?? 100) >= 3) continue;
      const seem = lookOf(m);
      if (!trap && seem.tempting === 0) continue;
      const key = `${positionKey(m.fenBefore)}|${m.uci}|${kind}`;
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({
        id: `${g.id}#${m.ply}`,
        kind,
        trap,
        ...seem,
        game: g.id,
        color: g.userColor,
        opponent: g.userColor === 'w' ? g.black : g.white,
        playedAt: g.playedAt,
        moveNo: reviewMoveNumber(m),
        fen: m.fenBefore,
        fenAfter: m.fenAfter,
        uci: m.uci,
        san: m.san,
        lead: g.moves.slice(Math.max(0, i - 4), i).map(({ fenBefore, san, uci }) => ({ fenBefore, san, uci })),
        saved: { pv: m.replyPv, score: m.evalAfter },
      });
    }
  }
  return found;
}

// ───────── choosing a run ─────────

export const RUN_LENGTH = 10;

export interface PickedRun {
  questions: Check[];
  /** A stand-in of the same sort for a question that a deeper look rejects. */
  spare: (like: Check, avoid: (string | undefined)[]) => Check | null;
}

/** Never two from one game in a row. What cannot be placed is left out. */
export function apart<T extends { game: string }>(list: T[], prev?: string): T[] {
  const left = [...list];
  const out: T[] = [];
  while (left.length > 0) {
    const count = (game: string) => left.filter((c) => c.game === game).length;
    const open = left.filter((c) => c.game !== prev);
    // A game with more than half of what is left has to go now, or its questions end up side by side.
    const next = open.find((c) => count(c.game) * 2 > left.length) ?? open[0];
    if (!next) break;
    left.splice(left.indexOf(next), 1);
    out.push(next);
    prev = next.game;
  }
  return out;
}

export function pickRun(checks: Check[], progress: MomentProgress, now: number, random: () => number): PickedRun {
  const ranked = checks
    .map((c) => ({ c, r: rank(c, progress, now, random) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => b.r + (b.c.trap ? 0 : 10 * b.c.tempting) - a.r - (a.c.trap ? 0 : 10 * a.c.tempting))
    .map((x) => x.c);
  const chosen = new Set<Check>();
  const uses = new Map<string, number>();
  const bad = new Set<Check>();
  // Slow, so only questions about to be used are tested.
  const usable = (c: Check) => {
    if (c.trap || losesNothing(c, c.saved.pv)) return true;
    bad.add(c);
    return false;
  };
  const cheapest = (open: Check[], cost: (c: Check) => number): Check | null => {
    const byCost = open.map((c) => ({ c, cost: cost(c) })).sort((a, b) => a.cost - b.cost);
    const c = byCost.find((x) => usable(x.c))?.c;
    if (c) chosen.add(c);
    return c ?? null;
  };
  /** `looks`: moves that look like these, so that the kind of move never gives the answer away. */
  const take = (kind: Check['kind'], trap: boolean, n: number, looks: Look[] = []): Check[] => {
    const out: Check[] = [];
    for (let k = 0; k < n; k++) {
      // One old question of each sort is enough. More, and "I got this wrong before" becomes the clue.
      const old = out.some((c) => progress[c.id]);
      const open = ranked.filter((c) => c.kind === kind && c.trap === trap && !chosen.has(c) && !bad.has(c) && !(old && progress[c.id]));
      const c = cheapest(open, (c) => (uses.get(c.game) ?? 0) + (looks.length > 0 && c.look !== looks[k % looks.length] ? 3 : 0));
      if (!c) break;
      uses.set(c.game, (uses.get(c.game) ?? 0) + 1);
      out.push(c);
    }
    return out;
  };

  const spare: PickedRun['spare'] = (like, avoid) =>
    cheapest(
      ranked.filter((c) => c.kind === like.kind && c.trap === like.trap && !chosen.has(c) && !bad.has(c) && !avoid.includes(c.game)),
      (c) => (c.look === like.look ? 0 : 1)
    );

  const have = (kind: Check['kind']) => ranked.filter((c) => c.trap && c.kind === kind).length;
  const wanted = 4 + Math.floor(random() * 3);
  const slips = Math.min(wanted - Math.min(Math.floor(wanted / 2 + random()), have('safe')), have('slip'));
  const own = Math.min(wanted - slips, have('safe'));
  const traps = own + slips;
  // Too few traps make a shorter run, so that "nothing wrong" is never the safe guess.
  const quiet = traps >= 4 ? RUN_LENGTH - traps : traps === 0 ? 0 : traps + Math.floor(random() * 2);
  const quietOwn = traps ? Math.round((quiet * own) / traps) : 0;
  const run: Check[] = [];
  for (const [kind, bad, good] of [['safe', own, quietOwn], ['slip', slips, quiet - quietOwn]] as const) {
    const t = take(kind, true, bad);
    run.push(...t, ...take(kind, false, good, t.map((c) => c.look)));
  }
  for (let i = run.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [run[i], run[j]] = [run[j], run[i]];
  }
  return { questions: apart(run), spare };
}

// ───────── a second, deeper look ─────────

/**
 * Deeper than the saved analysis, which is depth 12 and about 16 for moves that looked bad. "Nothing there"
 * has to hold for the second and third best answers too. Both sorts take about as long, so waiting is no clue.
 */
const LOOK_TRAP = { depth: 18, lines: 1 };
const LOOK_QUIET = { depth: 16, lines: 3 };
/** A few positions take the engine far longer than the rest. Another question is quicker than waiting. */
const LONGEST_MS = 15_000;

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve, reject) => {
    const timer = setTimeout(() => resolve(null), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

export interface Ready {
  check: Check;
  /** Best play in the position before the move. */
  best: EngineLine;
  /** Best play for the side that may win something. */
  reply: EngineLine;
  /** Moves to show on the board after the question's move. */
  line: string[];
  /** The answer in words. */
  story: string;
  /** Squares of the pieces at risk, for an unsafe move. */
  targets: string[];
}

/** The capture that catches the eye: the piece that just moved, or else the biggest one. */
function bait(c: Check): string | null {
  const best = new Chess(c.fenAfter)
    .moves({ verbose: true })
    .filter((m) => m.captured)
    .map((m) => ({ m, r: (m.to === c.uci.slice(2, 4) ? 100 : 0) + 10 * PIECE_VALUE[m.captured!] - (PIECE_VALUE[m.piece] || 10) }))
    .sort((a, b) => b.r - a.r)[0]?.m;
  return best ? best.from + best.to + (best.promotion ?? '') : null;
}

/** Null when the deeper look disagrees with the saved analysis, or takes too long: a wrong "safe" would teach the wrong thing. */
export async function confirm(c: Check, search: Search, isCancelled: () => boolean): Promise<Ready | null> {
  const mover = turnOf(c.fen);
  const began = Date.now();
  const stop = () => isCancelled() || Date.now() - began > LONGEST_MS;
  const { depth, lines } = c.trap ? LOOK_TRAP : LOOK_QUIET;
  const [before, after] = await Promise.all([search(c.fen, depth, 1, stop), search(c.fenAfter, depth, lines, stop)]);
  if (!before || !after) return null;
  if (!before[0] || !after[0]) throw new Error('No analysis');
  const [reply] = after;
  const bestWin = winFor(before[0], mover);
  const j = judgeMove(c.fen, c.uci, bestWin, reply);
  const who = c.kind === 'safe' ? 'they' : 'you';

  if (c.trap) {
    const pv = reply.pv.slice(0, 8);
    const o = j.clear ? outcomeOf(c.fenAfter, pv) : null;
    if (!worthIt(o)) return null;
    const targets = lineTargets(c.fenAfter, { ...reply, pv: pv.slice(0, o.plies) }, other(mover));
    if (c.kind === 'safe' && targets.length === 0) return null;
    return { check: c, best: before[0], reply, line: pv.slice(0, o.plies), story: tellWin(c.fenAfter, pv, who), targets };
  }

  // Every good answer has to win nothing, not only the best one.
  const good = after.filter((l) => winFor(l, mover) - winFor(reply, mover) < 5);
  if (j.drop >= 5 || matesFor(reply, other(mover)) || good.some((l) => !losesNothing(c, l.pv))) return null;
  const nothing = c.kind === 'safe' ? 'you lose nothing' : 'you win nothing';
  const first = bait(c);
  if (first) {
    const chess = new Chess(c.fenAfter);
    const { san, to } = tryMoveUci(chess, first)!;
    const next = (await search(chess.fen(), 12, 1, stop))?.[0];
    if (stop()) return null;
    // The tempting capture does win something, though it goes wrong later. Too muddy for a quick look.
    if (next?.pv[0] && !losesNothing(c, [first, ...next.pv])) return null;
    if (next?.pv[0]) {
      const back = uciToSan(chess.fen(), next.pv[0]);
      const swap = c.san.includes('x') && to === c.uci.slice(2, 4) && next.pv[0].slice(2, 4) !== to;
      const story = swap
        ? `If ${san}, both sides have taken something, and ${nothing}.`
        : c.kind === 'safe'
          ? `If ${san}, you have ${back}, and ${nothing}.`
          : `If you play ${san}, they have ${back}, and ${nothing}.`;
      return { check: c, best: before[0], reply, line: [first, next.pv[0]], story, targets: [] };
    }
  }
  const san = uciToSan(c.fenAfter, reply.uciMove);
  const story = c.kind === 'safe' ? `Their best reply is ${san}, and ${nothing}.` : `${san} is your best move, and it wins nothing yet.`;
  return { check: c, best: before[0], reply, line: [reply.uciMove], story, targets: [] };
}

// ───────── now find a safe one ─────────

/** What the other side does after the best move, from the same search. */
const afterBest = (best: EngineLine): EngineLine => ({ ...best, pv: best.pv.slice(1), uciMove: best.pv[1] ?? '' });

/** Is there something to find? The best move must lose nothing, and there must be more than one other move. */
export function hasSafeMove({ check: c, best }: Ready): boolean {
  if (c.kind !== 'safe' || !c.trap) return false;
  const others = new Set(new Chess(c.fen).moves({ verbose: true }).map((m) => m.from + m.to));
  others.delete(c.uci.slice(0, 4));
  if (others.size < 2) return false;
  const mover = turnOf(c.fen);
  const reply = afterBest(best);
  return judgeMove(c.fen, best.uciMove, winFor(best, mover), reply).loss <= 0 && !matesFor(reply, other(mover));
}

export interface SafeVerdict {
  /**
   * 'unsafe': the same test that made the question's move unsafe (`judgeMove`).
   * 'but': not unsafe, though it costs a little material, or at least SAFE_DROP of win chance in another way.
   */
  kind: 'safe' | 'but' | 'unsafe';
  text: string;
  /** Their best answer. Empty when the game is over. */
  reply: string;
}

/** Judges any move in the question's position. Null when the engine did not finish: then there is no verdict. */
export async function judgeSafe(ready: Ready, uci: string, search: Search, isCancelled: () => boolean): Promise<SafeVerdict | null> {
  const { check: c, best } = ready;
  const chess = new Chess(c.fen);
  const { san } = tryMoveUci(chess, uci)!;
  if (chess.isCheckmate()) return { kind: 'safe', text: `${san} is checkmate. Nothing is safer than that!`, reply: '' };
  const fenAfter = chess.fen();
  const began = Date.now();
  const stop = () => isCancelled() || Date.now() - began > LONGEST_MS;
  // As deep as the question itself was searched, so that both answers can be compared.
  const reply =
    uci === c.uci
      ? ready.reply
      : uci === best.uciMove && best.pv.length > 1
        ? afterBest(best)
        : (await withTimeout(search(fenAfter, LOOK_TRAP.depth, 1, stop), LONGEST_MS))?.[0];
  if (!reply) return null;
  const mover = turnOf(c.fen);
  const { clear, drop, loss } = judgeMove(c.fen, uci, winFor(best, mover), reply);
  const told = tellWin(fenAfter, reply.pv, 'they');
  const verdict = (kind: SafeVerdict['kind'], text: string): SafeVerdict => ({ kind, text, reply: reply.uciMove });
  if (clear) return verdict('unsafe', `${san} is not safe. ${told ? `They play ${told}` : describeWin(fenAfter, reply, other(mover))}`);
  const stronger = uciToSan(c.fen, best.uciMove);
  if (!reply.uciMove) return verdict(isSafeDrop(drop) ? 'safe' : 'but', `${san} is safe, and the game is a draw.${isSafeDrop(drop) ? '' : ` You could get more with ${stronger}.`}`);
  if (drop >= CLEAR_DROP || (!isSafeDrop(drop) && loss <= 0)) {
    return verdict('but', `${san} is safe: ${loss > 0 ? 'at most a pawn goes' : 'no piece is lost'}. But it makes your game a lot harder in another way. ${stronger} is stronger.`);
  }
  if (loss > 0) {
    return verdict('but', `${san} is no big mistake, but it costs a little. ${told ? `They play ${told}` : `After ${uciToSan(fenAfter, reply.uciMove)} you are about a pawn down on the deal.`} ${stronger} loses nothing.`);
  }
  return verdict('safe', `Yes, ${san} is safe. Their best reply is ${uciToSan(fenAfter, reply.uciMove)}, and you lose nothing.`);
}
