import { beforeEach, expect, it } from 'vitest';
import { buildOpeningAdvisor } from '../src/analysis/openingAdvisor';
import { clearAllLocalData, db, exportAllData, importAllData } from '../src/db/database';
import { metaFromPgn, parseGame } from '../src/features/review/analyzeGame';
import { recordLabel } from '../src/features/review/gameResult';
import { aggregatePatterns, turningPoint } from '../src/features/review/gameStats';
import { readMainline } from '../src/features/review/pgnCollection';
import { computeMiddlegameDiagnostics, estimateRating } from '../src/features/review/progress';
import type { ReviewedGame } from '../src/types/chess';
import { reviewMoveNumber } from '../src/utils/reviewMoveNumber';

function review(pgn: string): ReviewedGame {
  const parsed = parseGame(pgn);
  if (typeof parsed === 'string') throw new Error(parsed);
  return {
    ...metaFromPgn(pgn, parsed.headers, 'w'),
    depth: 12, analyzedAt: 1, opening: 'French Defense', blackElo: 1500,
    moves: parsed.moves.map(m => ({ ...m, cpLoss: 30, winProbAfter: 80, winProbDrop: 15 })),
  };
}

beforeEach(clearAllLocalData);

it.each([
  ['1. e4', 'unknown'],
  ['[Result "*"]\n\n1. e4 *', 'unknown'],
  ['1. e4 1-0', 'win'],
  ['[Result "1/2-1/2"]\n\n1. e4', 'draw'],
  ['[Result "1-0"]\n\n1. f3 e5 2. g4 Qh4# 1-0', 'loss'],
  ['[FEN "7k/5K2/8/6Q1/8/8/8/8 w - - 0 43"]\n\n43. Qg6 *', 'draw'],
])('reads %s as %s', (pgn, result) => {
  expect(review(pgn).result).toBe(result);
});

it('keeps main-line notes with their ply, including after reopening the PGN', async () => {
  const long = 'x'.repeat(90_000);
  const pgn = '{Intro} 1.e4 {A [%clk 0:01:00]} {<b>B</b> [%eval -1]} (1.d4 {Other}) e5 ;C\n2.Nf3 {' + long + '} *';
  const game = review(pgn);
  await db.reviewedGames.put(game);
  const saved = await db.reviewedGames.get(game.id);
  const { comments, ply } = readMainline(saved!.pgn);
  expect(ply).toBe(game.moves.length);
  expect([...comments]).toEqual([[0, ['Intro']], [1, ['A', '<b>B</b>']], [2, ['C']], [3, [long]]]);
});

it('uses fullmove numbers even when Black starts', () => {
  const { moves } = review('[FEN "rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 37"]\n\n37... e5 38. g4 *');
  expect(moves.map(reviewMoveNumber)).toEqual([37, 38]);
  expect(turningPoint(moves, 'w')).toContain('move 38 (g4)');
});

it('keeps accuracy and mistakes while excluding unknown scores and opponents', () => {
  const unknown = Array(10).fill({ ...review('1. e4 *'), blackElo: 2200 });
  const patterns = aggregatePatterns(unknown);
  expect(patterns.record).toEqual({ win: 0, loss: 0, draw: 0 });
  expect(recordLabel(patterns.record, patterns.games)).toBe('No known results');
  expect(patterns.openings).toEqual([]);
  expect(patterns.accuracy).toBeGreaterThan(0);
  expect(estimateRating(unknown)?.fromResults).toBeNull();
  expect(computeMiddlegameDiagnostics(unknown).capitalization.total).toBe(0);
  expect(buildOpeningAdvisor([], unknown).hasData).toBe(false);
  const known = [review('1. e4 1-0'), review('1. e4 0-1'), review('1. e4 1/2-1/2')];
  const mixed = [...known, ...unknown];
  expect(aggregatePatterns(mixed).openings).toEqual([{ name: 'French Defense', games: 3, score: 0.5 }]);
  expect(estimateRating(mixed)?.fromResults).toBe(1500);
  expect(estimateRating([...known.slice(0, 1), ...unknown, ...known.slice(0, 1), known[2]])?.fromResults)
    .toBe(estimateRating([known[0], known[0], known[2]])?.fromResults);
  expect(buildOpeningAdvisor([], mixed).totalGames).toBe(3);
});

it('reads legacy draws without rewriting them and round-trips both backup formats', async () => {
  const old = { ...review('1. e4 *'), result: 'draw' as const };
  const rows = [old, review('1. e4 1/2-1/2'), ...(['chesscom', 'lichess'] as const).map(source => ({
    ...old, id: source, source,
  }))];
  await db.reviewedGames.bulkPut(rows);
  expect((await db.reviewedGames.get(old.id))?.result).toBe('unknown');
  expect((await db.reviewedGames.where('id').equals(old.id).raw().first())?.result).toBe('draw');
  const backup = await exportAllData();
  expect(JSON.parse(backup).reviewedGames.find((g: ReviewedGame) => g.id === old.id).result).toBe('unknown');
  for (const text of [JSON.stringify({ version: 4, reviewedGames: rows }), backup]) {
    await clearAllLocalData();
    await importAllData(text);
    expect((await db.reviewedGames.bulkGet(rows.map(g => g.id))).map(g => g?.result))
      .toEqual(['unknown', 'draw', 'draw', 'draw']);
  }
});
