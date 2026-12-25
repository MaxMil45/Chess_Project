/** Picks today's session from the player's own analysed games, and measures whether real games get better. */
import type { AnalyzedMove, Color, ReviewedGame } from '../../types/chess';
import { FIX_GAP_MS, isFixed, realGames, type MomentProgress } from '../arcade/moments';
import { PIECE_VALUE } from '../arcade/engine';
import { outcomeOf, patternOf, tellWin, WORTH, type Outcome, type PatternId } from './outcome';

export interface OwnMoment {
  id: string;
  color: Color;
  opponent: string;
  playedAt: number;
  moveNo: number;
  fen: string;
  /** Up to four half-moves that led here, oldest first. */
  lead: { fenBefore: string; san: string; uci: string }[];
  /** What the player did in the game. */
  played: { san: string; uci: string; fenAfter: string };
}
/** A win that was on the board and not taken. */
export interface MissedWin extends OwnMoment {
  line: string[];
  outcome: Outcome;
  story: string;
  pattern: PatternId;
}
/** A move that let them win something. */
export interface Danger extends OwnMoment {
  best: string;
  /** Their best answer to the move in the game. */
  reply: string[];
}
/** A winning position that was not won. */
export type ThrownWin = OwnMoment;

export interface Found {
  wins: MissedWin[];
  dangers: Danger[];
  thrown: ThrownWin[];
}

/** Older games say little about how the player plays now, and reading them all would take a while. */
const GAMES = 60;
const WINNING = 80;

function moment(g: ReviewedGame, i: number, id: string): OwnMoment {
  const m = g.moves[i];
  return {
    id,
    color: g.userColor,
    opponent: g.userColor === 'w' ? g.black : g.white,
    playedAt: g.playedAt,
    moveNo: Math.ceil(m.ply / 2),
    fen: m.fenBefore,
    lead: g.moves.slice(Math.max(0, i - 4), i).map(({ fenBefore, san, uci }) => ({ fenBefore, san, uci })),
    played: { san: m.san, uci: m.uci, fenAfter: m.fenAfter },
  };
}

/** What the opponent wins after this move, less what the move itself took. */
export function givesAway(m: AnalyzedMove): boolean {
  if ((m.winProbDrop ?? 0) < 15 || !m.replyPv?.length) return false;
  const o = outcomeOf(m.fenAfter, m.replyPv);
  if (!o) return false;
  if (o.mate) return true;
  const taken = m.san.includes('x') ? PIECE_VALUE[pieceOn(m.fenBefore, m.uci.slice(2, 4)) ?? 'p'] : 0;
  return o.gain - taken >= WORTH;
}

function pieceOn(fen: string, square: string): string | null {
  const row = fen.split(' ')[0].split('/')[8 - Number(square[1])];
  let file = 0;
  for (const ch of row) {
    if (/\d/.test(ch)) file += Number(ch);
    else if (file++ === square.charCodeAt(0) - 97) return ch.toLowerCase();
  }
  return null;
}

export function findOwn(games: ReviewedGame[]): Found {
  const found: Found = { wins: [], dangers: [], thrown: [] };
  const seen = new Set<string>();
  for (const g of realGames(games).slice(0, GAMES)) {
    let last = -1;
    for (let i = 0; i < g.moves.length; i++) {
      const m = g.moves[i];
      if (m.color !== g.userColor) continue;
      if ((m.winProbBefore ?? 0) >= WINNING) last = i;
      const drop = m.winProbDrop ?? 0;
      const key = m.fenBefore.split(' ').slice(0, 4).join(' ');
      if (drop < 10 || m.classification === 'book' || seen.has(key)) continue;
      const id = `${g.id}#${m.ply}`;
      const won = m.bestPv?.length ? outcomeOf(m.fenBefore, m.bestPv) : null;
      // Two loose pawns are not worth a lesson.
      if (won && m.bestPv && (won.mate || won.won.length === 0 || won.won.some((p) => p !== 'p'))) {
        seen.add(key);
        found.wins.push({ ...moment(g, i, id), line: m.bestPv.slice(0, won.plies), outcome: won, story: tellWin(m.fenBefore, m.bestPv), pattern: patternOf(m.fenBefore, m.bestPv, won) });
      } else if (m.bestMoveUci && givesAway(m)) {
        seen.add(key);
        found.dangers.push({ ...moment(g, i, id), best: m.bestMoveUci, reply: m.replyPv! });
      }
    }
    if (last >= 0 && g.result !== 'win') found.thrown.push(moment(g, last, `${g.id}#finish`));
  }
  return found;
}

