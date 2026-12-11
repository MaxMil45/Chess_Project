import type { BotStyle, Color, EngineLine, EvalScore } from '../types/chess';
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
  /** `go` commands sent whose `bestmove` hasn't arrived yet. A cancelled search still emits one. */
  private searchesInFlight = 0;
  private lastLimitStrength = false;
  private lastElo = 3000;
  private lastMultiPV = 1;

  public async init(): Promise<void> {
    if (this.ready) return;
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = new Promise<void>((resolve, reject) => {
      try {
        const workerUrl = new URL(
          `${import.meta.env.BASE_URL}stockfish/${__STOCKFISH_VERSION__}/stockfish-19-lite-single.js`,
          window.location.origin
        );
        const worker = new Worker(workerUrl);
        this.worker = worker;

        let uciOk = false;

        worker.onmessage = (event: MessageEvent<string>) => {
          const line = String(event.data ?? '').trim();
          if (!line) return;

          if (!uciOk && line === 'uciok') {
            uciOk = true;
            worker.postMessage('setoption name Hash value 32');
            worker.postMessage('isready');
            return;
          }

          if (!this.ready && line === 'readyok') {
            this.ready = true;
            resolve();
            return;
          }

          this.handleEngineLine(line);
        };

        worker.onerror = (err) => {
          console.error('Stockfish worker error:', err);
          if (!this.ready) reject(err);
        };

        worker.postMessage('uci');
      } catch (err) {
        reject(err);
      }
    });

    // If startup fails, forget the failed attempt so the next call can retry
    // instead of re-returning the same rejected promise forever.
    this.readyPromise.catch(() => {
      this.worker?.terminate();
      this.worker = null;
      this.readyPromise = null;
    });

    return this.readyPromise;
  }

  public isReady(): boolean {
    return this.ready;
  }

  public stop(): void {
    if (this.currentJob) {
      this.currentJob.cancelled = true;
      const job = this.currentJob;
      this.currentJob = null;
      this.worker?.postMessage('stop');
      const lines = this.sortedLines(job.linesMap);
      job.resolve({ bestMove: lines[0]?.uciMove ?? null, lines });
    }
  }

  private sortedLines(map: Map<number, EngineLine>): EngineLine[] {
    return Array.from(map.values()).sort((a, b) => a.multipv - b.multipv);
  }

  private handleEngineLine(line: string): void {
    // UCI is strictly sequential: if more than one search is in flight, everything
    // up to the next `bestmove` belongs to a cancelled search and must be discarded.
    // Otherwise a stale `bestmove` would resolve the *next* job with empty lines.
    if (line.startsWith('bestmove ')) {
      this.searchesInFlight = Math.max(0, this.searchesInFlight - 1);
      if (this.searchesInFlight > 0) return;
    } else if (this.searchesInFlight > 1) {
      return;
    }

    const job = this.currentJob;
    if (!job || job.cancelled) return;

    if (line.startsWith('info ')) {
      const parsed = this.parseInfoLine(line, job.turn);
      if (parsed) {
        job.linesMap.set(parsed.multipv, parsed);
        job.onUpdate?.(this.sortedLines(job.linesMap));
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const match = line.match(/^bestmove\s+(\S+)/);
      const bestMove = match && match[1] !== '(none)' ? match[1] : null;
      const lines = this.sortedLines(job.linesMap);
      this.currentJob = null;
      job.resolve({ bestMove, lines });
    }
  }

  private parseInfoLine(line: string, turn: Color): EngineLine | null {
    // Skip upperbound/lowerbound partial lines
    if (line.includes(' upperbound ') || line.includes(' lowerbound ')) return null;
    const pvIdx = line.indexOf(' pv ');
    if (pvIdx === -1) return null;

    const depthMatch = line.match(/\bdepth\s+(\d+)/);
    const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
    const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
    if (!depthMatch || !scoreMatch) return null;

    const depth = parseInt(depthMatch[1], 10);
    const multipv = multipvMatch ? parseInt(multipvMatch[1], 10) : 1;
    const scoreType = scoreMatch[1] as 'cp' | 'mate';
    let scoreVal = parseInt(scoreMatch[2], 10);

    // Stockfish reports scores from side-to-move's perspective -> normalize to White!
    if (turn === 'b') {
      scoreVal = -scoreVal;
    }

    const score: EvalScore = { type: scoreType, value: scoreVal };
    const pv = line
      .slice(pvIdx + 4)
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    if (pv.length === 0) return null;

    return {
      multipv,
      depth,
      score,
      pv,
      uciMove: pv[0],
    };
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
    await this.init();
    this.stop();

    const turn: Color = req.fen.split(' ')[1] === 'b' ? 'b' : 'w';
    const multipv = req.multipv ?? 3;

    // Everything from here to `go` is synchronous so concurrent callers can't interleave
    // and overwrite each other's job (which left one promise unresolved forever).
    this.configureOptions({ multipv, limitStrength: false });

    return new Promise<AnalysisResult>((resolve) => {
      const job: PendingJob = {
        id: ++this.jobCounter,
        fen: req.fen,
        turn,
        multipv,
        linesMap: new Map(),
        onUpdate: req.onUpdate,
        resolve,
        cancelled: false,
      };
      this.currentJob = job;

      this.worker!.postMessage(`position fen ${req.fen}`);
      this.searchesInFlight++;
      if (req.movetimeMs) {
        this.worker!.postMessage(`go movetime ${req.movetimeMs}`);
      } else {
        this.worker!.postMessage(`go depth ${req.depth ?? 14}`);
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
    await this.init();
    this.stop();

    const { fen, elo, style, movetimeMs = 450 } = params;
    const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w';

    if (style === 'standard') {
      this.configureOptions({ multipv: 1, limitStrength: true, elo });
      return new Promise((resolve) => {
        const job: PendingJob = {
          id: ++this.jobCounter,
          fen,
          turn,
          multipv: 1,
          linesMap: new Map(),
          resolve: (res) => resolve({ move: res.bestMove, lines: res.lines }),
          cancelled: false,
        };
        this.currentJob = job;
        this.worker!.postMessage(`position fen ${fen}`);
        this.searchesInFlight++;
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
