import { Chess } from 'chess.js';
import type { Color, GameMeta, ReviewedGame } from '../../types/chess';
import { readMainline } from './pgnCollection';

export const resultLabel = { win: 'Won', loss: 'Lost', draw: 'Draw', unknown: 'Result unknown' };

type ScoredGame = ReviewedGame & { result: Exclude<GameMeta['result'], 'unknown'> };

export function hasResult(game: ReviewedGame): game is ScoredGame {
  return game.result !== 'unknown';
}

export function recordLabel({ win, draw, loss }: Record<'win' | 'draw' | 'loss', number>, games: number) {
  const known = win + draw + loss;
  if (!known) return 'No known results';
  const record = `${win}W ${draw}D ${loss}L`;
  return known === games ? record : `${record} (${games - known} unknown)`;
}

export function finalResult(board: Chess, reported?: string) {
  if (board.isCheckmate()) return board.turn() === 'w' ? '0-1' : '1-0';
  if (board.isStalemate()) return '1/2-1/2';
  return reported ?? '*';
}

export function playerResult(score: string, color: Color): GameMeta['result'] {
  if (score === '1/2-1/2') return 'draw';
  if (score === '1-0') return color === 'w' ? 'win' : 'loss';
  if (score === '0-1') return color === 'b' ? 'win' : 'loss';
  return 'unknown';
}

// Older PGN reviews used draw for missing results. Correct the in-memory view only.
export function readReview(game: ReviewedGame): ReviewedGame {
  if (game?.source !== 'pgn' || game.result !== 'draw') return game;
  const reported = readMainline(game.pgn).result;
  let score = reported ?? '*';
  const fen = game.moves.at(-1)?.fenAfter;
  if (fen) {
    try {
      score = finalResult(new Chess(fen), reported);
    } catch {
      // Older backups may have an unusable final position.
    }
  }
  return { ...game, result: playerResult(score, game.userColor) };
}