// ───────── choosing ─────────

export type Step =
  | { kind: 'find'; moment: MissedWin }
  | { kind: 'safe'; moment: Danger }
  | { kind: 'puzzle' }
  | { kind: 'danger'; moment: Danger }
  | { kind: 'finish'; moment: ThrownWin };

export interface SessionPlan {
  pattern: PatternId;
  /** How often this pattern was missed in the games that were read. */
  missed: number;
  steps: Step[];
}

export const PUZZLES = 3;
const PUZZLES_ALONE = 6;

/** Below zero: not today. Failed before comes first, then the second solve that settles it, then new ones. */
export function rank(m: Pick<OwnMoment, 'id'>, progress: MomentProgress, now: number, random: () => number): number {
  const row = progress[m.id];
  if (isFixed(row)) return -1;
  if (row && row.solves === 0) return 100;
  if (row) return now - (row.solvedAt ?? 0) >= FIX_GAP_MS ? 80 : -1;
  return random() * 40;
}

function ranked<T extends OwnMoment>(list: T[], bonus: (m: T) => number, progress: MomentProgress, now: number, random: () => number): T[] {
  return list
    .map((m) => ({ m, r: rank(m, progress, now, random) }))
    .filter((x) => x.r >= 0)
    .map((x) => ({ ...x, r: x.r + bonus(x.m) }))
    .sort((a, b) => b.r - a.r)
    .map((x) => x.m);
}

/** The best `n`, from different games where possible: the same trick two moves in a row is one question. */
function spread<T extends OwnMoment>(list: T[], n: number): T[] {
  const games = new Set<string>();
  const fresh = list.filter((m) => {
    const game = m.id.split('#')[0];
    return !games.has(game) && games.add(game);
  });
  return [...fresh, ...list.filter((m) => !fresh.includes(m))].slice(0, n);
}

export function planSession(
  found: Found,
  progress: MomentProgress,
  last: PatternId | null,
  now: number,
  random: () => number
): SessionPlan {
  const count = new Map<PatternId, number>();
  for (const w of found.wins) count.set(w.pattern, (count.get(w.pattern) ?? 0) + 1);
  const open = found.wins.filter((w) => rank(w, progress, now, () => 0) >= 0);
  // The pattern missed most, but not the same one two sessions running.
  const choices = [...new Set(open.map((w) => w.pattern))].sort((a, b) => count.get(b)! - count.get(a)!);
  const pattern = choices.find((p) => p !== last) ?? choices[0] ?? (last === 'sacrifice' ? 'fork' : 'sacrifice');

  // One-move wins are mostly found already; the ones that take two or three moves are the lesson.
  const best = ranked(open, (w) => (w.pattern === pattern ? 200 : 0) + (w.outcome.moves > 1 ? 30 : 0), progress, now, random);
  const wins = spread(best, 2);
  const dangers = spread(ranked(found.dangers, () => 0, progress, now, random), 3);
  const safe = dangers.length > 2 ? dangers.pop() : undefined;
  // Prefer a position that is not already one of today's questions.
  const used = new Set([...wins, ...dangers, ...(safe ? [safe] : [])].map((m) => m.fen));
  const thrown = ranked(found.thrown, (m) => (used.has(m.fen) ? 0 : 50), progress, now, random)[0];

  const own: Step[] = wins.map((moment) => ({ kind: 'find', moment }));
  // One of them has nothing to win, so "there must be a trick" is never a safe guess.
  if (safe) own.splice(Math.floor(random() * (own.length + 1)), 0, { kind: 'safe', moment: safe });
  const alone = own.length + dangers.length === 0;
  return {
    pattern,
    missed: count.get(pattern) ?? 0,
    steps: [
      ...own,
      ...Array.from({ length: alone ? PUZZLES_ALONE : PUZZLES }, (): Step => ({ kind: 'puzzle' })),
      ...dangers.map((moment): Step => ({ kind: 'danger', moment })),
      ...(thrown ? [{ kind: 'finish', moment: thrown } as Step] : []),
    ],
  };
}

