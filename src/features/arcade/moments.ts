import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
/** Finds the moments in the player's own games that are worth another try. */
import type { AnalyzedMove, Color, MistakeTag, ReviewedGame } from '../../types/chess';

export interface GameMoment {
  id: string;
  /** 'good': a sharp position the player handled well, so "something is wrong here" is never a safe guess. */
  kind: 'mistake' | 'good';
  color: Color;
  opponent: string;
  playedAt: number;
  moveNo: number;
  fen: string;
  /** Up to four half-moves that led here, oldest first. */
  lead: { fenBefore: string; san: string; uci: string }[];
  played: { san: string; uci: string; reason?: string };
  tag?: MistakeTag;
  drop: number;
  /** Seconds left after the move in the real game. */
  clockSec?: number;
  lowTime: boolean;
  /** How many of the player's games went wrong in this same position. */
  times: number;
}

/** Position without move counters. */
export const positionKey = (fen: string): string => fen.split(' ').slice(0, 4).join(' ');

/** Real games against people, newest first. */
export function realGames(games: ReviewedGame[]): ReviewedGame[] {
  return games
    .filter((g) => g.moves.length >= 10 && !/^stockfish\b/i.test(g.userColor === 'w' ? g.black : g.white))
    .sort((a, b) => b.playedAt - a.playedAt);
}

export const LOW_TIME_SEC = 20;
const TEACHABLE: MistakeTag[] = ['hung-piece', 'allowed-mate', 'missed-mate', 'missed-win', 'missed-forcing'];
const DAY = 86_400_000;
/** A mistake is fixed after two solves this far apart. */
export const FIX_GAP_MS = 3 * DAY;
export const RUN_LENGTH = 5;

function momentOf(g: ReviewedGame, i: number): GameMoment | null {
  const m: AnalyzedMove = g.moves[i];
  if (m.color !== g.userColor || m.classification === 'book') return null;
  const before = m.winProbBefore;
  if (before === undefined || before < 25 || before > 90) return null;
  const drop = m.winProbDrop ?? 0;
  const tag = m.tags?.find((t) => TEACHABLE.includes(t));
  const mistake = drop >= 15 && tag !== undefined;
  const good = (m.classification === 'great' || m.classification === 'best') && (m.sharpness ?? 0) >= 15 && m.ply > 10;
  if (!mistake && !good) return null;
  return {
    id: `${g.id}#${m.ply}`,
    kind: mistake ? 'mistake' : 'good',
    color: g.userColor,
    opponent: g.userColor === 'w' ? g.black : g.white,
    playedAt: g.playedAt,
    moveNo: reviewMoveNumber(m),
    fen: m.fenBefore,
    lead: g.moves.slice(Math.max(0, i - 4), i).map(({ fenBefore, san, uci }) => ({ fenBefore, san, uci })),
    played: { san: m.san, uci: m.uci, reason: m.reason },
    tag,
    drop,
    clockSec: m.clockSec,
    lowTime: Boolean(m.tags?.includes('time-trouble')) || (m.clockSec !== undefined && m.clockSec <= LOW_TIME_SEC),
    times: 1,
  };
}

/** Newest first. The same mistake in the same position is one moment that remembers how often it happened. */
export function findMoments(games: ReviewedGame[]): GameMoment[] {
  const byPosition = new Map<string, GameMoment>();
  for (const g of realGames(games)) {
    for (let i = 0; i < g.moves.length; i++) {
      const m = momentOf(g, i);
      if (!m) continue;
      const key = `${m.kind}|${positionKey(m.fen)}`;
      const known = byPosition.get(key);
      if (known) known.times++;
      else byPosition.set(key, m);
    }
  }
  return [...byPosition.values()];
}

// ───────── progress ─────────

export interface MomentRow {
  solves: number;
  /** When it was last solved, for the gap before the second solve. */
  solvedAt?: number;
  /** Named like the other saved progress, so backups merge it the same way. */
  lastPracticedAt: number;
  /** First meeting: was it solved alone? Left out for clocked attempts and good positions. */
  first?: { ok: boolean; at: number };
}
export type MomentProgress = Record<string, MomentRow>;

const KEY = 'kf-second-chance';

export function loadProgress(key = KEY): MomentProgress {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown;
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as MomentProgress) : {};
  } catch {
    return {};
  }
}

