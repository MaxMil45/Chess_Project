import { beforeEach, describe, expect, it } from 'vitest';
import { afterReview, freshPuzzle, freshScore } from '../src/features/tactics/freshPuzzle';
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
  it('counts a hinted follow-up once and excludes retries and duplicate positions', () => {
    const bank = bankOf({ a: 1000, copy: 1050 });
    const retry = { ...attempt('a', 2), freshSolved: true };
    expect(freshScore(bank, [{ ...attempt('a', 1), freshSolved: false }, retry,
      { ...retry, puzzleId: 'copy' }])).toMatchObject({ solved: 0, total: 1 });
    expect(freshScore(bank, [attempt('a', 1), retry]).total).toBe(0);
    expect(freshScore(bank, [retry])).toMatchObject({ solved: 1, total: 1 });
  });

  it('excludes duplicate boards, different themes and previous attempts without recycling', () => {
    const bank = buildBank({ v: 1, themes: ['fork', 'pin'], puzzles: [
      ['a', FEN, 'a1a2 c1c2', 1000, 1],
      ['copy', FEN.replace('0 1', '3 8'), 'a1a2 c1c2', 1001, 1],
      ['pin', '8/8/8/8/8/8/8/K3k3 w - - 0 1', 'a1b2 e1d1', 1002, 2],
      ['fresh', '8/8/8/8/8/8/8/K2k4 w - - 0 1', 'a1a2 d1d2', 1050, 1],
    ] });
    const a = bank.byId.get('a')!;
    const score = freshScore(bank, [
      { ...attempt('a', 1), freshSolved: false },
      { ...attempt('copy', 2), freshSolved: true },
      { ...attempt('pin', 3), freshSolved: true },
    ]);
    expect(Object.fromEntries(score.byTheme)).toEqual({
      fork: { solved: 0, total: 1 }, pin: { solved: 1, total: 1 },
    });
    const reviewed = '8/8/8/8/8/8/K7/2k5 b - - 0 1';
    expect(afterReview(bank, 'Best move', reviewed, 1000, new Set())).toBeUndefined();
    expect(afterReview(bank, 'Fork', reviewed, 1000, new Set())?.id).toBe('fresh');
    expect(afterReview(bank, 'Fork', reviewed, 1000, new Set(['fresh']))).toBeUndefined();
    expect(freshPuzzle(bank, a, new Set())?.id).toBe('fresh');
    expect(freshPuzzle(bank, a, new Set(['fresh']))).toBeUndefined();
  });
  it('finds a mate puzzle for every way a reviewed game names a mate', () => {
    const bank = buildBank({ v: 1, themes: ['fork', 'mateIn1', 'mateIn2'], puzzles: [
      ['fork', FEN, 'a1a2 c1c2', 1000, 1],
      ['one', '8/8/8/8/8/8/8/K2k4 w - - 0 1', 'a1a2 d1d2', 1000, 2],
      ['two', '8/8/8/8/8/8/8/K3k3 w - - 0 1', 'a1a2 e1e2', 1300, 4],
    ] });
    const pick = (motif: string) => afterReview(bank, motif, '8/8/8/8/8/8/8/K4k2 w - - 0 1', 1000, new Set())?.id;
    expect(pick('Checkmate')).toBe('one');
    expect(pick('Mate in 1')).toBe('one');
    expect(pick('Mate in 2+')).toBe('two');
  });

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

  it('ignores non-train modes and unknown puzzle ids when scoring fresh attempts', () => {
    const bank = bankOf({ a: 1000 });
    const score = freshScore(bank, [
      { ...attempt('missing-id', 1), freshSolved: true },
      { ...attempt('a', 2), mode: 'rush', freshSolved: true },
    ]);
    expect(score.total).toBe(0);
    expect(score.solved).toBe(0);
    expect(score.byTheme.size).toBe(0);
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
