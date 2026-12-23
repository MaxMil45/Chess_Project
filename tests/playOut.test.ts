import { describe, expect, it } from 'vitest';
import { goalForScore } from '../src/features/situations/playOut';

const cp = (value: number) => ({ type: 'cp' as const, value });
const mate = (value: number) => ({ type: 'mate' as const, value });

describe('Play it out goal', () => {
  it('matches the evaluation from the player’s side', () => {
    expect(goalForScore(cp(300), 'w').goal).toBe('win');
    expect(goalForScore(cp(300), 'b').goal).toBe('survive');
    expect(goalForScore(cp(-300), 'b').goal).toBe('win');
    expect(goalForScore(cp(20), 'w').goal).toBe('draw');
    expect(goalForScore(cp(-50), 'w').goal).toBe('draw');
    expect(goalForScore(mate(3), 'w').goal).toBe('win');
    expect(goalForScore(mate(3), 'b')).toEqual({ goal: 'survive', surviveMoves: 15, surviveWinPct: 0 });
  });
  it('never asks a losing player to finish better than they started', () => {
    // -500 is about a 14% chance for White.
    expect(goalForScore(cp(-500), 'w').surviveWinPct).toBeLessThan(14);
    expect(goalForScore(cp(-150), 'w').surviveWinPct).toBe(25);
  });
  it('does not demand a win when the evaluation is unknown', () => {
    expect(goalForScore(null, 'w').goal).toBe('draw');
  });
});
