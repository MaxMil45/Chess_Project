import { describe, expect, it } from 'vitest';
import type { EngineLine } from '../src/types/chess';
import { Chess } from 'chess.js';
import { analyzeGame, parseGame, takeOver, type ParsedGame, type Stretch } from '../src/features/review/analyzeGame';
import type { EngineSession, WithEngine } from '../src/engine/positionSearch';

const PGN = `1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5 Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2 Nf3#`;
const LONG = `1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. Bg5 Be7 5. e3 O-O 6. Nf3 h6 7. Bh4 b6 8. cxd5 Nxd5 9. Bxe7 Qxe7 10. Nxd5 exd5
11. Rc1 Be6 12. Qa4 c5 13. Qa3 Rc8 14. Bb5 a6 15. dxc5 bxc5 16. O-O Ra7 17. Be2 Nd7 18. Nd4 Qf8 19. Nxe6 fxe6 20. e4 d4`;

/** Scores depend only on the position, so any split of the work must produce the same grades. */
const seen: string[] = [];
const search: EngineSession['search'] = async (fen, depth, multipv) => {
  seen.push(`${fen}@${depth}`);
  await new Promise((r) => setTimeout(r, fen.length % 3));
  const moves = new Chess(fen).moves({ verbose: true });
  let h = 7;
  for (const c of fen) h = (h * 31 + c.charCodeAt(0)) % 9973;
  return moves.slice(0, multipv).map((m, i): EngineLine => {
    const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
    return { multipv: i + 1, depth, score: { type: 'cp', value: (h % 700) - 350 - i * 20 }, pv: [uci], uciMove: uci };
  });
};
const free: WithEngine = (_lease, work) => work({ search, ready: async () => true });
const game = (pgn: string) => parseGame(pgn) as ParsedGame;
const run = (pgn: string, engines: number, extra: Partial<Parameters<typeof analyzeGame>[1]> = {}) =>
  analyzeGame(game(pgn), { depth: 12, isCancelled: () => false, onProgress: () => {}, withEngine: free, engines, ...extra });

describe('analyzeGame', () => {
  it('gives the same grades however many engines share the work', async () => {
    for (const pgn of [PGN, LONG]) {
      const one = await run(pgn, 1);
      expect(one!.every((m) => m.classification)).toBe(true);
      for (const n of [2, 3, 8, 20]) expect(await run(pgn, n)).toEqual(one);
      expect(await run(pgn, 8, { lanes: 1 })).toEqual(one);
    }
  });

  it('reports every move exactly once while it works', async () => {
    const counts: number[] = [];
    await run(LONG, 8, { onProgress: (moves, done) => {
      counts.push(done);
      expect(moves.filter((m) => m.classification)).toHaveLength(done);
    } });
    expect(counts).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it('stops when cancelled', async () => {
    let done = 0;
    expect(await run(LONG, 4, { onProgress: () => done++, isCancelled: () => done >= 5 })).toBeNull();
    expect(done).toBeLessThan(12);
  });

  it('finishes even if the helping lanes never get an engine', async () => {
    let first = true;
    const oneOnly: WithEngine = (_lease, work) => {
      const mine = first;
      first = false;
      return work({ search, ready: () => (mine ? Promise.resolve(true) : new Promise(() => {})) });
    };
    expect(await run(PGN, 4, { lanes: 1, withEngine: oneOnly })).toHaveLength(14);
  });

  it('passes on an engine failure', async () => {
    const broken: WithEngine = (_lease, work) => work({ search: () => Promise.reject(new Error('crashed')), ready: async () => true });
    await expect(run(LONG, 4, { withEngine: broken })).rejects.toThrow('crashed');
  });
});

describe('takeOver', () => {
  it('moves the back half of the longest stretch without losing or repeating a move', () => {
    const all: Stretch[] = [{ next: 0, to: 9 }, { next: 9, to: 14 }, { next: 20, to: 20 }];
    expect(takeOver(all, all[2])).toBe(true);
    expect(all).toEqual([{ next: 0, to: 5 }, { next: 9, to: 14 }, { next: 5, to: 9 }]);
  });

  it('leaves a stretch alone when too little is left to share', () => {
    const all: Stretch[] = [{ next: 3, to: 4 }, { next: 8, to: 8 }];
    expect(takeOver(all, all[1])).toBe(false);
  });
});
