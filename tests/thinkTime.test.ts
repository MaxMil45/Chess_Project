import { describe, expect, it } from 'vitest';
import { clockNote, clockSummary, thinkTime, timeControlOf } from '../src/features/review/thinkTime';
import type { AnalyzedMove, MoveClassification } from '../src/types/chess';

const START = 600;
/** White's clock after each of White's moves. Black's moves are quiet unless the test changes them. */
const game = (clocks: (number | undefined)[], grades: (MoveClassification | undefined)[] = []): AnalyzedMove[] =>
  clocks.flatMap((clockSec, i): AnalyzedMove[] => [
    { ply: 2 * i + 1, san: 'Nf3', uci: 'g1f3', fenBefore: '', fenAfter: '', color: 'w', clockSec, classification: grades[i] ?? 'good', winProbDrop: 0 },
    { ply: 2 * i + 2, san: 'Nf6', uci: 'g8f6', fenBefore: '', fenAfter: '', color: 'b', clockSec: START, classification: 'good' },
  ]);
const TEN = { base: START, increment: 0 };

describe('time controls', () => {
  it('reads one-stage clocks and nothing else', () => {
    const of = (tc: string) => timeControlOf(`[Event "x"]\n[TimeControl "${tc}"]\n\n1. e4`);
    expect(of('600')).toEqual({ base: 600, increment: 0 });
    expect(of('180+2')).toEqual({ base: 180, increment: 2 });
    for (const tc of ['1/86400', '40/7200:3600', '-', '?', '0+1', 'correspondence']) expect(of(tc), tc).toBeNull();
    expect(timeControlOf('1. e4 e5')).toBeNull();
  });
});

describe('time taken over a move', () => {
  it('counts the increment', () => {
    expect(thinkTime(game([600, 595]), 2, { base: 600, increment: 5 })).toEqual({ spent: 10, left: 595 });
    expect(thinkTime(game([600, 603]), 2, { base: 600, increment: 5 })).toEqual({ spent: 2, left: 603 });
  });
  it('measures a player’s first move from the starting time', () => {
    expect(thinkTime(game([597]), 0, TEN)).toEqual({ spent: 3, left: 597 });
    expect(thinkTime(game([597]), 1, TEN)).toEqual({ spent: 0, left: 600 });
    // Lichess: the clock has not started yet, so no increment either.
    expect(thinkTime(game([600]), 0, { base: 600, increment: 5 })).toBeNull();
  });
  it('says nothing without reliable clocks', () => {
    expect(thinkTime(game([600, undefined]), 2, TEN)).toBeNull();
    expect(thinkTime(game([undefined, 590]), 2, TEN)).toBeNull();
    expect(thinkTime(game([600, 590]), 2, null)).toBeNull();
    // Time added by the opponent.
    expect(thinkTime(game([500, 515]), 2, TEN)).toBeNull();
    expect(thinkTime(game([500]), 7, TEN)).toBeNull();
  });
});

describe('the note on one move', () => {
  const note = (clocks: number[], grade: MoveClassification = 'blunder', change?: (m: AnalyzedMove[]) => void) => {
    const moves = game(clocks, [undefined, grade]);
    change?.(moves);
    return clockNote(moves, 2, 'w', TEN);
  };
  it('states the time taken and the time left', () => {
    expect(note([374, 370])).toBe('You took 4 seconds here, with 6:10 left.');
    expect(note([370.4, 370])).toBe('You took about a second here, with 6:10 left.');
  });
  it('appears only for a big mistake that was fast with plenty of time left', () => {
    expect(note([378, 370])).toBeNull();
    expect(note([184, 180])).toBeNull();
    expect(note([185, 181])).not.toBeNull();
    for (const grade of ['inaccuracy', 'good', 'best', 'book'] as const) expect(note([374, 370], grade), grade).toBeNull();
  });
  it('leaves out recaptures and the other player', () => {
    const recapture = (m: AnalyzedMove[]) => {
      m[1] = { ...m[1], san: 'Bxd4', uci: 'c5d4' };
      m[2] = { ...m[2], san: 'Nxd4', uci: 'f3d4' };
    };
    expect(note([374, 370], 'blunder', recapture)).toBeNull();
    expect(clockNote(game([374, 370], [undefined, 'blunder']), 2, 'b', TEN)).toBeNull();
  });
});

describe('the line in the recap', () => {
  const B = 'blunder';
  it('counts the big mistakes and gives the clock at the end', () => {
    expect(clockSummary(game([500, 497, 492, 460, 400, 397, 340], [undefined, B, 'mistake', B, undefined, B]), 'w', TEN)).toBe(
      '3 of your 4 big mistakes took under 8 seconds. You had 5:40 left after your last move.'
    );
    expect(clockSummary(game([500, 497, 492], [undefined, B, B]), 'w', TEN)).toMatch(/^Both of your big mistakes took/);
    expect(clockSummary(game([500, 497, 492, 490], [undefined, B, B, B]), 'w', TEN)).toMatch(/^All 3 of your big mistakes took/);
  });
  it('stays quiet for one fast mistake, a clock that ran low, or missing readings', () => {
    expect(clockSummary(game([500, 497, 450], [undefined, B, B]), 'w', TEN)).toBeNull();
    expect(clockSummary(game([500, 497, 492, 20], [undefined, B, B]), 'w', TEN)).toBeNull();
    expect(clockSummary(game([500, 497, 492, undefined, 480], [undefined, B, B, undefined, B]), 'w', TEN)).toBeNull();
    expect(clockSummary(game([500, 497, 492], [undefined, B, B]), 'w', null)).toBeNull();
  });
});
