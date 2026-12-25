/** One run of Quick Check: ask, answer, see it on the board. Questions are checked again before they are shown. */
import { Chess, type Move } from 'chess.js';
import { playMoveSound, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { outcomeOf, tellWin } from '../session/outcome';
import { winFor, type Search } from './engine';
import type { Note } from './match';
import { confirm, type Check, type PickedRun, type Ready } from './quickCheck';
import { trailOf, type Trail } from './trail';

export interface Result {
  ready: Ready;
  right: boolean;
}

export interface QuickState {
  /** 'tap': find the piece at risk. 'win': play the winning move. */
  phase: 'loading' | 'intro' | 'ask' | 'busy' | 'tap' | 'win' | 'done' | 'over' | 'error';
  check: Check | null;
  /** Asked for the second time, after everything else. */
  again: boolean;
  number: number;
  total: number;
  fen: string;
  lastMove: [string, string] | null;
  /** The move in question, while it is only an idea. */
  arrow: [string, string] | null;
  note: Note;
  danger: string[];
  help: string[];
  right: boolean | null;
  /** First answers only. */
  results: Result[];
}

export interface QuickOptions {
  run: PickedRun;
  search: Search;
  paceMs?: number;
  onResult?: (check: Check, right: boolean) => void;
}

/** Stand-ins tried for one question before going on without it. */
const TRIES = 5;
/** The second wrong try shows the answer. */
const MISSES = 2;
const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());
const ends = (uci: string): [string, string] => [uci.slice(0, 2), uci.slice(2, 4)];

export class QuickCheckRun {
  state: QuickState;
  /** Questions the deeper look rejected. */
  rejected = 0;
  private chess = new Chess();
  private listeners = new Set<() => void>();
  private disposed = false;
  private token = 0;
  private ready: Ready | null = null;
  private next_: Promise<Ready | null>;
  private readonly queue: Check[];
  private readonly missed: Ready[] = [];
  private misses = 0;
  private readonly pace: number;

  constructor(private readonly opts: QuickOptions) {
    this.pace = opts.paceMs ?? 700;
    this.queue = [...opts.run.questions];
    this.state = {
      phase: 'loading',
      check: null,
      again: false,
      number: 0,
      total: this.queue.length,
      fen: opts.run.questions[0]?.fen ?? this.chess.fen(),
      lastMove: null,
      arrow: null,
      note: { tone: 'info', text: 'Getting the next position…' },
      danger: [],
      help: [],
      right: null,
      results: [],
    };
    this.next_ = this.prepare();
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): QuickState => this.state;
  trail(): Trail {
    return trailOf(this.chess, this.state.check?.lead);
  }
  dispose(): void {
    this.disposed = true;
  }

