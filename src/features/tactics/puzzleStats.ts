/**
 * Puzzle rating + theme statistics. An Elo-style rating that only moves when you train (rush runs
 * are speed practice and do not change it), and a per-theme breakdown used by the Theme Radar.
 */
import { db, requestPersistenceOnce } from '../../db/database';
import { trimRushRuns } from '../../db/localProgress';
import type { PuzzleAttempt } from '../../types/chess';
import type { BankPuzzle } from '../../data/puzzleBank';

export const START_RATING = 1000;

/** Chance of solving a puzzle rated `puzzle` when you are rated `user` (standard Elo curve). */
export const expectedSolve = (user: number, puzzle: number) => 1 / (1 + Math.pow(10, (puzzle - user) / 400));

/** New rating after an attempt. Moves faster while the rating is still settling. */
export function nextRating(user: number, puzzle: number, solved: boolean, attemptsSoFar: number): number {
  const k = attemptsSoFar < 25 ? 44 : attemptsSoFar < 100 ? 28 : 20;
  const next = user + k * ((solved ? 1 : 0) - expectedSolve(user, puzzle));
  return Math.max(400, Math.min(3000, Math.round(next)));
}

export async function loadPuzzleAttempts(): Promise<PuzzleAttempt[]> {
  return db.puzzleAttempts.orderBy('at').toArray();
}

export function currentRating(attempts: PuzzleAttempt[]): number {
  for (let i = attempts.length - 1; i >= 0; i--) if (attempts[i].mode === 'train') return attempts[i].ratingAfter;
  return START_RATING;
}

export function trainCount(attempts: PuzzleAttempt[]): number {
  let n = 0;
  for (const a of attempts) if (a.mode === 'train') n++;
  return n;
}

/** When each puzzle was last tried, in any mode. `attempts` is in time order. */
export const lastSeenAt = (attempts: PuzzleAttempt[]): Map<string, number> =>
  new Map(attempts.map((a) => [a.puzzleId, a.at]));

/** Saves one attempt and returns it (with the rating you now have). */
export async function recordPuzzleAttempt(
  p: BankPuzzle,
  solved: boolean,
  ms: number,
  mode: 'train' | 'rush',
  attempts: PuzzleAttempt[],
  freshSolved?: boolean
): Promise<PuzzleAttempt> {
  const before = currentRating(attempts);
  const ratingAfter = mode === 'train' ? nextRating(before, p.rating, solved, trainCount(attempts)) : before;
  const row: PuzzleAttempt = {
    puzzleId: p.id,
    ...(freshSolved === undefined ? {} : { freshSolved }),
    puzzleRating: p.rating,
    themes: p.themes,
    solved,
    ms: Math.max(0, Math.round(ms)),
    mode,
    ratingAfter,
    at: Date.now(),
  };
  row.id = (await db.puzzleAttempts.add(row)) as number;
  requestPersistenceOnce();
  return row;
}

export interface ThemeStat {
  theme: string;
  attempts: number;
  solved: number;
  accuracy: number;
  /** How often you would be expected to solve these puzzles at your rating at the time. */
  expected: number;
  /** accuracy - expected: negative means you do worse here than your rating predicts. */
  gap: number;
  avgMs: number;
  /** Accuracy over your last 10 attempts in this theme (null until there are 5). */
  recent: number | null;
}

/**
 * Per-theme performance. A puzzle counts for its primary (rarest) theme, so a fork-in-an-endgame is
 * a Fork puzzle, not an Endgame puzzle. Needs the rating you had at the time to judge the result fairly.
 */
export function themeStats(attempts: PuzzleAttempt[]): ThemeStat[] {
  const rows = new Map<string, { att: number; ok: number; exp: number; ms: number; last: boolean[] }>();
  let rating = START_RATING;
  for (const a of attempts) {
    const theme = a.themes[0];
    if (theme) {
      const r = rows.get(theme) ?? { att: 0, ok: 0, exp: 0, ms: 0, last: [] };
      r.att++;
      if (a.solved) r.ok++;
      r.exp += expectedSolve(rating, a.puzzleRating);
      r.ms += a.ms;
      r.last.push(a.solved);
      rows.set(theme, r);
    }
    if (a.mode === 'train') rating = a.ratingAfter;
  }
  return [...rows.entries()].map(([theme, r]) => {
    const accuracy = r.ok / r.att;
    const expected = r.exp / r.att;
    const last = r.last.slice(-10);
    return {
      theme,
      attempts: r.att,
      solved: r.ok,
      accuracy,
      expected,
      gap: accuracy - expected,
      avgMs: r.ms / r.att,
      recent: last.length >= 5 ? last.filter(Boolean).length / last.length : null,
    };
  });
}

/** The theme to work on next: the biggest shortfall against expectation (needs a few attempts). */
export function weakestTheme(stats: ThemeStat[], minAttempts = 4): ThemeStat | null {
  const pool = stats.filter((s) => s.attempts >= minAttempts);
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => a.gap - b.gap)[0];
}

// ───────── rush run history (best scores live in localStorage; tiny and easy to inspect) ─────────

export type RushMode = '3min' | '5min' | 'survival';
export interface RushRun {
  mode: RushMode;
  score: number;
  at: number;
}

const RUSH_KEY = 'kf-rush-runs';

export function loadRushRuns(): RushRun[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RUSH_KEY) ?? '[]');
    return Array.isArray(raw) ? (raw as RushRun[]) : [];
  } catch {
    return [];
  }
}

/** Saves a run. Saving the same run again (same mode and start time) replaces it. */
export function saveRushRun(run: RushRun): { best: number; isBest: boolean } {
  const runs = loadRushRuns().filter((r) => r.mode !== run.mode || r.at !== run.at);
  const prevBest = Math.max(0, ...runs.filter((r) => r.mode === run.mode).map((r) => r.score));
  runs.push(run);
  try {
    localStorage.setItem(RUSH_KEY, JSON.stringify(trimRushRuns(runs)));
  } catch {
    /* ignore storage quota or privacy-mode errors */
  }
  return { best: Math.max(prevBest, run.score), isBest: run.score > prevBest };
}

export function bestRush(mode: RushMode): number {
  return Math.max(0, ...loadRushRuns().filter((r) => r.mode === mode).map((r) => r.score));
}
