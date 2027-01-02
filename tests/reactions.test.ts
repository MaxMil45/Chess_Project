import { describe, it, expect } from 'vitest';
import { Chess } from 'chess.js';
import {
  scenarios,
  makeRound,
  keepHistory,
  soundMove,
  logs,
  reactionKey,
} from '../src/features/middlegame/reactions';
import { importLocalProgress } from '../src/db/localProgress';
import { transfer } from '../src/features/session/transfer';
import type { ReviewedGame, EngineLine } from '../src/types/chess';

describe('What changed?', () => {
  it('provides three legal alternatives per position, with a playable example', () => {
    for (const group of scenarios) {
      expect(new Set(group.map((r) => r.reply.lan)).size).toBe(3);
      for (const r of group) {
        const game = new Chess(group[0].start);
        expect(game.move(r.reply).after).toBe(r.example.before);
        expect(game.move(r.example).after).toBe(r.example.after);
      }
    }
  });
  it('keeps two quiet replies and gives extra practice on a missed response', () => {
    const round = makeRound([{ at: 1, ids: [], missed: ['Hit back'], reads: 4, sound: 4 }]);
    expect(new Set(round.map((s) => s.start)).size).toBe(5);
    expect(round.filter((s) => s.call === 'Carry on')).toHaveLength(2);
    expect(round.filter((s) => s.call === 'Hit back')).toHaveLength(2);
  });
  it('accepts a sound alternative and evaluates both colours correctly', () => {
    const line = (value: number): EngineLine => ({
      score: { type: 'cp', value },
      pv: [],
      depth: 12,
      multipv: 1,
      uciMove: '',
    });
    expect(soundMove(scenarios[0][0].example, line(30), line(10))).toBe(true);
    expect(soundMove(scenarios[0][0].example, line(30), line(-240))).toBe(false);
    expect(soundMove(scenarios[4][0].example, line(-30), line(240))).toBe(false);
  });
  it('preserves the start date across backups and history trimming', () => {
    const list = Array.from({ length: 120 }, (_, i) => ({ at: i + 1, ids: [], missed: [], sound: 3, reads: 2 }));
    expect(keepHistory(list)[0].at).toBe(1);
    localStorage.removeItem(reactionKey);
    importLocalProgress({ [reactionKey]: JSON.stringify(list) });
    expect(logs()).toHaveLength(100);
    expect(logs()[0].at).toBe(1);
    expect(logs().at(-1)?.at).toBe(120);
    localStorage.removeItem(reactionKey);
  });
  it('ignores malformed saved round logs without breaking history reads', () => {
    localStorage.setItem(reactionKey, JSON.stringify([{ at: 'bad', ids: [], missed: [] }, { at: NaN, ids: [], missed: [] }, null, { at: 42, ids: ['0-0'], missed: [] }]));
    expect(logs()).toEqual([{ at: 42, ids: ['0-0'], missed: [] }]);
    localStorage.setItem(reactionKey, '{"not":"an array"}');
    expect(logs()).toEqual([]);
    localStorage.setItem(reactionKey, '{broken');
    expect(logs()).toEqual([]);
    localStorage.removeItem(reactionKey);
  });
});

const makeGame = (time: number): ReviewedGame => {
  const game = new Chess();
  const moves = 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 d6'.split(' ').map((san, i) => {
    const m = game.move(san);
    return {
      ply: i + 1,
      san,
      color: m.color,
      fenBefore: m.before,
      fenAfter: m.after,
      uci: m.lan,
      clockSec: 600 - i * 2,
      phase: 'middlegame' as const,
      winProbDrop: i === 8 ? 25 : 0,
      classification: i === 8 ? ('blunder' as const) : ('good' as const),
    };
  });
  return {
    moves,
    pgn: '[TimeControl "600"]',
    result: 'loss',
    userColor: 'w',
    playedAt: time,
    analyzedAt: 999,
    id: String(time),
    depth: 12,
    source: 'chesscom',
    white: 'Me',
    black: 'Them',
    timeClass: 'rapid',
  };
};
describe('real game transfer', () => {
  it('uses when games were played, caps windows and excludes bots and other speeds', () => {
    const t = transfer(
      [
        ...Array.from({ length: 85 }, (_, i) => makeGame(i + 1)),
        { ...makeGame(100), black: 'Stockfish 19' },
        { ...makeGame(99), timeClass: 'blitz' },
      ],
      46,
      { '85': { rating: 4, lastPracticedAt: 99 } },
    );
    expect(t.latest?.id).toBe('85');
    expect(t.before.games).toBe(40);
    expect(t.after.games).toBe(40);
    expect(t.after.confidence).toBe(4);
    expect(t.after.big).toBe(1);
    expect(t.after.rushed).toBe(40);
  });
  it('keeps missing clock and phase data out of denominators', () => {
    const g = makeGame(10);
    g.pgn = '';
    g.moves.forEach((m) => delete m.phase);
    const t = transfer([g], Infinity, {});
    expect(t.before.middle).toBeNull();
    expect(t.before.timed).toBe(0);
    expect(t.after.big).toBeNull();
  });
});
