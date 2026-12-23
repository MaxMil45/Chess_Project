import Dexie, { type EntityTable } from 'dexie';
import type { EngineLine } from '../types/chess';

/**
 * Finished engine searches, so no position is searched twice at the same settings: not in another game,
 * another tab or on another visit. It lives in its own database because it can always be rebuilt.
 * Losing or clearing it never touches saved progress, and backups leave it out.
 */
interface CachedSearch {
  key: string;
  at: number;
  lines: EngineLine[];
}

class EvalCacheDB extends Dexie {
  searches!: EntityTable<CachedSearch, 'key'>;
  constructor() {
    super('KnightForgeEvalCache');
    this.version(1).stores({ searches: 'key, at' });
  }
}

/** Roughly 300 bytes each, so the cache stays below about 10 MB. */
const MAX_ROWS = 30_000;
const PV_PLIES = 10;
const WRITE_DELAY_MS = 400;

let store: EvalCacheDB | null = null;
let broken = false;
const table = () => (store ??= new EvalCacheDB()).searches;

const memory = new Map<string, EngineLine[]>();
let toRead: Map<string, ((lines: EngineLine[] | null) => void)[]> | null = null;
let toWrite: CachedSearch[] = [];
let writeTimer: ReturnType<typeof setTimeout> | null = null;

/** The move number never changes an evaluation; the fifty-move counter can, so it stays in the key. */
export function searchKey(fen: string, depth: number, multipv: number): string {
  return `${__STOCKFISH_VERSION__}|${depth}|${multipv}|${fen.trim().split(/\s+/).slice(0, 5).join(' ')}`;
}

/** Cached result, or null. Lookups made in the same tick share one database read. */
export function readCached(key: string): Promise<EngineLine[] | null> {
  const hit = memory.get(key);
  if (hit) return Promise.resolve(hit);
  if (broken) return Promise.resolve(null);
  return new Promise((resolve) => {
    if (!toRead) {
      toRead = new Map();
      queueMicrotask(() => {
        const batch = toRead!;
        toRead = null;
        const keys = [...batch.keys()];
        table()
          .bulkGet(keys)
          .catch(() => {
            broken = true; // storage blocked: the engine still works, just without a memory
            return [] as undefined[];
          })
          .then((rows) => {
            keys.forEach((k, i) => {
              const lines = rows[i]?.lines ?? null;
              if (lines) memory.set(k, lines);
              for (const done of batch.get(k)!) done(lines);
            });
          });
      });
    }
    const waiting = toRead.get(key);
    if (waiting) waiting.push(resolve);
    else toRead.set(key, [resolve]);
  });
}

export function writeCached(key: string, lines: EngineLine[]): void {
  if (lines.length === 0) return;
  const compact = lines.map((l) => ({ ...l, pv: l.pv.slice(0, PV_PLIES) }));
  memory.set(key, compact);
  if (broken) return;
  toWrite.push({ key, at: Date.now(), lines: compact });
  writeTimer ??= setTimeout(() => void flushCache(), WRITE_DELAY_MS);
}

export async function flushCache(): Promise<void> {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = null;
  const rows = toWrite;
  toWrite = [];
  if (rows.length === 0) return;
  try {
    await table().bulkPut(rows);
    const extra = (await table().count()) - MAX_ROWS;
    // Drop a tenth at a time so this does not run on every write.
    if (extra > 0) await table().orderBy('at').limit(extra + MAX_ROWS / 10).delete();
  } catch {
    broken = true;
  }
}

/** Part of "Reset All Data". */
export async function clearEvalCache(): Promise<void> {
  memory.clear();
  toWrite = [];
  await table().clear().catch(() => {});
}

/** Test helper: forget what is held in memory. */
export function dropCacheMemory(): void {
  memory.clear();
}