// ───────── is it working? ─────────

export interface Numbers {
  games: number;
  /** Games with a clearly winning position, and how many of those were won. */
  winning: { won: number; of: number };
  /** Wins that take two moves or more, and how many were found. */
  deeper: { found: number; of: number };
  /** Moves per game that gave a piece (or checkmate) away. */
  given: number;
}

export function measure(games: ReviewedGame[]): Numbers {
  const n: Numbers = { games: games.length, winning: { won: 0, of: 0 }, deeper: { found: 0, of: 0 }, given: 0 };
  let given = 0;
  for (const g of games) {
    let winning = false;
    for (const m of g.moves) {
      if (m.color !== g.userColor) continue;
      const drop = m.winProbDrop ?? 0;
      if ((m.winProbBefore ?? 0) >= WINNING) winning = true;
      // Where several moves win just as well there was nothing to find.
      if (m.classification !== 'book' && ((m.sharpness ?? 0) >= 8 || drop >= 8) && m.bestPv?.length) {
        const o = outcomeOf(m.fenBefore, m.bestPv);
        if (o && o.moves > 1) {
          n.deeper.of++;
          if (m.uci === m.bestMoveUci || drop < 5) n.deeper.found++;
        }
      }
      if (givesAway(m)) given++;
    }
    if (winning) {
      n.winning.of++;
      if (g.result === 'win') n.winning.won++;
    }
  }
  n.given = games.length ? given / games.length : 0;
  return n;
}

const WINDOW = 20;
/** Fewer earlier games than this make a comparison meaningless. */
const MIN_BEFORE = 10;

export interface Trend {
  timeClass: string;
  now: Numbers;
  before: Numbers | null;
}

/** The latest games against the ones before, at the speed played most: blitz and rapid are not comparable. */
export function trend(games: ReviewedGame[]): Trend | null {
  const real = realGames(games);
  const speeds = new Map<string, number>();
  for (const g of real.slice(0, 2 * WINDOW)) if (g.timeClass) speeds.set(g.timeClass, (speeds.get(g.timeClass) ?? 0) + 1);
  const timeClass = [...speeds].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const same = timeClass ? real.filter((g) => g.timeClass === timeClass) : real;
  if (same.length === 0) return null;
  const before = same.slice(WINDOW, 2 * WINDOW);
  return { timeClass, now: measure(same.slice(0, WINDOW)), before: before.length >= MIN_BEFORE ? measure(before) : null };
}

// ───────── finished sessions ─────────

export interface SessionRow {
  mode: 'session';
  at: number;
  /** Steps done right without help. */
  score: number;
  of: number;
  pattern: PatternId;
}

const KEY = 'kf-sessions';

export function loadSessions(): SessionRow[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((r): r is SessionRow => typeof r?.at === 'number' && typeof r?.score === 'number') : [];
  } catch {
    return [];
  }
}

export function saveSession(row: SessionRow): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...loadSessions(), row].slice(-60)));
  } catch {
    /* storage blocked: the session still counted for the player */
  }
}
