import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { coachMistake, describeRefutation, lineToSan, mateScoreOfLine, nextTimeTip } from '../src/analysis/mistakeCoach';
import { TAG_TIP, turningMove, turningPoint } from '../src/features/review/gameStats';
import { practiceFor } from '../src/features/review/nextPractice';
import { emptyState, replay, resultFor } from '../src/features/playground/gameState';
import type { AnalyzedMove } from '../src/types/chess';

const after = (...sans: string[]) => {
  const c = new Chess();
  for (const s of sans) c.move(s);
  return c.fen();
};

describe('explaining a wrong move', () => {
  // After 1.e4 e5 2.Nf3 the queen sortie ...Qg5 loses the queen to the knight.
  const fen = after('e4', 'e5', 'Nf3');

  it('says what the opponent wins, without naming the best move', () => {
    const text = describeRefutation(fen, 'd8g5', ['f3g5'])!;
    expect(text).toContain('Nxg5 takes your queen');
    expect(text).not.toContain('Nc6');
  });

  it('names a mate that was allowed', () => {
    const f = after('f3', 'e5');
    expect(describeRefutation(f, 'g2g4', ['d8h4'], { type: 'mate', value: -1 })).toBe('g4 allows Qh4#, which is checkmate.');
  });

  it('spots a stalemate', () => {
    expect(describeRefutation('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'f1f7', [])).toContain('stalemate');
  });

  it('gives a reason and one habit for next time', () => {
    const c = coachMistake({
      fen,
      playedUci: 'd8g5',
      bestUci: 'b8c6',
      replyPv: ['f3g5'],
      evalBefore: { type: 'cp', value: 30 },
      evalAfter: { type: 'cp', value: 800 },
    })!;
    expect(c.tags).toContain('hung-piece');
    expect(c.why).toMatch(/queen/i);
    expect(c.nextTime).toBe(TAG_TIP[c.tags[0]]);
  });

  it('returns nothing for impossible input and always has a tip', () => {
    expect(coachMistake({ fen: 'bad', playedUci: 'a2a3', bestUci: 'a2a4' })).toBeNull();
    expect(coachMistake({ fen, playedUci: 'a1a5', bestUci: 'b8c6' })).toBeNull();
    expect(nextTimeTip()).toMatch(/checks, captures and threats/);
    expect(nextTimeTip(['time-trouble', 'hung-piece'])).toBe(TAG_TIP['hung-piece']);
  });

  it('reads lines', () => {
    expect(lineToSan(new Chess().fen(), ['e2e4', 'e7e5', 'zzzz'])).toBe('e4 e5');
    expect(mateScoreOfLine(after('f3', 'e5', 'g4'), ['d8h4'])).toEqual({ type: 'mate', value: -1 });
    expect(mateScoreOfLine(new Chess().fen(), ['e2e4'])).toBeUndefined();
  });
});

describe('review conclusion', () => {
  const move = (over: Partial<AnalyzedMove>) =>
    ({ ply: 1, san: 'a3', uci: 'a2a3', fenBefore: '', fenAfter: '', color: 'w', ...over }) as AnalyzedMove;
  const game = [
    move({ ply: 11, classification: 'mistake', winProbDrop: 15, winProbBefore: 55, winProbAfter: 40, tags: ['king-safety'] }),
    move({ ply: 12, color: 'b', classification: 'blunder', winProbDrop: 60 }),
    move({ ply: 21, san: 'Rd1', classification: 'blunder', winProbDrop: 40, winProbBefore: 70, winProbAfter: 30, tags: ['hung-piece'], phase: 'endgame' }),
    move({ ply: 23, classification: 'blunder', winProbDrop: 25, tags: ['hung-piece'], phase: 'middlegame' }),
  ];

  it('points at the player’s own costliest move', () => {
    expect(turningMove(game, 'w')?.ply).toBe(21);
    expect(turningPoint(game, 'w')).toBe('You were doing well, then move 11 (Rd1) cut your winning chances from 70% to 30%.');
    expect(turningMove([move({ classification: 'good', winProbDrop: 4 })], 'w')).toBeNull();
  });

  it('sends the player to practice that matches, most frequent first', () => {
    const links = practiceFor(game, 'w');
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ tab: 'tactics', theme: 'hangingPiece' });
    expect(links[0].why).toContain('twice');
    expect(links[1].tab).toBe('situations');
    expect(practiceFor([], 'w')).toEqual([]);
  });
});

it('a game lost to the computer is a loss', () => {
  const state = { ...emptyState(), moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'], cursor: 0 };
  const plies = replay(state);
  expect(plies).toHaveLength(4);
  expect(resultFor(state, plies, 'w')).toBe('loss');
  expect(resultFor(state, plies, 'b')).toBe('win');
  const open = { ...emptyState(), moves: ['e2e4'], cursor: 1 };
  expect(resultFor(open, replay(open), 'w')).toBe('draw');
});
