import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineLine } from '../src/types/chess';
import { EnginePool, poolSize, type PoolEngine } from '../src/engine/enginePool';
import { createWithEngine } from '../src/engine/positionSearch';
import { dropCacheMemory, flushCache, readCached, searchKey, writeCached } from '../src/db/evalCache';
import { parseInfoLine } from '../src/engine/uci';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const line = (value: number): EngineLine => ({ multipv: 1, depth: 12, score: { type: 'cp', value }, pv: ['e2e4', 'e7e5'], uciMove: 'e2e4' });
const tick = () => new Promise((r) => setTimeout(r, 0));

const fakeEngine = (log: string[] = []): PoolEngine => ({
  search: async (fen, depth) => {
    log.push(`${fen}@${depth}`);
    return [line(20)];
  },
  clear: () => log.push('clear'),
  dispose: () => log.push('dispose'),
});

describe('engine pool', () => {
  it('matches the number of engines to the device', () => {
    expect(poolSize(1, 8)).toBe(1);
    expect(poolSize(4, 8)).toBe(3);
    expect(poolSize(8, 8)).toBe(5);
    expect(poolSize(64, 32)).toBe(12);
    expect(poolSize(8, 2)).toBe(3);
    expect(poolSize(8, 0.5)).toBe(1);
  });

  it('never starts more engines than allowed and serves urgent work first', async () => {
    const create = vi.fn(async () => fakeEngine());
    const pool = new EnginePool(create, 2);
    const a = (await pool.acquire())!;
    await pool.acquire();
    const order: string[] = [];
    const late = pool.acquire({ priority: 5 }).then((e) => (order.push('late'), pool.release(e!)));
    const soon = pool.acquire({ priority: 1 }).then((e) => (order.push('soon'), pool.release(e!)));
    await tick();
    expect(create).toHaveBeenCalledTimes(2);
    pool.release(a);
    await Promise.all([late, soon]);
    expect(order).toEqual(['soon', 'late']);
  });

  it('drops cancelled work and replaces a broken engine', async () => {
    const create = vi.fn(async () => fakeEngine());
    const pool = new EnginePool(create, 1);
    const first = (await pool.acquire())!;
    const cancelled = pool.acquire({ isCancelled: () => true });
    const next = pool.acquire();
    pool.release(first, true);
    expect(await cancelled).toBeNull();
    expect(await next).not.toBeNull();
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('reports a start-up failure instead of waiting forever', async () => {
    const pool = new EnginePool(() => Promise.reject(new Error('no engine')), 2);
    await expect(pool.acquire()).rejects.toThrow('no engine');
  });

  it('closes idle engines to give their memory back', async () => {
    const log: string[] = [];
    const pool = new EnginePool(async () => fakeEngine(log), 1, 5);
    pool.release((await pool.acquire())!);
    await new Promise((r) => setTimeout(r, 30));
    expect(log).toContain('dispose');
    expect(await pool.acquire()).not.toBeNull();
  });
});

describe('search cache', () => {
  beforeEach(() => dropCacheMemory());

  it('ignores the move number but not depth, line count or the fifty-move counter', () => {
    const k = searchKey(START, 12, 2);
    expect(searchKey(START.replace(/ 1$/, ' 9'), 12, 2)).toBe(k);
    expect(searchKey(START, 16, 2)).not.toBe(k);
    expect(searchKey(START, 12, 3)).not.toBe(k);
    expect(searchKey(START.replace(' 0 1', ' 7 1'), 12, 2)).not.toBe(k);
  });

  it('survives a reload', async () => {
    writeCached('k1', [line(33)]);
    await flushCache();
    dropCacheMemory();
    expect(await readCached('k1')).toEqual([line(33)]);
    expect(await readCached('missing')).toBeNull();
  });

  it('searches a position once, and starts each session from a clean engine', async () => {
    const log: string[] = [];
    const withEngine = createWithEngine(new EnginePool(async () => fakeEngine(log), 1));
    const fen = START.replace(' 0 1', ' 3 1');
    await withEngine({}, async (e) => {
      await e.search(fen, 12, 2);
      await e.search(fen, 12, 2);
    });
    expect(log).toEqual(['clear', `${fen}@12`]);
    await withEngine({}, (e) => e.search(fen, 12, 2));
    expect(log).toHaveLength(2);
  });

  it('does not remember a cancelled search', async () => {
    const engine = { ...fakeEngine(), search: async () => null };
    const withEngine = createWithEngine(new EnginePool(async () => engine, 1));
    const fen = START.replace(' 0 1', ' 4 1');
    expect(await withEngine({}, (e) => e.search(fen, 12, 2))).toBeNull();
    expect(await readCached(searchKey(fen, 12, 2))).toBeNull();
  });
});

describe('UCI parsing', () => {
  it('reports scores from White’s side and skips bound lines', () => {
    const info = 'info depth 12 seldepth 18 multipv 2 score cp 35 nodes 1 nps 1 pv e7e5 g1f3';
    expect(parseInfoLine(info, 'b')).toEqual({ multipv: 2, depth: 12, score: { type: 'cp', value: -35 }, pv: ['e7e5', 'g1f3'], uciMove: 'e7e5' });
    expect(parseInfoLine(info.replace('cp 35', 'mate -2'), 'w')?.score).toEqual({ type: 'mate', value: -2 });
    expect(parseInfoLine(info.replace(' nodes', ' lowerbound nodes'), 'w')).toBeNull();
    expect(parseInfoLine('info string hello', 'w')).toBeNull();
  });
});
