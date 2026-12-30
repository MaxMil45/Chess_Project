import { expect, it } from 'vitest';
import { weeklyLeaks } from '../src/features/middlegame/weeklyLeaks';

const DAY = 24 * 60 * 60 * 1000;
const now = 100 * DAY;
const leak = (daysAgo: number, winProbDrop?: number) => ({
  game: { playedAt: now - daysAgo * DAY, analyzedAt: now },
  move: { winProbDrop },
});

it('counts leaks by when the game was played, not when it was analysed', () => {
  expect(weeklyLeaks([leak(1, 10), leak(7, 20), leak(8, 90), leak(400, 90)], now))
    .toEqual({ count: 2, samples: 2, avgDrop: 15 });
});

it('leaves moves without a score out of the average', () => {
  expect(weeklyLeaks([leak(1, 12), leak(2)], now)).toEqual({ count: 2, samples: 1, avgDrop: 12 });
  expect(weeklyLeaks([], now)).toEqual({ count: 0, samples: 0, avgDrop: 0 });
});
