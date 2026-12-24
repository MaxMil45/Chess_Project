/** Plays one endgame to the end against best defence. A move that lets the goal slip is answered, then taken back. */
import { Chess } from 'chess.js';
import type { EngineLine } from '../../types/chess';
import { playMoveSound, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { balance, matesFor, winFor, type Search } from './engine';
import type { EndgameTask, Goal } from './endgames';
import type { Note } from './match';
import { trailOf, type Trail } from './trail';

/** Endgames are simple to search but need to be seen further ahead. */
const DEPTH = 15;
/** Win chance lost that lets the goal slip. */
const SLIP = 12;
export const HOLD_MOVES = 12;

export interface EndgameState {
  phase: 'intro' | 'you' | 'checking' | 'bot' | 'over' | 'error';
  fen: string;
  lastMove: [string, string] | null;
  note: Note;
  goal: Goal;
  /** Green squares. */
  help: string[];
  moves: number;
  slips: number;
  /** 0 none, 1 told how, 2 shown the piece, 3 shown the move. For the current move. */
  hint: number;
  /** The player was shown a piece or a move at some point. */
  shown: boolean;
  /** Moves to a forced mate, when one is in sight. */
  mateIn: number | null;
  result: { won: boolean; text: string; stars: number } | null;
}

export interface EndgameOptions {
  task: EndgameTask;
  search: Search;
  paceMs?: number;
  /** Good enough to stop: this many moves with the win still in hand. */
  enough?: number;
  onDone?: (stars: number) => void;
}

const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export class EndgameRun {
  state: EndgameState;
  private chess: Chess;
  private listeners = new Set<() => void>();
  private disposed = false;
  private token = 0;
  private best: EngineLine | null = null;
  private banned = new Set<string>();
  private readonly pace: number;
  /** Being this far ahead from the start means the mate itself is the exercise. */
  private readonly mustMate: boolean;

  constructor(readonly opts: EndgameOptions) {
    const { task } = opts;
    this.pace = opts.paceMs ?? 600;
    this.chess = new Chess(task.fen);
    this.mustMate = balance(this.chess, task.color) >= 8 || this.loneKing();
    this.state = {
      phase: 'intro',
      fen: task.lead[0]?.fenBefore ?? task.fen,
      lastMove: null,
      note: { tone: 'info', text: task.own ? 'Your real game. Watch how you got here…' : 'Here is the position…' },
      goal: task.goal,
      help: [],
      moves: 0,
      slips: 0,
      hint: 0,
      shown: false,
      mateIn: null,
      result: null,
    };
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): EndgameState => this.state;
  trail(): Trail {
    return trailOf(this.chess, this.opts.task.lead);
  }

  private set(patch: Partial<EndgameState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
  }

  private async work(job: (stale: () => boolean) => Promise<void>): Promise<void> {
    const token = ++this.token;
    const stale = () => this.disposed || token !== this.token;
    try {
      await job(stale);
    } catch (error) {
      if (stale()) return;
      console.error('Endgame stopped:', error);
      this.set({ phase: 'error', note: { tone: 'bad', text: 'The chess engine stopped working. Leave and start again.' } });
    }
  }

  private loneKing(): boolean {
    const board = this.chess.fen().split(' ')[0];
    return !(this.opts.task.color === 'w' ? /[pnbrq]/ : /[PNBRQ]/).test(board);
  }

  private async look(stale: () => boolean): Promise<EngineLine | null> {
    const lines = await this.opts.search(this.chess.fen(), DEPTH, 1, stale);
    if (stale()) return null;
    if (!lines?.[0]) throw new Error('No analysis');
    return lines[0];
  }

  start(): Promise<void> {
    const { lead, fen, color } = this.opts.task;
    return this.work(async (stale) => {
      for (let i = 0; i < lead.length; i++) {
        await wait(this.pace);
        if (stale()) return;
        const { uci } = lead[i];
        this.set({ fen: lead[i + 1]?.fenBefore ?? fen, lastMove: [uci.slice(0, 2), uci.slice(2, 4)] });
      }
      const line = await this.look(stale);
      if (!line) return;
      // The deeper look has the last word on what can still be achieved.
      const goal: Goal = this.opts.task.own ? (winFor(line, color) >= 62 ? 'win' : 'hold') : this.opts.task.goal;
      this.set({ goal });
      this.yourTurn(line, { tone: 'info', text: goal === 'win' ? 'You can win this. Your move.' : `Hold on for a draw: ${HOLD_MOVES} safe moves. Your move.` });
    });
  }

  private yourTurn(best: EngineLine, note: Note): void {
    this.best = best;
    this.set({
      phase: 'you',
      note,
      help: [],
      hint: 0,
      mateIn: matesFor(best, this.opts.task.color) ? Math.abs(best.score.value) : null,
    });
  }

  play(from: string, to: string, promotion?: string): Promise<void> {
    const best = this.best;
    if (this.state.phase !== 'you' || !best) return Promise.resolve();
    const { color } = this.opts.task;
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fenBefore = this.chess.fen();
    if (this.banned.has(uci)) {
      this.set({ note: { tone: 'bad', text: `${uciToSan(fenBefore, uci)} lets it slip. Find another move.` } });
      return Promise.resolve();
    }
    const mv = tryMoveUci(this.chess, uci);
    if (!mv) return Promise.resolve();
    playMoveSound(mv, this.chess.inCheck());
    this.set({ phase: 'checking', fen: this.chess.fen(), lastMove: [from, to], help: [], note: { tone: 'info', text: 'Checking…' } });

    return this.work(async (stale) => {
      if (this.chess.isCheckmate()) {
        this.set({ moves: this.state.moves + 1 });
        this.finish(true, 'Checkmate!');
        return;
      }
      const reply = await this.look(stale);
      if (!reply) return;
      const before = winFor(best, color);
      const after = winFor(reply, color);
      const lost = before - after >= SLIP || (this.state.goal === 'win' && before >= 62 && after < 62);
      if (lost) {
        await this.takeBack(uci, mv.san, reply, after, stale);
        return;
      }
      this.banned.clear();
      this.set({ moves: this.state.moves + 1 });
      if (this.finishIfDrawn()) return;
      await this.answer(reply, stale);
    });
  }

  private async takeBack(uci: string, san: string, reply: EngineLine, after: number, stale: () => boolean): Promise<void> {
    soundFX.playError();
    const stalemate = this.chess.isStalemate();
    const back = reply.uciMove ? uciToSan(this.chess.fen(), reply.uciMove) : null;
    const what =
      this.state.goal === 'win' ? (after >= 35 ? 'lets the win slip' : 'turns a win into a loss') : 'loses';
    const text = stalemate
      ? `${san} is stalemate: they have no legal move, so it would be a draw.`
      : `${san} ${what}.${back ? ` They answer ${back}.` : ''}`;
    this.set({ slips: this.state.slips + 1, note: { tone: 'bad', text } });
    await wait(this.pace * 1.5);
    if (stale()) return;
    // Seeing the answer on the board says more than its name.
    const shown = new Chess(this.chess.fen());
    const mv = back ? tryMoveUci(shown, reply.uciMove) : null;
    if (mv) {
      this.set({ fen: shown.fen(), lastMove: [mv.from, mv.to] });
      await wait(this.pace * 2.5);
      if (stale()) return;
    }
    this.chess.undo();
    this.banned.add(uci);
    const last = this.trail().steps.at(-1)?.uci;
    this.set({
      phase: 'you',
      fen: this.chess.fen(),
      lastMove: last ? [last.slice(0, 2), last.slice(2, 4)] : null,
      note: { tone: 'bad', text: `${text} Try again.` },
    });
  }

  private async answer(reply: EngineLine, stale: () => boolean): Promise<void> {
    const { color } = this.opts.task;
    this.set({ phase: 'bot', note: { tone: 'info', text: 'Good. Their turn…' } });
    await wait(this.pace);
    if (stale()) return;
    const mv = tryMoveUci(this.chess, reply.uciMove);
    if (!mv) throw new Error('Illegal reply');
    playMoveSound(mv, this.chess.inCheck());
    this.set({ fen: this.chess.fen(), lastMove: [mv.from, mv.to] });
    if (this.finishIfDrawn()) return;
    const line = await this.look(stale);
    if (!line) return;
    if (this.state.goal === 'hold' && this.state.moves >= HOLD_MOVES) {
      this.finish(true, winFor(line, color) >= 62 ? 'You held, and now you are even better!' : 'You held it! They agree to a draw.');
      return;
    }
    const ahead = balance(this.chess, color);
    // Once it is this clear, playing on teaches nothing new. The mates have lessons of their own.
    const decided = ahead >= 5 && (this.loneKing() || winFor(line, color) >= 97);
    if (!this.mustMate && decided) {
      this.finish(true, 'They resign. You won!');
      return;
    }
    if (this.opts.enough && this.state.goal === 'win' && this.state.moves >= this.opts.enough && winFor(line, color) >= 75) {
      this.finish(true, `${this.state.moves} good moves and you are still winning. That is how you keep a win.`);
      return;
    }
    const mate = matesFor(line, color) ? Math.abs(line.score.value) : null;
    const rest = HOLD_MOVES - this.state.moves;
    this.yourTurn(line, {
      tone: 'info',
      text:
        this.state.goal === 'hold'
          ? `They played ${mv.san}. ${rest} more safe move${rest === 1 ? '' : 's'}.`
          : this.onlyRepeated()
            ? `They played ${mv.san}. This position keeps coming back, and in a real game that is a draw. Try a new plan.`
            : `They played ${mv.san}. ${mate === 1 ? 'You have checkmate now. Find it!' : 'Still winning.'}`,
    });
  }

  /** Going round in circles while winning earns a warning, not the end of the lesson. */
  private onlyRepeated(): boolean {
    const c = this.chess;
    return this.state.goal === 'win' && c.isThreefoldRepetition() && !c.isDrawByFiftyMoves() && !c.isStalemate() && !c.isInsufficientMaterial();
  }

  private finishIfDrawn(): boolean {
    const c = this.chess;
    if (!c.isGameOver() || this.onlyRepeated()) return false;
    if (c.isCheckmate()) {
      this.finish(c.turn() !== this.opts.task.color, 'Checkmate.');
      return true;
    }
    const held = this.state.goal === 'hold';
    const why = c.isStalemate()
      ? 'stalemate'
      : c.isInsufficientMaterial()
        ? 'not enough pieces left'
        : c.isThreefoldRepetition()
          ? 'the same position three times'
          : 'fifty moves each without progress';
    this.finish(held, held ? `You held it! Draw: ${why}.` : `Draw: ${why}. You were winning, so try to make progress with every move.`);
    return true;
  }

  private finish(won: boolean, text: string): void {
    const stars = won ? Math.max(1, 3 - (this.state.slips > 0 ? 1 : 0) - (this.state.shown ? 1 : 0)) : 0;
    if (won) soundFX.playSuccess();
    this.set({ phase: 'over', help: [], mateIn: null, result: { won, text, stars }, note: { tone: won ? 'good' : 'bad', text } });
    this.opts.onDone?.(stars);
  }

  /** First how to go about it, then the piece, then where it goes. The player still makes the move. */
  hint(): void {
    if (this.state.phase !== 'you' || !this.best) return;
    const { uciMove } = this.best;
    const hint = Math.min(3, this.state.hint + 1);
    this.set({
      hint,
      shown: this.state.shown || hint >= 2,
      help: hint >= 3 ? [uciMove.slice(0, 2), uciMove.slice(2, 4)] : hint === 2 ? [uciMove.slice(0, 2)] : [],
      note: {
        tone: 'info',
        text: hint === 1 ? this.opts.task.how : hint === 2 ? 'Use the piece on the green square.' : 'Move it to the other green square.',
      },
    });
  }

}
