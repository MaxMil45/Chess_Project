import { describe, expect, it } from 'vitest';
import type { AnalyzedMove, ReviewedGame } from '../src/types/chess';
import { clockPattern } from '../src/features/review/clockPattern';

interface Turn {
  seconds: number;
  sharpness?: number;
  error?: boolean;
}

function game(id: number, turns: Turn[]): ReviewedGame {
  let clock = 600;
  const moves: AnalyzedMove[] = [];
  for (const { seconds, sharpness, error } of [{ seconds: 5 }, ...turns]) {
    clock += 5 - seconds;
    const ply = moves.length + 1;
    const base = { fenBefore: '', fenAfter: '', phase: 'middlegame' as const };
    moves.push(
      {
        ...base,
        color: 'w',
        ply,
        san: 'e4',
        uci: 'e2e4',
        clockSec: clock,
        sharpness,
        classification: error ? 'mistake' : 'good',
      },
      { ...base, color: 'b', ply: ply + 1, san: 'e5', uci: 'e7e5', clockSec: 1 }
    );
  }
  return {
    id: String(id),
    userColor: 'w',
    white: 'A',
    black: 'B',
    moves,
    source: 'pgn',
    pgn: '[TimeControl "600+5"]',
    result: 'draw',
    playedAt: id,
    depth: 12,
    analyzedAt: id,
  };
}

const trio: Turn[] = [
  { seconds: 2, sharpness: 8 },
  { seconds: 8, sharpness: 8 },
  { seconds: 15, sharpness: 8 },
];

describe('clock patterns', () => {
  it('adds the increment to consecutive own readings, even when the clock goes up', () => {
    const games = Array.from({ length: 10 }, (_, i) => game(i, Array(3).fill(trio).flat()));
    expect(clockPattern(games)).toMatchObject({ median: 8, control: '10+5', pairs: 30, status: 'unclear' });
    expect(clockPattern(games.slice(0, 9))).toEqual({ pairs: 27, status: 'insufficient' });
    expect(clockPattern(games.map((g) => ({ ...g, id: 'same' }))).status).toBe('insufficient');
  });

  it('handles Black in a no-increment game and ignores unrecorded clocks', () => {
    const games = Array.from({ length: 10 }, (_, i) => {
      const g = game(i, Array(3).fill(trio).flat());
      g.pgn = '[TimeControl "600"]';
      g.userColor = 'b';
      for (const m of g.moves) {
        m.color = m.color === 'w' ? 'b' : 'w';
        if (m.color === 'b') m.clockSec! -= 5 * Math.ceil(m.ply / 2);
      }
      return g;
    });
    expect(clockPattern(games)).toMatchObject({ control: '10+0', pairs: 30, status: 'unclear' });
    games[0].moves[2].clockSec = undefined;
    expect(clockPattern(games)).toEqual({ status: 'insufficient', pairs: 29 });
  });

  it('does not mix players, clock formats or distant sharpness bands, and prefers eligible controls', () => {
    const games = Array.from({ length: 10 }, (_, i) => game(i, Array(3).fill(trio).flat()));
    games[0].pgn = '[TimeControl "600+4"]';
    games[1].white = 'C';
    games[2].pgn = '[TimeControl "40/600:60"]';
    games[3].pgn = '';
    for (const m of games[4].moves) if (m.ply % 6 === 3) m.sharpness = 16;
    expect(clockPattern(games)).toEqual({ status: 'insufficient', pairs: 15 });

    // An ineligible control with more raw pairs (only 3 games) must not hide an eligible control.
    const eligible = Array.from({ length: 6 }, (_, i) => game(i, Array(5).fill(trio).flat()));
    const tooFewGames = Array.from({ length: 3 }, (_, i) => {
      const g = game(100 + i, Array(12).fill(trio).flat());
      g.pgn = '[TimeControl "900+10"]';
      return g;
    });
    expect(clockPattern([...tooFewGames, ...eligible])).toMatchObject({ control: '10+5', pairs: 30, status: 'unclear' });
  });

  it('drops book, low clock, gaps in timing, forced moves and recapture positions', () => {
    const games = Array.from({ length: 7 }, (_, i) => game(i, trio));
    games[0].moves[2].classification = 'book';
    games[1].moves[6].clockSec = 59;
    games[2].moves[0].clockSec = undefined;
    games[3].moves[2].sharpness = 0;
    games[4].moves[1].san = 'dxe4';
    games[4].moves[1].uci = 'd5e4';
    games[4].moves[2].san = 'Rxe4';
    games[5].moves[1].san = 'fxe5';
    games[5].moves[2].bestMoveUci = 'd4e5';
    games[6].moves[2].clockSec = 610;
    expect(clockPattern(games)).toEqual({ status: 'insufficient', pairs: 0 });
  });

  it('pairs continuous sharpness values across fixed bands without order bias', () => {
    // Evenly spaced pairing prevents chronological error drift from biasing an imbalanced band.
    const games = Array.from({ length: 10 }, (_, i) =>
      game(i, [
        { seconds: 2, sharpness: 8.1, error: i < 5 },
        { seconds: 2.3, sharpness: 9.4, error: i < 5 },
        { seconds: 2.6, sharpness: 7.2, error: i < 5 },
        { seconds: 8, sharpness: 8.5, error: false },
        { seconds: 15, sharpness: 8.9, error: i < 5 },
        { seconds: 16, sharpness: 9.1, error: i < 5 },
        { seconds: 17, sharpness: 7.4, error: i < 5 },
      ])
    );
    expect(clockPattern(games)).toMatchObject({ pairs: 30, status: 'unclear' });
  });
});

