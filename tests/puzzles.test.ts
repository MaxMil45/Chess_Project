import { beforeEach, describe, expect, it } from 'vitest';
import { buildBank } from '../src/data/puzzleBank';
import { bestRush, lastSeenAt, loadRushRuns, saveRushRun } from '../src/features/tactics/puzzleStats';
import type { PuzzleAttempt } from '../src/types/chess';

const FEN = '8/8/8/8/8/8/8/K1k5 w - - 0 1';
const bankOf = (ratings: Record<string, number>) =>
  buildBank({ v: 1, themes: ['fork'], puzzles: Object.entries(ratings).map(([id, r]) => [id, FEN, 'a1a2 c1c2', r, 1]) });

const attempt = (puzzleId: string, at: number): PuzzleAttempt => ({
  puzzleId,
  at,
  puzzleRating: 1000,
  themes: ['fork'],
  solved: true,
  ms: 1,
  mode: 'train',
  ratingAfter: 1000,
});

describe('choosing the next puzzle', () => {
  it('prefers one you have never tried, looking a little further from your rating if needed', () => {
    const bank = bankOf({ a: 1000, b: 1010, c: 1180 });
    const lastSeen = lastSeenAt([attempt('a', 1), attempt('b', 2)]);
    for (let i = 0; i < 20; i++) expect(bank.pick({ target: 1000, spread: 100, lastSeen })?.id).toBe('c');
  });

  it('repeats the one you saw longest ago rather than jumping to a far-off level', () => {
    const bank = bankOf({ a: 1000, b: 1010, far: 2400 });
    const lastSeen = lastSeenAt([attempt('b', 1), attempt('a', 2), attempt('b', 3)]);
    expect(bank.pick({ target: 1000, spread: 100, lastSeen })?.id).toBe('a');
    // Already shown in this session: take the next one.
    expect(bank.pick({ target: 1000, spread: 100, lastSeen, exclude: new Set(['a']) })?.id).toBe('b');
  });

  it('never runs dry', () => {
    const bank = bankOf({ a: 1000 });
    expect(bank.pick({ target: 1000, lastSeen: lastSeenAt([attempt('a', 1)]), exclude: new Set(['a']) })?.id).toBe('a');
  });
});

describe('Puzzle Rush personal best', () => {
  beforeEach(() => localStorage.clear());

  it('survives any number of later runs', () => {
    saveRushRun({ mode: '3min', score: 40, at: 0 });
    saveRushRun({ mode: '5min', score: 50, at: 1 });
    for (let i = 2; i < 200; i++) saveRushRun({ mode: '3min', score: 5, at: i });
    expect(bestRush('3min')).toBe(40);
    expect(bestRush('5min')).toBe(50);
    expect(loadRushRuns().length).toBeLessThanOrEqual(63);
    expect(saveRushRun({ mode: '3min', score: 10, at: 999 })).toEqual({ best: 40, isBest: false });
  });

  it('counts a run once when it is saved on leaving and again at the end', () => {
    saveRushRun({ mode: '3min', score: 7, at: 5 });
    expect(saveRushRun({ mode: '3min', score: 9, at: 5 })).toEqual({ best: 9, isBest: true });
    expect(loadRushRuns()).toEqual([{ mode: '3min', score: 9, at: 5 }]);
  });
});
