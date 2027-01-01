import type { ReviewedGame } from '../../types/chess';
import { computeAverageAccuracy } from '../../engine/moveClassifier';
import { realGames } from '../arcade/moments';
import { clockNote, thinkTime, timeControlOf } from '../review/thinkTime';
import { isSerious } from '../review/gameStats';
import { measure } from './plan';

export type Ratings = Record<string, { rating: number; lastPracticedAt: number }>;
export function performance(games: ReviewedGame[], ratings: Ratings) {
  const summary = measure(games);
  const drops: number[] = [];
  let rushed = 0,
    timed = 0,
    big = 0;
  const feelings: number[] = [];
  for (const g of games) {
    const clock = timeControlOf(g.pgn);
    const feeling = ratings[g.id]?.rating;
    if (Number.isInteger(feeling) && feeling >= 1 && feeling <= 5) feelings.push(feeling);
    g.moves.forEach((m, i) => {
      if (m.color !== g.userColor) return;
      const drop = m.accuracyDrop ?? m.winProbDrop;
      if (m.phase === 'middlegame' && drop !== undefined) drops.push(drop);
      if ((m.winProbDrop ?? 0) >= 20) big++;
      if (isSerious(m) && thinkTime(g.moves, i, clock)) {
        timed++;
        if (clockNote(g.moves, i, g.userColor, clock)) rushed++;
      }
    });
  }
  return {
    ...summary,
    big: games.length ? big / games.length : null,
    middle: drops.length ? computeAverageAccuracy(drops) : null,
    rushed,
    timed,
    confidence: feelings.length ? feelings.reduce((a, b) => a + b, 0) / feelings.length : null,
    ratings: feelings.length,
  };
}

export function transfer(games: ReviewedGame[], since: number, ratings: Ratings) {
  const real = realGames(games).filter(
    (g) =>
      g.playedAt > 0 && g.timeClass && g.moves.some((m) => m.color === g.userColor && m.winProbDrop !== undefined),
  );
  const speeds = new Map<string, number>();
  for (const g of real.slice(0, 80)) speeds.set(g.timeClass!, 1 + (speeds.get(g.timeClass!) ?? 0));
  const speed = speeds.has('rapid') ? 'rapid' : [...speeds].sort((a, b) => b[1] - a[1])[0]?.[0];
  const same = real.filter((g) => g.timeClass === speed);
  const before = same.filter((g) => g.playedAt < since).slice(0, 40);
  const after = same.filter((g) => g.playedAt >= since).slice(0, 40);
  return { speed, latest: same[0], before: performance(before, ratings), after: performance(after, ratings) };
}
