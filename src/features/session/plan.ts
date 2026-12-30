import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
/** Picks today's session from the player's own analysed games, and measures whether real games get better. */
import type { AnalyzedMove, Color, NemesisCard, ReviewedGame } from '../../types/chess';
import { dueAt, FIX_GAP_MS, isFixed, isLearned, positionKey, realGames, type MomentProgress } from '../arcade/moments';
import { PIECE_VALUE } from '../arcade/engine';
import { outcomeOf, patternOf, tellWin, WORTH, type Outcome, type PatternId } from './outcome';
import { recallTask } from './recall';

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
  /** From a game older than the ones read for new moments: only here because it was practised before. */
  old?: boolean;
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
  /** The newest game that was read. */
  latestGame?: string;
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
    moveNo: reviewMoveNumber(m),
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

/** Two loose pawns are not worth a lesson. */
export const worthIt = (o: Outcome | null): o is Outcome => Boolean(o && (o.mate || o.won.length === 0 || o.won.some((p) => p !== 'p')));

// null excludes the move entirely. A false result can still be a safe Quick Check question.
export function checkTrap(m: AnalyzedMove, opponent: boolean): boolean | null {
  const before = m.winProbBefore;
  if (m.ply < 9 || m.classification === 'book' || before === undefined || before < 10 || before > 90 || !m.replyPv?.length || !m.evalAfter) return null;
  // An obvious recapture would make "nothing there" a trick question.
  if (/[#=]/.test(m.san) || (opponent && m.san.includes('x'))) return null;
  return givesAway(m) && worthIt(outcomeOf(m.fenAfter, m.replyPv));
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

const gameOf = (id: string) => id.split('#')[0];

/** New moments come from the latest games. Moments that were practised before are found however old they are. */
export function findOwn(games: ReviewedGame[], progress: MomentProgress = {}): Found {
  const real = realGames(games);
  const found: Found = { wins: [], dangers: [], thrown: [], latestGame: real[0]?.id };
  const seen = new Map<string, OwnMoment>();
  const practised = new Set(Object.keys(progress).filter((id) => !isLearned(progress[id])).map(gameOf));
  for (const [n, g] of real.entries()) {
    const old = n >= GAMES;
    if (old && !practised.has(g.id)) continue;
    const add = <T extends OwnMoment>(list: T[], m: T) => {
      if (old) m.old = true;
      list.push(m);
      return m;
    };
    let last = -1;
    for (let i = 0; i < g.moves.length; i++) {
      const m = g.moves[i];
      if (m.color !== g.userColor) continue;
      if ((m.winProbBefore ?? 0) >= WINNING) last = i;
      const drop = m.winProbDrop ?? 0;
      const key = positionKey(m.fenBefore);
      if (drop < 10 || m.classification === 'book') continue;
      const id = `${g.id}#${m.ply}`;
      const row = progress[id];
      const newer = seen.get(key);
      if (newer) {
        // The same mistake in an earlier game: keep its history, unless it was made again since the last practice.
        if (row && !progress[newer.id] && (row.solves === 0 || row.lastPracticedAt >= newer.playedAt)) newer.id = id;
        continue;
      }
      if (old && !row) continue;
      const won = m.bestPv?.length ? outcomeOf(m.fenBefore, m.bestPv) : null;
      // Two loose pawns are not worth a lesson.
      if (won && m.bestPv && (won.mate || won.won.length === 0 || won.won.some((p) => p !== 'p'))) {
        seen.set(key, add(found.wins, { ...moment(g, i, id), line: m.bestPv.slice(0, won.plies), outcome: won, story: tellWin(m.fenBefore, m.bestPv), pattern: patternOf(m.fenBefore, m.bestPv, won) }));
      } else if (m.bestMoveUci && givesAway(m)) {
        seen.set(key, add(found.dangers, { ...moment(g, i, id), best: m.bestMoveUci, reply: m.replyPv! }));
      }
    }
    const id = `${g.id}#finish`;
    if (last >= 0 && (g.result === 'loss' || g.result === 'draw') && (!old || progress[id])) add(found.thrown, moment(g, last, id));
  }
  return found;
}

// ───────── choosing ─────────

type OwnStep =
  | { kind: 'find'; moment: MissedWin }
  | { kind: 'safe'; moment: Danger }
  | { kind: 'danger'; moment: Danger }
  | { kind: 'finish'; moment: ThrownWin };

/** A step that is `back` was practised or saved before. `restedMs`: how long ago that was. */
export type Step = { back?: boolean; restedMs?: number } & (OwnStep | { kind: 'puzzle' } | { kind: 'recall'; card: NemesisCard });

export interface SessionPlan {
  pattern: PatternId;
  /** How often this pattern was missed in the games that were read. */
  missed: number;
  steps: Step[];
  /** The place kept for the most recent game with something new in it. */
  latest?: { id: string; newest: boolean };
}

export const PUZZLES = 3;
const PUZZLES_ALONE = 6;
/** Places for mistakes that are due, however many there are. */
export const RETURNS = 3;
/** Of those, at most this many from My Mistakes. */
const FROM_DECK = 2;
/** Everything but the puzzles. Mistakes that come back take the place of new ones. */
const PLACES = 6;

/** Below zero: not today. Failed before comes first, then the second solve that settles it, then new ones. */
export function rank(m: Pick<OwnMoment, 'id'>, progress: MomentProgress, now: number, random: () => number): number {
  const row = progress[m.id];
  if (isFixed(row)) return -1;
  if (row && row.solves === 0) return 100;
  if (row) return now - (row.solvedAt ?? 0) >= FIX_GAP_MS ? 80 : -1;
  return random() * 40;
}

/** The position a step asks about. */
export const stepFen = (s: Step): string | null => (s.kind === 'puzzle' ? null : s.kind === 'recall' ? s.card.fen : s.moment.fen);

function ownSteps(found: Found): OwnStep[] {
  return [
    ...found.wins.map((moment): OwnStep => ({ kind: 'find', moment })),
    ...found.dangers.map((moment): OwnStep => ({ kind: 'danger', moment })),
    ...found.thrown.map((moment): OwnStep => ({ kind: 'finish', moment })),
  ];
}

const practisedCard = (c: NemesisCard) => c.reps > 0 || c.lapses > 0 || c.lastTrainedAt !== undefined;

/** The mistakes that are due: what went wrong last time, then what has rested longest, then saved ones never tried yet. */
export function pickReturns(found: Found, cards: NemesisCard[], progress: MomentProgress, now: number): Step[] {
  const deck = new Map(cards.filter((c) => c.dueAt <= now).map((c) => [positionKey(c.fen), c]));
  const waiting: { step: Step; key: string; tier: number; due: number; deck: boolean }[] = [];
  const known = new Set<string>();
  const lastTry = (c: NemesisCard) => c.lastTrainedAt ?? c.createdAt;
  for (const step of ownSteps(found)) {
    const key = positionKey(step.moment.fen);
    const row = progress[step.moment.id];
    const card = step.kind === 'finish' ? undefined : deck.get(key);
    if (row) {
      // The session keeps its own date for this position, so the same mistake is not asked on two schedules.
      known.add(key);
      if (dueAt(row) <= now) {
        waiting.push({ step: { ...step, back: true, restedMs: now - row.lastPracticedAt }, key, tier: row.solves === 0 ? 0 : 1, due: dueAt(row), deck: false });
      }
    } else if (card && !known.has(key)) {
      known.add(key);
      // Never practised anywhere: it is simply a new moment.
      if (practisedCard(card)) {
        waiting.push({ step: { ...step, back: true, restedMs: now - lastTry(card) }, key, tier: card.reps === 0 ? 0 : 1, due: card.dueAt, deck: true });
      }
    }
  }
  for (const [key, card] of deck) {
    if (known.has(key)) continue;
    // A saved puzzle was missed once already.
    const tier = card.reps > 0 ? 1 : practisedCard(card) || card.sourceModule === 'tactics' ? 0 : 2;
    waiting.push({ step: { kind: 'recall', card, back: true, restedMs: now - lastTry(card) }, key, tier, due: card.dueAt, deck: true });
  }
  waiting.sort((a, b) => a.tier - b.tier || a.due - b.due);
  const out: Step[] = [];
  const used = new Set<string>();
  let fromDeck = 0;
  for (const w of waiting) {
    if (out.length === RETURNS) break;
    if (used.has(w.key) || (w.deck && fromDeck === FROM_DECK)) continue;
    // Not every saved mistake makes a fair question here. The others stay in My Mistakes.
    if (w.step.kind === 'recall' && !recallTask(w.step.card)) continue;
    used.add(w.key);
    if (w.deck) fromDeck++;
    out.push(w.step);
  }
  // A game to play out takes the longest, so it waits for the short ones.
  return [...out.filter((s) => s.kind !== 'finish'), ...out.filter((s) => s.kind === 'finish')];
}

/** The best first, but from different games where possible: the same trick two moves in a row is one question. */
function spread<T extends OwnMoment>(list: T[]): T[] {
  const games = new Set<string>();
  const fresh = list.filter((m) => !games.has(gameOf(m.id)) && games.add(gameOf(m.id)));
  return [...fresh, ...list.filter((m) => !fresh.includes(m))];
}

export function planSession(
  found: Found,
  progress: MomentProgress,
  last: PatternId | null,
  now: number,
  random: () => number,
  cards: NemesisCard[] = []
): SessionPlan {
  const back = pickReturns(found, cards, progress, now);
  const used = new Set(back.map((s) => positionKey(stepFen(s)!)));
  // Practised in My Mistakes and resting there: it is not new, and not due either.
  const resting = new Set(cards.filter((c) => c.dueAt > now && practisedCard(c)).map((c) => positionKey(c.fen)));
  // A position already tracked in progress under another step kind (e.g. a missed win that is also a thrown win) is not new.
  const tracked = new Set(
    [...found.wins, ...found.dangers, ...found.thrown].filter((m) => progress[m.id]).map((m) => positionKey(m.fen))
  );
  const isNew = (m: OwnMoment) => !progress[m.id] && !tracked.has(positionKey(m.fen)) && !resting.has(positionKey(m.fen));

  const count = new Map<PatternId, number>();
  for (const w of found.wins) if (!w.old) count.set(w.pattern, (count.get(w.pattern) ?? 0) + 1);
  const often = (p: PatternId) => count.get(p) ?? 0;
  // The pattern missed most, but not the same one two sessions running.
  const fresh = found.wins.filter(isNew);
  const returning = back.flatMap((s) => (s.kind === 'find' ? [s.moment] : []));
  const choices = [...new Set((fresh.length ? fresh : returning).map((w) => w.pattern))].sort((a, b) => often(b) - often(a));
  const pattern = choices.find((p) => p !== last) ?? choices[0] ?? (last === 'sacrifice' ? 'fork' : 'sacrifice');

  const shuffled = <T extends OwnMoment>(list: T[], bonus: (m: T) => number = () => 0): T[] =>
    spread(
      list
        .filter(isNew)
        .map((m) => ({ m, r: random() * 40 + bonus(m) }))
        .sort((a, b) => b.r - a.r)
        .map((x) => x.m)
    );
  // One-move wins are mostly found already; the ones that take two or three moves are the lesson.
  const wins = shuffled(found.wins, (w) => (w.pattern === pattern ? 200 : 0) + (w.outcome.moves > 1 ? 30 : 0));
  const dangers = shuffled(found.dangers);
  const thrown = shuffled(found.thrown);

  const picked = { find: [] as MissedWin[], danger: [] as Danger[], safe: [] as Danger[], finish: [] as ThrownWin[] };
  const taken = () => back.length + picked.find.length + picked.danger.length + picked.safe.length + picked.finish.length;
  const take = <T extends OwnMoment>(from: T[], to: T[], n: number) => {
    for (const m of from) {
      if (n <= 0 || taken() >= PLACES) return;
      const key = positionKey(m.fen);
      if (used.has(key)) continue;
      used.add(key);
      to.push(m);
      n--;
    }
  };

  // One place for the game the player still remembers.
  const free = [...wins, ...dangers, ...thrown].filter((m) => !used.has(positionKey(m.fen)));
  const recent = free.reduce<OwnMoment | null>((a, m) => (a && a.playedAt >= m.playedAt ? a : m), null);
  const latest = recent && { id: gameOf(recent.id), newest: gameOf(recent.id) === found.latestGame };
  const inLatest = (m: OwnMoment) => gameOf(m.id) === latest?.id && !used.has(positionKey(m.fen));
  if (wins.some(inLatest)) take(wins.filter(inLatest), picked.find, 1);
  else if (dangers.some(inLatest)) take(dangers.filter(inLatest), picked.danger, 1);
  else take(thrown.filter(inLatest), picked.finish, 1);

  const backs = (kind: Step['kind']) => back.filter((s) => s.kind === kind).length;
  take(wins, picked.find, 2 - backs('find') - backs('recall') - picked.find.length);
  take(dangers, picked.danger, 2 - backs('danger') - picked.danger.length);
  // One of them has nothing to win, so "there must be a trick" is never a safe guess.
  if (picked.find.length > 0) take(dangers, picked.safe, 1);
  take(thrown, picked.finish, 1 - backs('finish') - picked.finish.length);

  const own: Step[] = picked.find.map((moment) => ({ kind: 'find', moment }));
  for (const moment of picked.safe) own.splice(Math.floor(random() * (own.length + 1)), 0, { kind: 'safe', moment });
  const alone = back.length + own.length + picked.danger.length === 0;
  return {
    pattern,
    missed: often(pattern),
    steps: [
      ...back,
      ...own,
      ...Array.from({ length: alone ? PUZZLES_ALONE : PUZZLES }, (): Step => ({ kind: 'puzzle' })),
      ...picked.danger.map((moment): Step => ({ kind: 'danger', moment })),
      ...picked.finish.map((moment): Step => ({ kind: 'finish', moment })),
    ],
    ...(latest ? { latest } : {}),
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
  gifts: { taken: number; of: number };
}

export function measure(games: ReviewedGame[]): Numbers {
  const n: Numbers = { games: games.length, winning: { won: 0, of: 0 }, deeper: { found: 0, of: 0 }, given: 0, gifts: { taken: 0, of: 0 } };
  let given = 0;
  for (const g of games) {
    let winning = false;
    for (const [index, m] of g.moves.entries()) {
      if (m.color !== g.userColor) {
        const reply = g.moves[index + 1];
        if (!reply || reply.color !== g.userColor || reply.ply !== m.ply + 1 || !checkTrap(m, true)) continue;
        const best = reply.uci === m.replyPv?.[0] || reply.uci === reply.bestMoveUci;
        // Without a measured drop, only an exact best reply can be scored.
        if (!best && reply.winProbDrop === undefined) continue;
        n.gifts.of++;
        if (best || (reply.winProbDrop ?? Infinity) < 5) n.gifts.taken++;
        continue;
      }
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
    if (winning && g.result !== 'unknown') {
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
  /** Mistakes that came back. Left out in sessions from before this was counted. */
  returns?: Tally;
  /** The ones of those not seen for two weeks or more: what has really stayed. */
  rested?: Tally;
}
export interface Tally {
  right: number;
  of: number;
}

export const LONG_REST_MS = 14 * 86_400_000;

/** Results of the steps that came back, for the saved session. Skipped steps do not count. */
export function tallyReturns(steps: Step[], results: (boolean | undefined)[]): Pick<SessionRow, 'returns' | 'rested'> {
  const done = steps.flatMap((s, i) => (s.back && results[i] !== undefined ? [{ right: results[i] === true, rested: (s.restedMs ?? 0) >= LONG_REST_MS }] : []));
  const tally = (list: { right: boolean }[]) => (list.length ? { right: list.filter((r) => r.right).length, of: list.length } : undefined);
  const returns = tally(done);
  const rested = tally(done.filter((r) => r.rested));
  return { ...(returns ? { returns } : {}), ...(rested ? { rested } : {}) };
}

/** All saved sessions together. */
export function stayed(rows: SessionRow[]): Tally {
  return rows.reduce((t, r) => ({ right: t.right + (r.rested?.right ?? 0), of: t.of + (r.rested?.of ?? 0) }), { right: 0, of: 0 });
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
