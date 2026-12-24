import type { EngineLine } from '../types/chess';
import { readCached, searchKey, writeCached } from '../db/evalCache';
import { enginePool, type EnginePool, type Lease, type PoolEngine } from './enginePool';
import type { PositionHistory } from './uci';

/** An engine as the grader sees it. Neighbouring positions searched in one session help each other. */
export interface EngineSession {
  /** Best lines for the side to move, or null when cancelled. */
  search(fen: string, depth: number, multipv: number, history?: PositionHistory): Promise<EngineLine[] | null>;
  /** Waits until an engine is actually held. False when cancelled first. */
  ready(): Promise<boolean>;
}

export type WithEngine = <T>(lease: Lease, work: (session: EngineSession) => Promise<T>) => Promise<T>;

/**
 * Runs `work` with an engine of its own that starts from a clean slate. Positions already searched on
 * this device come from the cache, and an engine is only taken once one is really needed.
 */
export function createWithEngine(pool: Pick<EnginePool, 'acquire' | 'release'>): WithEngine {
  return async (lease, work) => {
    let engine: PoolEngine | null = null;
    let broken = false;
    const hold = async (): Promise<PoolEngine | null> => {
      if (!engine) {
        engine = await pool.acquire(lease);
        engine?.clear();
      }
      return engine;
    };
    const session: EngineSession = {
      ready: async () => (await hold()) !== null,
      async search(fen, depth, multipv, history) {
        const useCache = !history || history.moves.length === 0;
        const key = useCache ? searchKey(fen, depth, multipv) : null;
        if (key) {
          const known = await readCached(key);
          if (known) return known;
        }
        if (lease.isCancelled?.()) return null;
        const held = await hold();
        if (!held) return null;
        try {
          const lines = await held.search(fen, depth, multipv, lease.isCancelled, history);
          if (lines && key) writeCached(key, lines);
          return lines;
        } catch (error) {
          broken = true;
          throw error;
        }
      },
    };
    try {
      return await work(session);
    } finally {
      if (engine) pool.release(engine, broken);
    }
  };
}

export const withEngine = createWithEngine(enginePool);
