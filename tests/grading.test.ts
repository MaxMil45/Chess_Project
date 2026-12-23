import { describe, expect, it } from 'vitest';
import {
  classifyMove,
  computeAverageAccuracy,
  computeSharpness,
  evalToPlayerWinPercent,
  evalToWhiteWinPercent,
  formatEvalScore,
  moveAccuracyFromDrop,
} from '../src/engine/moveClassifier';
import { terminalLines } from '../src/engine/terminal';

const grade = (before: number, after: number, extra = {}) =>
  classifyMove({ winProbBefore: before, winProbAfter: after, playedUci: 'a2a3', bestUci: 'e2e4', sharpness: 0, ...extra });

describe('win percentage', () => {
  it('is even at 0.00 and symmetric', () => {
    expect(evalToWhiteWinPercent({ type: 'cp', value: 0 })).toBe(50);
    const plus = evalToWhiteWinPercent({ type: 'cp', value: 200 });
    expect(plus + evalToWhiteWinPercent({ type: 'cp', value: -200 })).toBeCloseTo(100);
    expect(evalToPlayerWinPercent({ type: 'cp', value: 200 }, 'b')).toBeCloseTo(100 - plus);
  });

  it('treats mate as decided', () => {
    expect(evalToPlayerWinPercent({ type: 'mate', value: -3 }, 'b')).toBe(100);
    expect(evalToPlayerWinPercent({ type: 'mate', value: 1 }, 'b')).toBe(0);
  });

  it('formats scores from White’s side', () => {
    expect(formatEvalScore({ type: 'cp', value: 140 })).toBe('+1.4');
    expect(formatEvalScore({ type: 'cp', value: -3 })).toBe('0.0');
    expect(formatEvalScore({ type: 'mate', value: -2 })).toBe('-M2');
    expect(formatEvalScore(null)).toBe('0.0');
  });
});

describe('classifyMove', () => {
  it.each([
    [1.5, 'excellent'],
    [2, 'excellent'],
    [4, 'good'],
    [5, 'good'],
    [8, 'inaccuracy'],
    [10, 'inaccuracy'],
    [15, 'mistake'],
    [20, 'mistake'],
    [20.1, 'blunder'],
    [60, 'blunder'],
  ])('a loss of %s points is %s', (drop, expected) => {
    expect(grade(70, 70 - drop).classification).toBe(expected);
  });

  it('never blames the engine’s own first choice', () => {
    const r = grade(60, 40, { playedUci: 'e2e4' });
    expect(r).toEqual({ classification: 'best', drop: 0 });
  });

  it('calls the only good move great, but not a simple recapture or a won position', () => {
    const only = { playedUci: 'e2e4', sharpness: 30 };
    expect(grade(60, 60, only).classification).toBe('great');
    expect(grade(60, 60, { ...only, isSimpleRecapture: true }).classification).toBe('best');
    expect(grade(99, 99, { ...only, winProbSecond: 85 }).classification).toBe('best');
    expect(grade(60, 60, { ...only, legalMovesCount: 1 }).classification).toBe('best');
  });

  it('notices walking into a faster mate when already lost', () => {
    const mate = (value: number) => ({ type: 'mate' as const, value });
    const r = grade(0, 0, { playerColor: 'w', evalBefore: mate(-8), evalAfter: mate(-2) });
    expect(r.classification).toBe('inaccuracy');
  });
});

describe('accuracy and sharpness', () => {
  it('falls as moves lose more', () => {
    expect(moveAccuracyFromDrop(0)).toBe(100);
    expect(moveAccuracyFromDrop(5)).toBeGreaterThan(moveAccuracyFromDrop(20));
    expect(moveAccuracyFromDrop(100)).toBeGreaterThanOrEqual(0);
    expect(computeAverageAccuracy([])).toBe(100);
  });

  it('measures the gap between the best two moves for the side to move', () => {
    const line = (multipv: number, value: number) => ({ multipv, depth: 10, pv: [], uciMove: '', score: { type: 'cp' as const, value } });
    expect(computeSharpness([line(1, -400), line(2, 0)], 'b')).toBeGreaterThan(20);
    expect(computeSharpness([line(1, 50)], 'w')).toBe(0);
  });
});

describe('finished positions', () => {
  it('scores checkmate for the side that gave it', () => {
    // Fool's mate: White is mated.
    const fen = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
    expect(terminalLines(fen)?.[0].score).toEqual({ type: 'mate', value: -1 });
  });

  it('scores stalemate and bare kings as level', () => {
    expect(terminalLines('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')?.[0].score).toEqual({ type: 'cp', value: 0 });
    expect(terminalLines('8/8/4k3/8/8/4K3/8/8 w - - 0 1')?.[0].score).toEqual({ type: 'cp', value: 0 });
  });

  it('leaves live and broken positions to the engine', () => {
    expect(terminalLines('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')).toBeNull();
    expect(terminalLines('nonsense')).toBeNull();
  });
});
