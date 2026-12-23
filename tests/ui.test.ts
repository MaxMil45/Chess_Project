import { describe, expect, it } from 'vitest';
import { analyzeBoardVision } from '../src/analysis/boardVision';
import { describePosition, describeSquare, stepSquare } from '../src/components/board/boardText';
import { buildTodaySteps, localDayNumber, type TodayInput } from '../src/features/dashboard/todayPlan';

describe('board for keyboard and screen readers', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  it('describes positions and squares', () => {
    expect(describePosition(start)).toContain('White: king e1, queen d1, rooks a1 h1');
    expect(describePosition(start)).toMatch(/White to move\.$/);
    expect(describeSquare(start, 'e7')).toBe('e7, black pawn');
    expect(describeSquare(start, 'e4')).toBe('e4, empty');
  });
  it('moves the cursor as seen on screen and stays on the board', () => {
    expect(stepSquare('e2', 'ArrowUp', 'white')).toBe('e3');
    expect(stepSquare('e2', 'ArrowUp', 'black')).toBe('e1');
    expect(stepSquare('a1', 'ArrowLeft', 'white')).toBe('a1');
    expect(stepSquare('h8', 'ArrowRight', 'white')).toBe('h8');
  });
});

describe('Today', () => {
  const base: TodayInput = {
    mistakesDue: 0,
    openingsDue: 0,
    basicsDone: 0,
    basicsTotal: 10,
    nextRace: 'Réti',
    nextSituation: 'Rook ending',
    dayNumber: 0,
  };
  it('puts a fresh loss first, then mistakes that are due', () => {
    const keys = buildTodaySteps({ ...base, loss: { opponent: 'Ann' }, mistakesDue: 1, openingsDue: 4 }).map((s) => s.key);
    expect(keys.slice(0, 4)).toEqual(['latest-loss', 'mistakes', 'openings-due', 'tactics']);
  });
  it('always has a next step with a reason and a time, and varies the rest by day', () => {
    const a = buildTodaySteps(base);
    const b = buildTodaySteps({ ...base, dayNumber: 1 });
    expect(a[0].key).toBe('tactics');
    expect(a[1].key).not.toBe(b[1].key);
    for (const s of a) expect(s.why.length > 0 && s.minutes > 0).toBe(true);
  });
  it('changes suggestions at local midnight, not UTC midnight', () => {
    const day = localDayNumber(new Date(2026, 5, 10, 0, 1));
    expect(localDayNumber(new Date(2026, 5, 10, 23, 59))).toBe(day);
    expect(localDayNumber(new Date(2026, 5, 11, 0, 1))).toBe(day + 1);
  });
  it('offers the beginner guide only while it is in progress', () => {
    const has = (basicsDone: number) => buildTodaySteps({ ...base, basicsDone }).some((s) => s.key === 'basics');
    expect([has(0), has(3), has(10)]).toEqual([false, true, false]);
  });
});

it('Vision’s fallback board has a piece that really is free to take', () => {
  const free = analyzeBoardVision('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2')
    .loosePieces.filter((p) => p.reason === 'undefended')
    .map((p) => p.square);
  expect(free).toEqual(['e5']);
});
