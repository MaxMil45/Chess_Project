import type { Color, EngineLine } from '../types/chess';
import { startEngineWorker } from './engineWorker';
import { assertSafeFen, parseInfoLine, positionCommand, sortedLines, type PositionHistory } from './uci';

/** One engine, held by one piece of work at a time. Tests supply their own. */
export interface PoolEngine {
  /** Resolves to null when `isCancelled` turned true before the search finished. */
  search(
    fen: string,
    depth: number,
    multipv: number,
    isCancelled?: () => boolean,
    history?: PositionHistory
  ): Promise<EngineLine[] | null>;
  /** Forgets everything learned so far, so the next result depends only on what follows. */
  clear(): void;
  dispose(): void;
}

export interface Lease {
  /** Lower runs first. */
  priority?: number;
  isCancelled?: () => boolean;
}

interface Waiting {
  lease: Lease;
  resolve: (engine: PoolEngine | null) => void;
  reject: (error: unknown) => void;
}

/** A single-threaded Stockfish worker. */
class WorkerEngine implements PoolEngine {
  private multipv = 1;
  private fail: ((error: unknown) => void) | null = null;

  constructor(private readonly worker: Worker) {
    worker.onerror = (e) => this.fail?.(e);
  }

  clear(): void {
    this.worker.postMessage('ucinewgame');
  }

  search(
    fen: string,
    depth: number,
    multipv: number,
    isCancelled?: () => boolean,
    history?: PositionHistory
  ): Promise<EngineLine[] | null> {
    const safeFen = assertSafeFen(fen);
    const cmd = positionCommand(safeFen, history);
    const turn: Color = safeFen.split(' ')[1] === 'b' ? 'b' : 'w';
    const last = new Map<number, EngineLine>();
    let stopped = false;
    return new Promise((resolve, reject) => {
      this.fail = reject;
      this.worker.onmessage = (event: MessageEvent<string>) => {
        const line = String(event.data ?? '');
        if (line.startsWith('info ')) {
          if (!stopped && isCancelled?.()) {
            stopped = true;
            this.worker.postMessage('stop');
          }
          const parsed = parseInfoLine(line, turn);
          if (parsed) last.set(parsed.multipv, parsed);
        } else if (line.startsWith('bestmove')) {
          this.worker.onmessage = null;
          this.fail = null;
          resolve(stopped ? null : sortedLines(last));
        }
      };
      if (multipv !== this.multipv) {
        this.worker.postMessage(`setoption name MultiPV value ${multipv}`);
        this.multipv = multipv;
      }
      this.worker.postMessage(cmd);
      this.worker.postMessage(`go depth ${depth}`);
    });
  }

  dispose(): void {
    this.worker.terminate();
  }
}

/**
 * How many engines this device can run side by side without the page itself suffering. Each needs about
 * 150 MB while it runs, so a device with little memory gets fewer.
 */
export function poolSize(
  cores = globalThis.navigator?.hardwareConcurrency ?? 2,
  memoryGb = (globalThis.navigator as { deviceMemory?: number } | undefined)?.deviceMemory ?? 8
): number {
  return Math.max(1, Math.min(12, Math.floor(memoryGb * 1.5), cores <= 4 ? cores - 1 : Math.round(cores * 0.6)));
}

/** One game gains nothing from more engines than this: its slowest searches set the pace by then. */
export const ENGINES_PER_GAME = 8;

/** Engines are closed after this long without work, which gives their memory back. */
const IDLE_MS = 20_000;

/**
 * Lends out several single-threaded engines. Separate engines need no shared memory, so this works
 * without the COOP/COEP headers a multi-threaded Stockfish would need.
 */
export class EnginePool {
  private readonly idle: PoolEngine[] = [];
  private readonly queue: Waiting[] = [];
  /** Engines running or starting. */
  private live = 0;
  private starting = 0;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly create: () => Promise<PoolEngine>,
    readonly size: number,
    private readonly idleMs = IDLE_MS
  ) {}

  /** Starts engines ahead of the first request. */
  async warm(count = ENGINES_PER_GAME): Promise<void> {
    const wanted = Math.min(count, this.size) - this.live;
    await Promise.all(Array.from({ length: Math.max(0, wanted) }, () => this.addEngine()));
  }

  /** Waits for a free engine. Null if the work was cancelled before one came free. */
  acquire(lease: Lease = {}): Promise<PoolEngine | null> {
    return new Promise((resolve, reject) => {
      const rank = (w: Waiting) => w.lease.priority ?? 0;
      const mine: Waiting = { lease, resolve, reject };
      // Insert behind everything of the same or higher urgency.
      let at = this.queue.length;
      while (at > 0 && rank(this.queue[at - 1]) > rank(mine)) at--;
      this.queue.splice(at, 0, mine);
      this.pump();
    });
  }

  /** Hands an engine back. A broken one is closed and replaced on demand. */
  release(engine: PoolEngine, broken = false): void {
    if (broken) {
      engine.dispose();
      this.live--;
    } else {
      this.idle.push(engine);
    }
    this.pump();
  }

  private pump(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    while (this.queue.length > 0) {
      if (this.queue[0].lease.isCancelled?.()) {
        this.queue.shift()!.resolve(null);
        continue;
      }
      const engine = this.idle.pop();
      if (!engine) break;
      this.queue.shift()!.resolve(engine);
    }
    const missing = Math.min(this.size - this.live, this.queue.length - this.starting);
    for (let i = 0; i < missing; i++) void this.addEngine();
    if (this.queue.length === 0 && this.idle.length === this.live && this.live > 0) {
      this.idleTimer = setTimeout(() => this.shrink(), this.idleMs);
    }
  }

  private async addEngine(): Promise<void> {
    this.live++;
    this.starting++;
    try {
      this.idle.push(await this.create());
      this.starting--;
    } catch (error) {
      this.live--;
      this.starting--;
      // Without a single engine the waiting work can never run.
      if (this.live === 0) for (const w of this.queue.splice(0)) w.reject(error);
      return;
    }
    this.pump();
  }

  private shrink(): void {
    this.idleTimer = null;
    this.live -= this.idle.length;
    for (const engine of this.idle.splice(0)) engine.dispose();
  }
}

export const enginePool = new EnginePool(async () => new WorkerEngine(await startEngineWorker()), poolSize());