export function saveProgress(p: MomentProgress, key = KEY): void {
  try {
    localStorage.setItem(key, JSON.stringify(p));
  } catch {
    /* storage blocked: the run still works */
  }
}

/** The rest before the next check, by number of solves. After the last one the moment is learned. */
const RESTS_MS = [0, FIX_GAP_MS, 14 * DAY, 45 * DAY];

export const isLearned = (r?: MomentRow): boolean => (r?.solves ?? 0) >= RESTS_MS.length;

/** When a practised moment should come back. A miss is due at once; a learned one never is. */
export const dueAt = (r: MomentRow): number =>
  isLearned(r) ? Infinity : r.solves === 0 ? r.lastPracticedAt : (r.solvedAt ?? 0) + RESTS_MS[r.solves];

/** Solved twice: the Arcade games leave it alone. Today's session still checks it later. */
export const isFixed = (r?: MomentRow): boolean => (r?.solves ?? 0) >= 2;

export function recordAttempt(
  p: MomentProgress,
  m: Pick<GameMoment, 'id' | 'kind'>,
  solved: boolean,
  clocked: boolean,
  now: number
): MomentProgress {
  const old = p[m.id];
  const row: MomentRow = { ...(old ?? { solves: 0 }), lastPracticedAt: now };
  if (!old && m.kind === 'mistake' && !clocked) row.first = { ok: solved, at: now };
  if (!solved) {
    row.solves = 0;
    delete row.solvedAt;
  } else if (row.solves === 0 || now >= dueAt(row)) {
    row.solves += 1;
    row.solvedAt = now;
  }
  return { ...p, [m.id]: row };
}

export const SKILL_WINDOW = 20;

/** Share of the latest new mistakes solved alone at first sight. Repeats would measure memory instead. */
export function firstTrySkill(p: MomentProgress): { solved: number; of: number } {
  const firsts = Object.values(p)
    .flatMap((r) => (r?.first ? [r.first] : []))
    .sort((a, b) => b.at - a.at)
    .slice(0, SKILL_WINDOW);
  return { solved: firsts.filter((f) => f.ok).length, of: firsts.length };
}

export const fixedCount = (p: MomentProgress): number => Object.values(p).filter(isFixed).length;

// ───────── choosing a run ─────────

export type RunKind = 'normal' | 'clock';

export interface PickedMoment {
  moment: GameMoment;
  clocked: boolean;
}

export function pickRun(
  moments: GameMoment[],
  progress: MomentProgress,
  kind: RunKind,
  now: number,
  random: () => number
): PickedMoment[] {
  const open = moments.filter((m) => m.kind === 'mistake' && !isFixed(progress[m.id]));
  const pool = kind === 'clock' ? open.filter((m) => m.lowTime) : open;
  const rank = (m: GameMoment) => {
    const r = progress[m.id];
    // Failed before comes first, then the second solve that fixes it, then new ones.
    if (r && r.solves === 0) return 100;
    if (r) return now - (r.solvedAt ?? 0) >= FIX_GAP_MS ? 80 : -1;
    return 10 * Math.min(3, m.times - 1) + random() * 20;
  };
  const ranked = pool
    .map((m) => ({ m, rank: rank(m) }))
    .filter((x) => x.rank >= 0)
    .sort((a, b) => b.rank - a.rank)
    .map((x) => x.m);
  const repeats = ranked.filter((m) => progress[m.id]);
  const fresh = ranked.filter((m) => !progress[m.id]);
  const good = moments.filter((m) => m.kind === 'good' && (kind === 'normal' || m.lowTime));
  const goodOne = good.length > 0 ? good[Math.floor(random() * good.length)] : null;
  const wanted = RUN_LENGTH - (goodOne ? 1 : 0);
  // At most two old ones, unless there is nothing new left.
  const chosen = [...repeats.slice(0, 2), ...fresh, ...repeats.slice(2)].slice(0, wanted);
  if (chosen.length === 0) return [];
  const run = [...chosen, ...(goodOne ? [goodOne] : [])];
  for (let i = run.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [run[i], run[j]] = [run[j], run[i]];
  }
  return run.map((moment) => ({
    moment,
    // Knowing the move comes first. The clock joins for the second solve, or when the player asked for it.
    clocked: kind === 'clock' || (moment.lowTime && moment.kind === 'mistake' && progress[moment.id]?.solves === 1),
  }));
}
