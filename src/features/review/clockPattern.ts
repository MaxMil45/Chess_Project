import type { ReviewedGame } from '../../types/chess';
import { isError } from './gameStats';

/** Minimum sharpness-matched pairs (one quick move and one long think each) to judge a pattern. */
export const MIN_CLOCK_PAIRS = 30;

/** Minimum distinct games contributing to EACH side (quick and long). */
export const MIN_CLOCK_GAMES = 5;

/** Minimum absolute difference in matched error rate (5 percentage points) to call a pattern. */
const MIN_RATE_DIFF = 0.05;

/**
 * Normal-quantile base (~3.6% two-sided) scaled to a Student-t cutoff by game count, leaving
 * margin below 5% under strong sharpness confounding and heavy game-to-game error clustering.
 */
const Z_BASE = 2.1;

/**
 * Fixed Win% sharpness bands spanning [5, 100]: 5–7, 7–10, 10–14, 14–20, 20–28, 28–40,
 * 40–56, 56–75, 75–100. Chosen in advance so continuous or integer sharpness values match
 * reliably while keeping within-band confounding small.
 */
const SHARPNESS_BANDS = [7, 10, 14, 20, 28, 40, 56, 75] as const;

interface Decision {
  game: string;
  seconds: number;
  sharpness: number;
  error: boolean;
}

interface Sample {
  player: string;
  control: string;
  decisions: Decision[];
}

export interface PaceStats {
  games: number;
  opportunities: number;
  mistakes: number;
}

export type ClockPatternResult =
  | { status: 'insufficient'; pairs: number }
  | {
      status: 'unclear' | 'quick' | 'long';
      player: string;
      control: string;
      median: number;
      quick: PaceStats;
      long: PaceStats;
      pairs: number;
    };

function sharpnessBand(sharpness: number): number {
  for (let i = 0; i < SHARPNESS_BANDS.length; i++) {
    if (sharpness < SHARPNESS_BANDS[i]) return i;
  }
  return SHARPNESS_BANDS.length;
}

/** Deterministic evenly spaced selection across library order (blind to errors, avoids order drift). */
function pickEvenly<T>(items: T[], count: number): T[] {
  if (count >= items.length) return items;
  const picked: T[] = [];
  for (let i = 0; i < count; i++) {
    picked.push(items[Math.floor(((i + 0.5) * items.length) / count)]);
  }
  return picked;
}

/** Cornish-Fisher approximation to the Student-t quantile for df >= 4. */
function tCutoff(df: number, z: number): number {
  const z2 = z * z;
  const g1 = (z * (z2 + 1)) / 4;
  const g2 = (z * (5 * z2 * z2 + 16 * z2 + 3)) / 96;
  const g3 = (z * (3 * z2 * z2 * z2 + 19 * z2 * z2 + 17 * z2 - 15)) / 384;
  return z + g1 / df + g2 / (df * df) + g3 / (df * df * df);
}

function samples(games: ReviewedGame[]) {
  const groups = new Map<string, Sample>();
  for (const game of games) {
    // Only single-stage sudden death and Fischer clocks have an unambiguous elapsed time here.
    const tc = game.pgn.match(/^\[TimeControl\s+"(\d+)(?:\+(\d+))?"\]/m);
    if (!tc) continue;
    const base = Number(tc[1]);
    const increment = Number(tc[2] ?? 0);
    if (base <= 0 || !Number.isFinite(base + increment)) continue;
    const player = game.userColor === 'w' ? game.white : game.black;
    const key = JSON.stringify([game.source, player.trim().toLowerCase(), base, increment]);
    const lowTime = Math.max(15, base * 0.1);
    const { moves } = game;
    for (let i = 2; i < moves.length; i++) {
      const m = moves[i];
      const last = moves[i - 2];
      if (m.color !== game.userColor || last.color !== m.color || last.ply !== m.ply - 2) continue;
      if (!m.classification || m.classification === 'book') continue;
      // A five-point gap means even the second choice costs something. Forced moves
      // have no second engine line and computeSharpness returns zero for them.
      if (m.sharpness === undefined || !(m.sharpness >= 5 && m.sharpness <= 100)) continue;
      const reply = moves[i - 1];
      if (reply.ply === m.ply - 1 && reply.san.includes('x')) {
        const target = reply.uci.slice(2, 4);
        if (m.uci.slice(2, 4) === target || m.bestMoveUci?.slice(2, 4) === target) continue;
      }
      const before = last.clockSec;
      const after = m.clockSec;
      if (before === undefined || after === undefined || Math.min(before, after) <= lowTime) continue;
      const seconds = before + increment - after;
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > before) continue;

      if (!groups.has(key)) {
        const start = base % 60 === 0 ? String(base / 60) : `${base}s`;
        groups.set(key, { player, control: `${start}+${increment}`, decisions: [] });
      }
      groups.get(key)!.decisions.push({ game: game.id, seconds, sharpness: m.sharpness, error: isError(m) });
    }
  }
  return groups.values();
}