// Realistic continuous sharpness: sharper positions take longer AND cause more errors,
// mistakes bunch into bad-day games, and pace varies across games.
function simulate(effect: 'none' | 'quick' | 'long', numGames = 40, seedInit = 8421) {
  let seed = seedInit >>> 0;
  const rng = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32;
  const randNorm = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, rng()))) * Math.cos(2 * Math.PI * rng());
  const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

  const results = { quick: 0, long: 0, unclear: 0, insufficient: 0 };
  for (let player = 0; player < 500; player++) {
    const rawGames = Array.from({ length: numGames }, () => {
      const nMoves = Math.max(4, Math.round(12 + randNorm() * 3));
      const badDay = rng() < 0.25 ? 1.1 : -0.35;
      const gamePace = randNorm() * 0.25;
      return Array.from({ length: nMoves }, () => {
        const sharpness = Math.min(100, 5 + Math.exp(1.9 + 0.85 * randNorm()));
        const u = Math.log(sharpness / 5) / Math.log(20);
        const seconds = Math.max(0.5, Math.round(Math.exp(2.0 + gamePace + 1.2 * u + randNorm() * 0.72) * 10) / 10);
        return { seconds, sharpness, baseProb: sigmoid(-2.2 + 2.2 * u + badDay) };
      });
    });
    const times = rawGames.flat().map((d) => d.seconds).sort((a, b) => a - b);
    const med = times[Math.floor(times.length / 2)];
    const games = rawGames.map((turns, i) =>
      game(
        i,
        turns.map((t) => {
          let p = t.baseProb;
          if (effect === 'quick' && t.seconds <= med / 2) p = Math.min(0.95, p + 0.2);
          if (effect === 'long' && t.seconds >= med * 1.5) p = Math.min(0.95, p + 0.2);
          return { seconds: t.seconds, sharpness: t.sharpness, error: rng() < p };
        })
      )
    );
    results[clockPattern(games).status]++;
  }
  return results;
}

it('rarely calls a pattern by luck on continuous confounded sharpness and still detects real effects', () => {
  const nulls = simulate('none', 40, 8421);
  expect(nulls.insufficient).toBe(0);
  expect(nulls.quick + nulls.long).toBeLessThan(0.05 * 500);
  expect(simulate('quick', 40, 8422).quick).toBeGreaterThan(300);
  expect(simulate('long', 40, 8423).long).toBeGreaterThan(300);
});
