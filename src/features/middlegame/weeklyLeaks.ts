import type { AnalyzedMove, ReviewedGame } from '../../types/chess';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Leaks from games played in the last 7 days. Importing or re-analysing an old game does not count. */
export function weeklyLeaks(
  leaks: { game: Pick<ReviewedGame, 'playedAt'>; move: Pick<AnalyzedMove, 'winProbDrop'> }[],
  now = Date.now()
) {
  const recent = leaks.filter((l) => l.game.playedAt >= now - WEEK_MS && l.game.playedAt <= now);
  const drops = recent.map((l) => l.move.winProbDrop ?? 0).filter((d) => d > 0);
  const avgDrop = drops.length > 0 ? drops.reduce((a, b) => a + b, 0) / drops.length : 0;
  return { count: recent.length, samples: drops.length, avgDrop };
}