function match({ player, control, decisions }: Sample) {
  const times = decisions.map((d) => d.seconds).sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  const median = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
  const strata = new Map<number, { quick: Decision[]; long: Decision[] }>();
  // Whole-second PGN clocks can't reliably separate very short thinks.
  if (median >= 2) {
    for (const d of decisions) {
      const band = sharpnessBand(d.sharpness);
      if (!strata.has(band)) strata.set(band, { quick: [], long: [] });
      const group = strata.get(band)!;
      if (d.seconds <= median / 2) group.quick.push(d);
      if (d.seconds >= median * 1.5) group.long.push(d);
    }
  }

  // Pair equal counts in each fixed sharpness band, spread evenly across games, before looking at errors.
  const gameScore = new Map<string, number>();
  const quickGames = new Set<string>();
  const longGames = new Set<string>();
  let pairs = 0;
  let quickMistakes = 0;
  let longMistakes = 0;
  let indepVar = 0;

  for (const group of strata.values()) {
    const n = Math.min(group.quick.length, group.long.length);
    if (n === 0) continue;
    const quickPick = pickEvenly(group.quick, n);
    const longPick = pickEvenly(group.long, n);
    pairs += n;
    let bandQuickErrors = 0;
    let bandLongErrors = 0;
    for (const d of quickPick) {
      quickGames.add(d.game);
      if (d.error) bandQuickErrors++;
    }
    for (const d of longPick) {
      longGames.add(d.game);
      if (d.error) bandLongErrors++;
    }
    quickMistakes += bandQuickErrors;
    longMistakes += bandLongErrors;
    const pooled = (bandQuickErrors + bandLongErrors) / (2 * n);
    indepVar += 2 * n * pooled * (1 - pooled);
    for (const d of quickPick) {
      gameScore.set(d.game, (gameScore.get(d.game) ?? 0) + ((d.error ? 1 : 0) - pooled));
    }
    for (const d of longPick) {
      gameScore.set(d.game, (gameScore.get(d.game) ?? 0) - ((d.error ? 1 : 0) - pooled));
    }
  }

  const quick: PaceStats = { games: quickGames.size, opportunities: pairs, mistakes: quickMistakes };
  const long: PaceStats = { games: longGames.size, opportunities: pairs, mistakes: longMistakes };
  const eligible = pairs >= MIN_CLOCK_PAIRS && Math.min(quick.games, long.games) >= MIN_CLOCK_GAMES;

  return { player, control, median, quick, long, pairs, eligible, gameScore, indepVar };
}

/** One comparison across the library. Select by coverage alone, never by the biggest gap. */
export function clockPattern(games: ReviewedGame[]): ClockPatternResult {
  const candidates = Array.from(samples(games), match);
  const eligible = candidates.filter((c) => c.eligible).sort((a, b) => b.pairs - a.pairs);
  const best = eligible[0];
  if (!best) {
    const mostPairs = candidates.reduce((max, c) => Math.max(max, c.pairs), 0);
    return { status: 'insufficient', pairs: mostPairs };
  }

  const diff = best.quick.mistakes - best.long.mistakes;
  const scores = [...best.gameScore.values()];
  const gCount = scores.length;
  const mean = scores.reduce((sum, x) => sum + x, 0) / gCount;
  const clusterVar = (gCount / (gCount - 1)) * scores.reduce((sum, x) => sum + (x - mean) ** 2, 0);
  const se = Math.sqrt(Math.max(clusterVar, best.indepVar));

  let status: 'unclear' | 'quick' | 'long' = 'unclear';
  if (se > 0 && Math.abs(diff) / best.pairs >= MIN_RATE_DIFF) {
    const t = diff / se;
    const cutoff = tCutoff(Math.min(best.quick.games, best.long.games) - 1, Z_BASE);
    if (Math.abs(t) >= cutoff) status = t > 0 ? 'quick' : 'long';
  }

  return {
    status,
    player: best.player,
    control: best.control,
    median: best.median,
    quick: best.quick,
    long: best.long,
    pairs: best.pairs,
  };
}