  private set(patch: Partial<QuickState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  private async work(job: (stale: () => boolean) => Promise<void>): Promise<void> {
    const token = ++this.token;
    const stale = () => this.disposed || token !== this.token;
    try {
      await job(stale);
    } catch (error) {
      if (stale()) return;
      console.error('Quick Check stopped:', error);
      this.set({ phase: 'error', note: { tone: 'bad', text: 'The chess engine stopped working. Leave and start a new run.' } });
    }
  }

  /** The next question that holds up under a deeper look. Null when there is none left. */
  private prepare(prev?: string): Promise<Ready | null> {
    const cancelled = () => this.disposed;
    const work = (async () => {
      while (this.queue.length > 0) {
        let c: Check | null = this.queue.shift()!;
        for (let i = 0; c && i < TRIES; i++) {
          if (c.game !== prev) {
            const ready = await confirm(c, this.opts.search, cancelled);
            if (ready || this.disposed) return ready;
            this.rejected++;
          }
          c = this.opts.run.spare(c, [prev, this.queue[0]?.game]);
        }
      }
      return null;
    })();
    work.catch(() => {}); // reported when the question is needed
    return work;
  }

  // ───────── a question begins ─────────

  start(): Promise<void> {
    return this.next();
  }

  next(): Promise<void> {
    if (this.state.phase !== 'loading' && this.state.phase !== 'done') return Promise.resolve();
    this.set({ phase: 'loading', arrow: null, danger: [], help: [], right: null, note: { tone: 'info', text: 'Getting the next position…' } });
    return this.work(async (stale) => {
      let ready = this.state.again ? null : await this.next_;
      if (stale()) return;
      let again = false;
      const left = this.queue.length;
      if (ready) {
        this.next_ = this.prepare(ready.check.game);
      } else {
        // Everything has been asked. The ones that went wrong come once more, now without showing the answer.
        const prev = this.state.check?.game;
        const i = Math.max(0, this.missed.findIndex((r) => r.check.game !== prev));
        ready = this.missed.splice(i, 1)[0] ?? null;
        again = true;
      }
      if (!ready) {
        this.set({ phase: 'over', total: this.state.results.length });
        return;
      }
      const c = ready.check;
      this.ready = ready;
      this.misses = 0;
      this.chess = new Chess(c.fen);
      const number = again ? this.state.number : this.state.number + 1;
      const last = c.lead.at(-1)?.uci;
      this.set({
        phase: 'intro',
        check: c,
        again,
        number,
        total: number + left,
        fen: c.fen,
        lastMove: last ? ends(last) : null,
        note: { tone: 'info', text: c.kind === 'safe' ? 'Your move…' : 'Their move…' },
      });
      await wait(this.pace);
      if (stale()) return;
      if (c.kind === 'slip') {
        this.move(c.uci);
        this.set({ phase: 'ask', note: { tone: 'info', text: `They just played ${c.san}. Can you win something?` } });
      } else {
        this.set({ phase: 'ask', arrow: ends(c.uci), note: { tone: 'info', text: `You want to play ${c.san}. Is it safe?` } });
      }
    });
  }

  private move(uci: string): Move | null {
    const mv = tryMoveUci(this.chess, uci);
    if (!mv) return null;
    playMoveSound(mv, this.chess.inCheck());
    this.set({ fen: this.chess.fen(), lastMove: [mv.from, mv.to] });
    return mv;
  }

  // ───────── the answer ─────────

  /** `something`: "Not safe", or "I can win something". */
  answer(something: boolean): void {
    if (this.state.phase !== 'ask' || !this.ready) return;
    const { check: c, story } = this.ready;
    if (c.kind === 'slip') {
      // The same words either way: only the board says whether there is something.
      if (something) this.set({ phase: 'win', note: { tone: 'info', text: 'Show it. Play the move.' } });
      else if (c.trap) void this.finish(false, `There was something: ${story}`);
      else void this.finish(true, `Right, nothing there. ${story}`);
      return;
    }
    if (!something) {
      if (c.trap) void this.finish(false, `${c.san} is not safe. They play ${story}`);
      else void this.finish(true, `Right, it is safe. ${story}`);
    } else if (!c.trap) {
      void this.finish(false, `${c.san} is safe. ${story}`);
    } else {
      this.set({ arrow: null });
      this.move(c.uci);
      this.set({ phase: 'tap', note: { tone: 'good', text: 'Right. Tap what they are after.' } });
    }
  }

  tap(square: string): void {
    if (this.state.phase !== 'tap' || !this.ready) return;
    const { targets, story, line } = this.ready;
    if (targets.includes(square)) {
      this.set({ danger: [square] });
      void this.finish(true, `Yes. They play ${story}`);
    } else if (++this.misses < MISSES) {
      soundFX.playError();
      this.set({ help: [line[0].slice(0, 2)], note: { tone: 'bad', text: 'Not that one. The green piece does it. What can it take or attack?' } });
    } else {
      this.set({ danger: targets.slice(0, 1) });
      void this.finish(false, `It was the red square. They play ${story}`);
    }
  }

  play(from: string, to: string, promotion?: string): Promise<void> {
    const ready = this.ready;
    if (this.state.phase !== 'win' || !ready) return Promise.resolve();
    const { check: c, story, line, reply } = ready;
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fen = this.chess.fen();
    const mv = this.move(uci);
    if (!mv) return Promise.resolve();
    if (c.trap && uci === line[0]) return this.finish(true, `Yes! ${story}`, line.slice(1));
    this.set({ phase: 'busy', help: [], note: { tone: 'info', text: 'Checking…' } });
    return this.work(async (stale) => {
      const theirs = (await this.opts.search(this.chess.fen(), 13, 1, stale))?.[0];
      if (stale()) return;
      if (!theirs) throw new Error('No analysis');
      const pv = [uci, ...theirs.pv].slice(0, 8);
      const close = winFor(reply, c.color) - winFor(theirs, c.color) < 10;
      const own = this.chess.isCheckmate() || (close && outcomeOf(fen, pv));
      if (own) {
        await this.finish(true, `Yes, that wins something. ${tellWin(fen, pv)}`, own === true ? [] : pv.slice(1, own.plies));
        return;
      }
      soundFX.playError();
      const back = theirs.pv[0] ? tryMoveUci(new Chess(this.chess.fen()), theirs.pv[0]) : null;
      const why = `${mv.san} wins nothing${back ? `: they have ${back.san}` : ''}.`;
      this.set({ note: { tone: 'bad', text: why } });
      await wait(this.pace);
      if (stale()) return;
      if (back) this.move(theirs.pv[0]);
      if (!c.trap) {
        await this.finish(false, `${why} There was nothing to win here.`, []);
        return;
      }
      await wait(this.pace * 2);
      if (stale()) return;
      if (back) this.chess.undo();
      this.chess.undo();
      this.set({ fen, lastMove: ends(c.uci) });
      if (++this.misses < MISSES) {
        this.set({ phase: 'win', help: [line[0].slice(0, 2)], note: { tone: 'bad', text: `${why} Try the piece on the green square.` } });
      } else {
        await this.finish(false, `${why} The win was ${story}`);
      }
    });
  }

  /** `line`: what to show on the board from here. The next question can already be opened meanwhile. */
  private finish(right: boolean, text: string, line?: string[]): Promise<void> {
    const ready = this.ready!;
    const { check: c } = ready;
    if (right) soundFX.playSuccess();
    else soundFX.playError();
    if (!this.state.again) {
      this.opts.onResult?.(c, right);
      if (!right) this.missed.push(ready);
      this.set({ results: [...this.state.results, { ready, right }] });
    }
    this.set({ phase: 'done', right, help: [], note: { tone: right ? 'good' : 'bad', text } });
    return this.work(async (stale) => {
      const moves = line ?? [...(this.chess.history().length === 0 ? [c.uci] : []), ...ready.line];
      for (const uci of moves) {
        await wait(this.pace * 1.3);
        if (stale()) return;
        // The red square belongs to the position before their move.
        this.set({ arrow: null, danger: [] });
        if (!this.move(uci)) return;
      }
    });
  }

  get isLast(): boolean {
    return this.missed.length === 0 && this.state.number >= this.state.total;
  }
}
