import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { turningMove } from '../src/features/review/gameStats';
import { gameFen, playTry, tryFen, type TryLines } from '../src/features/review/tryLine';
import type { AnalyzedMove, Color, MoveClassification } from '../src/types/chess';

const game = (sans: string[]): AnalyzedMove[] => {
  const ch = new Chess();
  return sans.map((san, i) => {
    const fenBefore = ch.fen();
    const m = ch.move(san);
    return { ply: i + 1, san, uci: m.from + m.to, fenBefore, fenAfter: ch.fen(), color: m.color };
  });
};
const moves = game(['e4', 'e5', 'Nf3', 'Nc6']);
const play = (lines: TryLines, at: { ply: number; idx: number }, ...ucis: string[]) =>
  ucis.reduce((s, u) => playTry(moves, s.lines, s.at, u)!, { lines, at });

describe('trying your own line in a review', () => {
  it('keeps every move, so taking back lands on the previous one', () => {
    const s = play({}, { ply: 2, idx: 0 }, 'f1c4', 'g8f6', 'd2d3');
    expect(s.at).toEqual({ ply: 2, idx: 3 });
    expect(s.lines[2].map((m) => m.san)).toEqual(['Bc4', 'Nf6', 'd3']);
    expect(tryFen(moves, s.lines, { ply: 2, idx: 2 })).toBe(s.lines[2][1].fen);
    expect(tryFen(moves, s.lines, { ply: 2, idx: 0 })).toBe(gameFen(moves, 2));
  });

  it('steps along the line when its next move is repeated, and replaces the rest otherwise', () => {
    const s = play({}, { ply: 2, idx: 0 }, 'f1c4', 'g8f6', 'd2d3');
    const same = playTry(moves, s.lines, { ply: 2, idx: 1 }, 'g8f6')!;
    expect(same.lines[2]).toHaveLength(3);
    const other = playTry(moves, s.lines, { ply: 2, idx: 1 }, 'f8c5')!;
    expect(other.lines[2].map((m) => m.san)).toEqual(['Bc4', 'Bc5']);
  });

  it('keeps lines from different moves apart and refuses illegal moves', () => {
    const s = play({}, { ply: 2, idx: 0 }, 'f1c4');
    const t = playTry(moves, s.lines, { ply: 0, idx: 0 }, 'd2d4')!;
    expect(Object.keys(t.lines)).toEqual(['0', '2']);
    expect(playTry(moves, s.lines, { ply: 0, idx: 0 }, 'e2e5')).toBeNull();
  });
});

describe('turningMove', () => {
  const make = (ply: number, color: Color, classification: MoveClassification, winProbDrop: number): AnalyzedMove => ({
    ply, san: 'Nf3', uci: 'g1f3', fenBefore: '', fenAfter: '', color, classification, winProbDrop,
  });
  it('picks the player’s biggest drop and ignores the opponent’s', () => {
    const all = [make(44, 'b', 'blunder', 35), make(45, 'w', 'blunder', 28), make(46, 'b', 'best', 0)];
    expect(turningMove(all, 'w')?.ply).toBe(45);
    expect(turningMove(all, 'b')?.ply).toBe(44);
  });
  it('returns null when no move clearly cost the player', () => {
    expect(turningMove([make(1, 'w', 'best', 0), make(2, 'b', 'inaccuracy', 6)], 'b')).toBeNull();
  });
});
