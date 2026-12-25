import { beforeEach, describe, expect, it } from 'vitest';
import { turningMove } from '../src/features/review/gameStats';
import {
  TURN_GUESS_KEY,
  evaluateTurnGuess,
  hasSeenTurnGuess,
  markTurnGuessSeen,
  shouldAskTurnGuess,
  type TurnGuessStorage,
} from '../src/features/review/turnGuess';
import type { AnalyzedMove, Color, MoveClassification } from '../src/types/chess';

const makeMove = (
  ply: number,
  color: Color,
  classification: MoveClassification,
  winProbDrop = 0,
  san = 'Nf3'
): AnalyzedMove => ({
  ply,
  san,
  uci: 'g1f3',
  fenBefore: '',
  fenAfter: '',
  color,
  classification,
  winProbDrop,
});

const sampleGameWithTurn = (): AnalyzedMove[] => [
  makeMove(1, 'w', 'book', 0, 'e4'),
  makeMove(2, 'b', 'book', 0, 'e5'),
  makeMove(44, 'b', 'blunder', 35, 'Qd7'),
  makeMove(45, 'w', 'blunder', 28, 'Qxh7'),
  makeMove(46, 'b', 'best', 0, 'Kxh7'),
];

const cleanGame = (): AnalyzedMove[] => [
  makeMove(1, 'w', 'best', 0, 'e4'),
  makeMove(2, 'b', 'good', 2, 'e5'),
  makeMove(3, 'w', 'excellent', 1, 'Nf3'),
  makeMove(4, 'b', 'inaccuracy', 6, 'd6'),
];

describe('shared turningMove helper', () => {
  it('picks the player’s biggest drop and ignores opponent blunders', () => {
    expect(turningMove(sampleGameWithTurn(), 'w')?.ply).toBe(45);
    expect(turningMove(sampleGameWithTurn(), 'b')?.ply).toBe(44);
  });

  it('returns null when the player has no clear turning point', () => {
    expect(turningMove(cleanGame(), 'w')).toBeNull();
    expect(turningMove(cleanGame(), 'b')).toBeNull();
  });
});

describe('evaluateTurnGuess', () => {
  it('reports an exact hit on the same move number', () => {
    expect(evaluateTurnGuess(45, 45)).toEqual({
      guessedPly: 45,
      kind: 'exact',
      text: 'Right: move 23',
    });
    expect(evaluateTurnGuess(46, 45)).toEqual({
      guessedPly: 46,
      kind: 'exact',
      text: 'Right: move 23',
    });
  });

  it('counts a one-move miss before or after as close', () => {
    expect(evaluateTurnGuess(43, 45)).toEqual({
      guessedPly: 43,
      kind: 'close',
      text: 'Close: you said move 22, it was move 23',
    });
    expect(evaluateTurnGuess(47, 45)).toEqual({
      guessedPly: 47,
      kind: 'close',
      text: 'Close: you said move 24, it was move 23',
    });
  });

  it('reports larger misses plainly', () => {
    expect(evaluateTurnGuess(33, 45)).toEqual({
      guessedPly: 33,
      kind: 'miss',
      text: 'You said move 17, it was move 23',
    });
  });
});

describe('ask-once storage rule', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('asks once per game with a turning point, and skips clean games', () => {
    const moves = sampleGameWithTurn();
    expect(shouldAskTurnGuess('game-1', moves, 'w')).toBe(true);
    expect(shouldAskTurnGuess('clean-1', cleanGame(), 'w')).toBe(false);

    expect(markTurnGuessSeen('game-1')).toBe(true);
    expect(hasSeenTurnGuess('game-1')).toBe(true);
    expect(shouldAskTurnGuess('game-1', moves, 'w')).toBe(false);

    // Another game is still asked.
    expect(shouldAskTurnGuess('game-2', moves, 'w')).toBe(true);
  });

  it('caps stored ids at 500 and avoids duplicates', () => {
    for (let i = 0; i < 505; i++) markTurnGuessSeen(`g-${i}`);
    markTurnGuessSeen('g-504');
    const saved = JSON.parse(localStorage.getItem(TURN_GUESS_KEY) ?? '[]') as string[];
    expect(saved.length).toBe(500);
    expect(saved.includes('g-0')).toBe(false);
    expect(saved[saved.length - 1]).toBe('g-504');
  });

  it('skips gracefully when storage cannot be read, written, or parsed', () => {
    const moves = sampleGameWithTurn();
    const throwingRead: TurnGuessStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(hasSeenTurnGuess('g-1', throwingRead)).toBe(true);
    expect(shouldAskTurnGuess('g-1', moves, 'w', throwingRead)).toBe(false);
    expect(markTurnGuessSeen('g-1', throwingRead)).toBe(false);

    const throwingWrite: TurnGuessStorage = {
      getItem: () => '[]',
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(markTurnGuessSeen('g-1', throwingWrite)).toBe(false);

    localStorage.setItem(TURN_GUESS_KEY, '{broken');
    expect(hasSeenTurnGuess('g-1')).toBe(true);
    expect(shouldAskTurnGuess('g-1', moves, 'w')).toBe(false);

    expect(hasSeenTurnGuess('g-1', null)).toBe(true);
    expect(markTurnGuessSeen('g-1', null)).toBe(false);
  });
});
