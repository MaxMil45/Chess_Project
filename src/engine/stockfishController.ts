import { terminalLines } from './terminal';
import type { BotStyle, Color, EngineLine } from '../types/chess';
import { readCached, searchKey, writeCached } from '../db/evalCache';
import { startEngineWorker } from './engineWorker';
import { assertSafeFen, parseInfoLine, sortedLines } from './uci';
import { evalToPlayerWinPercent } from './moveClassifier';

export interface AnalysisRequest {
  fen: string;
  depth?: number;
  movetimeMs?: number;
  multipv?: number;
  onUpdate?: (lines: EngineLine[]) => void;
}

export interface AnalysisResult {
  bestMove: string | null;
  lines: EngineLine[];
}

interface PendingJob {
  id: number;
  fen: string;
  turn: Color;
  multipv: number;
  linesMap: Map<number, EngineLine>;
  onUpdate?: (lines: EngineLine[]) => void;
  resolve: (result: AnalysisResult) => void;
  cancelled: boolean;
  /** Where a finished search is remembered. */
  cacheKey?: string;
}

/**
 * Clean, deterministic UCI controller wrapping Stockfish 19 Lite WASM in a Web Worker.
 * Handles sequential job cancellation, MultiPV parsing, White-normalized scores,
 * and Elo/Skill limiting with zero external servers.
 */
class StockfishController {
  private worker: Worker | null = null;
  private ready = false;
  private readyPromise: Promise<void> | null = null;
  private currentJob: PendingJob | null = null;
  private jobCounter = 0;
  /** Monotonic token bumped on every new request or stop() so superseded awaits exit cleanly. */
  private requestSeq = 0;
  /** True from sending `go` until Stockfish emits `bestmove` or `readyok`. */
  private engineBusy = false;
  private waitingReady = false;
  private readyWaiters: Array<() => void> = [];
  private lastLimitStrength = false;
  private lastElo: number | null = null;
  private lastMultiPV = 1;

  public async init(): Promise<void> {
    if (this.ready && this.worker) return;
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = startEngineWorker().then((worker) => {
      this.worker = worker;
      this.ready = true;
      worker.onmessage = (event: MessageEvent<string>) => {
        const line = String(event.data ?? '').trim();
        if (line) this.handleEngineLine(line);
      };
      worker.onerror = (err) => {
        console.error('Stockfish worker error:', err);
        this.resetWorkerState();
      };
    });

    // If startup fails, forget the failed attempt so the next call can retry
    // instead of re-returning the same rejected promise forever.
    this.readyPromise.catch(() => {
      this.resetWorkerState();
    });

    return this.readyPromise;
  }

  private resetWorkerState(): void {
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.readyPromise = null;
    this.engineBusy = false;
    this.waitingReady = false;
    this.lastLimitStrength = false;
    this.lastElo = null;
    this.lastMultiPV = 1;

    if (this.currentJob) {
      const job = this.currentJob;
      job.cancelled = true;
      this.currentJob = null;
      const lines = sortedLines(job.linesMap);
      job.resolve({ bestMove: lines[0]?.uciMove ?? null, lines });
    }

    if (this.readyWaiters.length > 0) {
      const waiters = this.readyWaiters;
      this.readyWaiters = [];
      for (const fn of waiters) fn();
    }
  }

  public isReady(): boolean {
    return this.ready;
  }

  private cancelCurrentJob(): void {
    if (this.currentJob) {
      this.currentJob.cancelled = true;
      const job = this.currentJob;
      this.currentJob = null;
      this.worker?.postMessage('stop');
      const lines = sortedLines(job.linesMap);
      job.resolve({ bestMove: lines[0]?.uciMove ?? null, lines });
    } else if (this.engineBusy) {
      this.worker?.postMessage('stop');
    }
  }

  public stop(): void {
    this.requestSeq++;
    this.cancelCurrentJob();
  }

