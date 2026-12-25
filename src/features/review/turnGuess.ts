import type { AnalyzedMove, Color } from '../../types/chess';
import { turningMove } from './gameStats';

export const TURN_GUESS_KEY = 'kf-turn-guess-seen';
const MAX_SEEN_GAMES = 500;

export type TurnGuessStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface TurnGuessResult {
  guessedPly: number;
  kind: 'exact' | 'close' | 'miss';
  text: string;
}

function defaultStorage(): TurnGuessStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readSeenList(storage: TurnGuessStorage): string[] | null {
  try {
    const raw = storage.getItem(TURN_GUESS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === 'string');
  } catch {
    return null;
  }
}

/**
 * Compares the player's picked ply against the actual turning move by move number.
 * A one-move miss counts as close.
 */
export function evaluateTurnGuess(guessedPly: number, actualPly: number): TurnGuessResult {
  const guessedMove = Math.ceil(guessedPly / 2);
  const actualMove = Math.ceil(actualPly / 2);
  const diff = Math.abs(guessedMove - actualMove);
  if (diff === 0) {
    return { guessedPly, kind: 'exact', text: `Right: move ${actualMove}` };
  }
  if (diff === 1) {
    return {
      guessedPly,
      kind: 'close',
      text: `Close: you said move ${guessedMove}, it was move ${actualMove}`,
    };
  }
  return {
    guessedPly,
    kind: 'miss',
    text: `You said move ${guessedMove}, it was move ${actualMove}`,
  };
}

/** True when this game was already answered/skipped, or when storage cannot be read (skip asking). */
export function hasSeenTurnGuess(
  gameId: string,
  storage: TurnGuessStorage | null = defaultStorage()
): boolean {
  if (!storage) return true;
  const list = readSeenList(storage);
  if (list === null) return true;
  return list.includes(gameId);
}

/** Records that a game's question was answered or skipped. Returns false if storage cannot save it. */
export function markTurnGuessSeen(
  gameId: string,
  storage: TurnGuessStorage | null = defaultStorage()
): boolean {
  if (!storage || !gameId) return false;
  const list = readSeenList(storage);
  if (list === null) return false;
  const next = [...list.filter((id) => id !== gameId), gameId].slice(-MAX_SEEN_GAMES);
  try {
    storage.setItem(TURN_GUESS_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

/** Asks once per game, and only when the game has a clear turning point from the shared helper. */
export function shouldAskTurnGuess(
  gameId: string,
  moves: AnalyzedMove[],
  userColor: Color,
  storage: TurnGuessStorage | null = defaultStorage()
): boolean {
  if (!gameId) return false;
  if (!turningMove(moves, userColor)) return false;
  return !hasSeenTurnGuess(gameId, storage);
}
