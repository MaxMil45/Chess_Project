import { describe, expect, it } from 'vitest';
import type { EngineLine } from '../src/types/chess';
import { Chess } from 'chess.js';
import { analyzeGame, parseGame, takeOver, type ParsedGame, type Stretch } from '../src/features/review/analyzeGame';
import { createWithEngine, type EngineSession, type WithEngine } from '../src/engine/positionSearch';
import type { PoolEngine } from '../src/engine/enginePool';
import { positionCommand, type PositionHistory } from '../src/engine/uci';
import { clearEvalCache } from '../src/db/evalCache';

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
  // The engine really runs here, which takes about 5 s on a busy GitHub machine.
  it.each([['short', PGN], ['long', LONG]])('gives the same grades however many engines share the work (%s game)', async (_, pgn) => {
    const one = await run(pgn, 1);
    expect(one!.every((m) => m.classification)).toBe(true);
    for (const n of [2, 3, 8, 20]) expect(await run(pgn, n)).toEqual(one);
    expect(await run(pgn, 8, { lanes: 1 })).toEqual(one);
  }, 20_000);

  it('reports every move exactly once while it works', async () => {
    const counts: number[] = [];
    await run(LONG, 8, { onProgress: (moves, done) => {
      counts.push(done);
      expect(moves.filter((m) => m.classification)).toHaveLength(done);
    } });
    expect(counts).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it('looks deeper for the shortest mate when a bad move missed one of 4 to 6 moves', async () => {
    const pgn = '[SetUp "1"]\n[FEN "r5k1/pQ4pp/8/2q5/6n1/8/PP4PP/3R3K b - - 0 1"]\n\n1... Qf8 *';
    const line = (depth: number, value: number, type: 'cp' | 'mate', uci: string): EngineLine[] => [{ multipv: 1, depth, score: { type, value }, pv: [uci], uciMove: uci }];
    const depths: number[] = [];
    const engine = (first: number): WithEngine => (_lease, work) => work({
      ready: async () => true,
      search: async (fen, depth) => {
        if (fen.includes(' w ')) return line(depth, 470, 'cp', 'd1e1');
        depths.push(depth);
        return line(depth, depth >= 24 ? first + 1 : first, 'mate', 'g4f2');
      },
    });
    const [move] = (await run(pgn, 1, { withEngine: engine(-5) }))!;
    expect(move.reason).toContain('forced checkmate in 4 moves or fewer');
    expect(depths).toEqual([12, 16, 24]);
    // Short mates are already exact, and very long ones are not worth the wait.
    for (const n of [-3, -7]) {
      depths.length = 0;
      await run(pgn, 1, { withEngine: engine(n) });
      expect(depths).toEqual([12, 16]);
    }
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

  it('passes move history when positions repeat so allowing threefold repetition is graded a blunder', async () => {
    const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
    const seenHistories: (PositionHistory | undefined)[] = [];

    // Simulates Stockfish's repetition awareness on a rook-up endgame (+500 for White):
    // if `history` shows a position has already occurred twice and the side to move can reach it
    // on this turn, that move scores 0.00 (draw by threefold repetition); otherwise White is +500.
    const repetitionAwareSearch: EngineSession['search'] = async (fen, depth, multipv, history) => {
      seenHistories.push(history);
      const board = new Chess(fen);
      const legal = board.moves({ verbose: true });

      const priorCounts = new Map<string, number>();
      if (history && history.moves.length > 0) {
        const replay = new Chess(history.baseFen);
        priorCounts.set(posKey(replay.fen()), 1);
        for (const u of history.moves) {
          replay.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
          const k = posKey(replay.fen());
          priorCounts.set(k, (priorCounts.get(k) ?? 0) + 1);
        }
      }

      const drawMove = legal.find((m) => {
        const next = new Chess(fen);
        next.move(m);
        return (priorCounts.get(posKey(next.fen())) ?? 0) >= 2;
      });

      const lines: EngineLine[] = [];
      if (drawMove && board.turn() === 'b') {
        const uci = `${drawMove.from}${drawMove.to}${drawMove.promotion ?? ''}`;
        lines.push({ multipv: 1, depth, score: { type: 'cp', value: 0 }, pv: [uci], uciMove: uci });
      }
      for (const m of legal) {
        if (lines.length >= multipv) break;
        const uci = `${m.from}${m.to}${m.promotion ?? ''}`;
        if (lines.some((l) => l.uciMove === uci)) continue;
        // Prefer a non-repeating winning move (e.g. Kf1/Rd3) ahead of Rd1 when White is to move.
        lines.push({
          multipv: lines.length + 1,
          depth,
          score: { type: 'cp', value: 500 - lines.length * 10 },
          pv: [uci],
          uciMove: uci,
        });
      }
      return lines;
    };

    // White is up a clean rook (+5) in a quiet endgame and repeats instead of winning:
    // 4. Rd1 allows 4... Ke8, which reaches the starting position for the 3rd time (draw).
    const repPgn = `[SetUp "1"]
[FEN "4k3/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 w - - 0 1"]

1. Rd2 Kf8 2. Rd1 Ke8 3. Rd2 Kf8 4. Rd1 Ke8`;
    const result = await analyzeGame(game(repPgn), {
      depth: 10,
      isCancelled: () => false,
      onProgress: () => {},
      withEngine: (_lease, work) => work({ search: repetitionAwareSearch, ready: async () => true }),
      engines: 1,
    });

    expect(result).not.toBeNull();
    const fourthWhite = result![6]; // 4. Rd1
    const fourthBlack = result![7]; // 4... Ke8 (completes 3-fold draw)
    expect(fourthWhite.san).toBe('Rd1');
    expect(fourthWhite.classification).toBe('blunder');
    expect(fourthWhite.winProbDrop).toBeGreaterThanOrEqual(20);
    expect(fourthBlack.san).toBe('Ke8');
    expect(['best', 'great']).toContain(fourthBlack.classification);

    // Positions before any repetition stay on the fast FEN-only path; positions after a 2nd occurrence carry history.
    expect(seenHistories[0]).toBeUndefined();
    const withHist = seenHistories.find((h) => h && h.moves.length === 7);
    expect(withHist).toEqual({
      baseFen: '4k3/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 w - - 0 1',
      moves: ['d1d2', 'e8f8', 'd2d1', 'f8e8', 'd1d2', 'e8f8', 'd2d1'],
    });
    expect(positionCommand('5k2/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 b - - 7 4', withHist)).toBe(
      'position fen 4k3/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 w - - 0 1 moves d1d2 e8f8 d2d1 f8e8 d1d2 e8f8 d2d1'
    );
  });

  it('scores a direct third-occurrence position as a draw and never poisons the FEN eval cache', async () => {
    await clearEvalCache();
    // White is up a queen and plays directly into a 3rd occurrence of a position.
    const directPgn = `[SetUp "1"]
[FEN "4k3/p4pp1/1p5p/8/8/1P5P/P4PP1/3QK3 b - - 0 1"]

1... Kf8 2. Qd2 Ke8 3. Qd1 Kf8 4. Qd2 Ke8 5. Qd1`;
    const alwaysWinning: EngineSession['search'] = async (fen, depth, multipv) => {
      const m = new Chess(fen).moves({ verbose: true })[0];
      const uci = m ? `${m.from}${m.to}${m.promotion ?? ''}` : '';
      return Array.from({ length: multipv }, (_, i) => ({
        multipv: i + 1,
        depth,
        score: { type: 'cp' as const, value: 900 - i * 10 },
        pv: uci ? [uci] : [],
        uciMove: uci,
      }));
    };
    const res = await analyzeGame(game(directPgn), {
      depth: 10,
      isCancelled: () => false,
      onProgress: () => {},
      withEngine: (_lease, work) => work({ search: alwaysWinning, ready: async () => true }),
      engines: 1,
    });
    const lastMove = res![res!.length - 1]; // 5. Qd1 -> 3rd occurrence of start position
    expect(lastMove.san).toBe('Qd1');
    expect(lastMove.evalAfter).toEqual({ type: 'cp', value: 0 });
    expect(lastMove.classification).toBe('blunder');

    // Verify history-aware searches do not read from or write to the FEN-only eval cache.
    const calls: (string[] | undefined)[] = [];
    const stubEngine: PoolEngine = {
      clear: () => {},
      dispose: () => {},
      search: async (_fen, depth, _multipv, _isCancelled, history) => {
        calls.push(history?.moves);
        const value = history?.moves.length ? 0 : 500;
        return [{ multipv: 1, depth, score: { type: 'cp', value }, pv: ['f8e8'], uciMove: 'f8e8' }];
      },
    };
    const withStub = createWithEngine({
      acquire: async () => stubEngine,
      release: () => {},
    });
    const fen = '5k2/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 b - - 7 4';
    const withHistory = await withStub({}, (e) =>
      e.search(fen, 10, 2, { baseFen: '4k3/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 w - - 0 1', moves: ['d1d2', 'e8f8', 'd2d1'] })
    );
    const withoutHistory = await withStub({}, (e) => e.search(fen, 10, 2));
    expect(withHistory![0].score).toEqual({ type: 'cp', value: 0 });
    expect(withoutHistory![0].score).toEqual({ type: 'cp', value: 500 });
    expect(calls).toHaveLength(2);
  });

  it('judges the next move on the position itself when play goes on after a third repetition', async () => {
    const pgn = `[SetUp "1"]
[FEN "4k3/p4pp1/1p5p/8/8/1P5P/P4PP1/3RK3 b - - 0 1"]

1... Kf8 2. Rd2 Ke8 3. Rd1 Kf8 4. Rd2 Ke8 5. Rd1 Ke7 6. Rd3 Ke6 7. Ke2 Ke5 *`;
    const winning: EngineSession['search'] = async (fen, depth, multipv) =>
      new Chess(fen)
        .moves({ verbose: true })
        .slice(0, multipv)
        .map((m, i) => ({ multipv: i + 1, depth, score: { type: 'cp', value: 500 - i * 10 }, pv: [m.lan], uciMove: m.lan }));
    const result = await analyzeGame(game(pgn), {
      depth: 10,
      isCancelled: () => false,
      onProgress: () => {},
      withEngine: (_lease, work) => work({ search: winning, ready: async () => true }),
      engines: 1,
    });
    const [allowed, next] = [result![7], result![8]];
    expect([allowed.san, allowed.classification]).toEqual(['Rd1', 'blunder']);
    expect(next.san).toBe('Ke7');
    expect(next.classification).not.toBe('blunder');
    expect(next.bestMoveUci).not.toBe('');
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