  /**
   * Synchronizes with UCI `isready` -> `readyok` whenever a prior search was active or cancelled.
   * Ensures `setoption`, `position`, and `go` are never sent while Stockfish is still stopping,
   * eliminating stale `bestmove` / dropped-`go` deadlocks on subsequent loads.
   */
  private waitUntilIdle(): Promise<void> {
    if (!this.worker || (!this.engineBusy && !this.waitingReady)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.readyWaiters.push(resolve);
      if (!this.waitingReady) {
        this.waitingReady = true;
        this.worker?.postMessage('stop');
        this.worker?.postMessage('isready');
      }
    });
  }

  private handleEngineLine(line: string): void {
    if (line === 'readyok') {
      this.waitingReady = false;
      if (!this.currentJob) this.engineBusy = false;
      if (this.readyWaiters.length > 0) {
        const waiters = this.readyWaiters;
        this.readyWaiters = [];
        for (const fn of waiters) fn();
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const job = this.currentJob;
      this.currentJob = null;
      this.engineBusy = false;
      if (!job || job.cancelled) return;
      const match = line.match(/^bestmove\s+(\S+)/);
      const bestMove = match && match[1] !== '(none)' ? match[1] : null;
      const lines = sortedLines(job.linesMap);
      if (job.cacheKey) writeCached(job.cacheKey, lines);
      job.resolve({ bestMove, lines });
      return;
    }

    const job = this.currentJob;
    if (!job || job.cancelled) return;

    if (line.startsWith('info ')) {
      const parsed = parseInfoLine(line, job.turn);
      if (parsed) {
        job.linesMap.set(parsed.multipv, parsed);
        job.onUpdate?.(sortedLines(job.linesMap));
      }
    }
  }

  private configureOptions(opts: {
    multipv: number;
    limitStrength: boolean;
    elo?: number;
  }): void {
    if (!this.worker) return;
    if (opts.multipv !== this.lastMultiPV) {
      this.worker.postMessage(`setoption name MultiPV value ${opts.multipv}`);
      this.lastMultiPV = opts.multipv;
    }
    if (opts.limitStrength !== this.lastLimitStrength) {
      this.worker.postMessage(
        `setoption name UCI_LimitStrength value ${opts.limitStrength ? 'true' : 'false'}`
      );
      this.lastLimitStrength = opts.limitStrength;
    }
    if (opts.limitStrength && opts.elo !== undefined) {
      const clamped = Math.max(1320, Math.min(3190, Math.round(opts.elo)));
      if (clamped !== this.lastElo) {
        this.worker.postMessage(`setoption name UCI_Elo value ${clamped}`);
        this.lastElo = clamped;
      }
    }
  }

  /**
   * Full-strength MultiPV analysis of any FEN.
   */
  public async analyze(req: AnalysisRequest): Promise<AnalysisResult> {
    const seq = ++this.requestSeq;
    const finished = terminalLines(req.fen);
    if (finished) {
      this.cancelCurrentJob();
      return { bestMove: null, lines: finished };
    }
    const depth = req.depth ?? 14;
    const multipv = req.multipv ?? 3;
    // A timed search depends on the device, so only fixed-depth results are worth remembering.
    const cacheKey = req.movetimeMs ? undefined : searchKey(req.fen, depth, multipv);
    // Starting the engine and looking the position up do not wait for each other.
    if (cacheKey && !this.ready) this.init().catch(() => {});
    const known = cacheKey ? await readCached(cacheKey) : null;
    if (seq !== this.requestSeq) return { bestMove: null, lines: [] };
    if (known) {
      this.cancelCurrentJob();
      req.onUpdate?.(known);
      return { bestMove: known[0]?.uciMove ?? null, lines: known };
    }
    await this.init();
    if (seq !== this.requestSeq) return { bestMove: null, lines: [] };

    this.cancelCurrentJob();
    await this.waitUntilIdle();
    if (seq !== this.requestSeq || !this.worker) return { bestMove: null, lines: [] };

    const safeFen = assertSafeFen(req.fen);
    const turn: Color = safeFen.split(' ')[1] === 'b' ? 'b' : 'w';
    this.configureOptions({ multipv, limitStrength: false });

    return new Promise<AnalysisResult>((resolve) => {
      const job: PendingJob = {
        id: ++this.jobCounter,
        fen: safeFen,
        turn,
        multipv,
        linesMap: new Map(),
        onUpdate: req.onUpdate,
        resolve,
        cancelled: false,
        cacheKey,
      };
      this.currentJob = job;
      this.engineBusy = true;

      this.worker!.postMessage(`position fen ${safeFen}`);
      if (req.movetimeMs) {
        this.worker!.postMessage(`go movetime ${req.movetimeMs}`);
      } else {
        this.worker!.postMessage(`go depth ${depth}`);
      }
    });
  }

  /**
   * Picks a bot move using either:
   * - 'standard': Stockfish native UCI_Elo strength limiter
   * - 'swindler': Practical Swindler (MultiPV) — stays competitive within an Elo-scaled
   *   tolerance band while choosing lines that create maximum practical tension/complication
   *   (or avoids passive simplifications when behind).
   * - 'grinder': Solid endgame/positional accuracy with minimal risk.
   */
  public async getBotMove(params: {
    fen: string;
    elo: number;
    style: BotStyle;
    movetimeMs?: number;
  }): Promise<{ move: string | null; lines: EngineLine[]; swindleReason?: string }> {
    const { fen, elo, style, movetimeMs = 450 } = params;
    const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w';

    if (style === 'standard') {
      // Stockfish's native UCI_Elo bottoms out at 1320. For beginner levels (600-1319),
      // run a fast MultiPV search and pick a realistic human-like candidate within an
      // Elo-scaled inaccuracy band so new players get a beatable, instructive sparring partner.
      if (elo < 1320) {
        const clamped = Math.max(500, Math.min(1319, elo));
        const res = await this.analyze({
          fen,
          multipv: 6,
          depth: clamped < 850 ? 6 : 8,
        });
        if (res.lines.length === 0) {
          return { move: res.bestMove, lines: [] };
        }
        if (res.lines.length === 1) {
          return { move: res.lines[0].uciMove, lines: res.lines };
        }

        const norm = (1320 - clamped) / 720; // ~1.0 at 600 Elo, ~0.0 at 1320 Elo
        const inaccuracyProb = Math.min(0.65, Math.max(0.12, 0.14 + norm * 0.48));
        const maxDrop = 5 + norm * 22; // ~27% max drop at 600, ~5% near 1320

        const bestWin = evalToPlayerWinPercent(res.lines[0].score, turn);
        const softer = res.lines.slice(1).filter((ln) => {
          const w = evalToPlayerWinPercent(ln.score, turn);
          return bestWin - w <= maxDrop;
        });

        if (softer.length > 0 && Math.random() < inaccuracyProb) {
          // Bias toward moderate slips rather than always picking the worst line
          const idx = Math.min(softer.length - 1, Math.floor(Math.pow(Math.random(), 1.35) * softer.length));
          return { move: softer[idx].uciMove, lines: res.lines };
        }
        return { move: res.lines[0].uciMove, lines: res.lines };
      }

      const seq = ++this.requestSeq;
      await this.init();
      if (seq !== this.requestSeq) return { move: null, lines: [] };

      this.cancelCurrentJob();
      await this.waitUntilIdle();
      if (seq !== this.requestSeq || !this.worker) return { move: null, lines: [] };

      const safeFen = assertSafeFen(fen);
      this.configureOptions({ multipv: 1, limitStrength: true, elo });
      return new Promise((resolve) => {
        const job: PendingJob = {
          id: ++this.jobCounter,
          fen: safeFen,
          turn,
          multipv: 1,
          linesMap: new Map(),
          resolve: (res) => resolve({ move: res.bestMove, lines: res.lines }),
          cancelled: false,
        };
        this.currentJob = job;
        this.engineBusy = true;
        this.worker!.postMessage(`position fen ${safeFen}`);
        this.worker!.postMessage(`go movetime ${movetimeMs}`);
      });
    }

    // Swindler or Grinder: use MultiPV = 5 at full strength, then select deterministically
    const res = await this.analyze({
      fen,
      multipv: 5,
      depth: elo >= 1900 ? 13 : 11,
    });

    if (res.lines.length === 0) {
      return { move: res.bestMove, lines: [] };
    }

    const bestWin = evalToPlayerWinPercent(res.lines[0].score, turn);

    if (style === 'grinder') {
      // Grinder prefers top 1-2 ultra-solid moves
      return { move: res.lines[0].uciMove, lines: res.lines };
    }

    // Practical Swindler:
    // Allow a small Elo-based tolerance band (e.g., 1950 Elo allows <= 3.5% win drop; 1600 allows <= 7%)
    const maxAllowedDrop = Math.max(2.0, Math.min(9.0, (2200 - elo) / 80));
    const candidates = res.lines.filter((ln) => {
      const w = evalToPlayerWinPercent(ln.score, turn);
      return bestWin - w <= maxAllowedDrop;
    });

    if (candidates.length <= 1) {
      return {
        move: res.lines[0].uciMove,
        lines: res.lines,
        swindleReason: 'Forced critical reply',
      };
    }

    // Heuristic practical-difficulty score (zero AI):
    // Favor forcing moves (captures/promotions/long tactical PVs) and non-trivial lines
    // when choosing among near-equal candidates, keeping maximum tension on the board.
    let chosen = candidates[0];
    let bestScore = -Infinity;
    let reason = 'Maximum practical tension';

    for (const c of candidates) {
      const winPct = evalToPlayerWinPercent(c.score, turn);
      const pvLen = c.pv.length;
      const isPromo = c.uciMove.length === 5;
      // Favor slightly sharper lines (longer forcing PV / active forward advances) without giving away big eval
      const fromRank = parseInt(c.uciMove[1], 10);
      const toRank = parseInt(c.uciMove[3], 10);
      const forwardPush = turn === 'w' ? toRank - fromRank : fromRank - toRank;

      const practicalScore =
        winPct * 1.4 +
        Math.min(pvLen, 10) * 0.45 +
        (isPromo ? 3 : 0) +
        (forwardPush > 0 ? forwardPush * 0.35 : 0);

      if (practicalScore > bestScore) {
        bestScore = practicalScore;
        chosen = c;
        reason =
          chosen.multipv === 1
            ? 'Best high-pressure continuation'
            : `Practical Swindle (line #${chosen.multipv}, keeps sharp counterplay)`;
      }
    }

    return {
      move: chosen.uciMove,
      lines: res.lines,
      swindleReason: reason,
    };
  }
}

export const stockfishEngine = new StockfishController();
