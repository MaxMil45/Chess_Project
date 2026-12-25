/** One position to solve: find the win (or the safe move), play it out, and see why when it goes wrong. */
import { Chess } from 'chess.js';
import type { Color, EngineLine } from '../../types/chess';
import { explainConsequences } from '../../analysis/consequences';
import { playMoveSound, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { isSafeDrop, judgeMove, winFor, type Search } from '../arcade/engine';
import type { Note } from '../arcade/match';
import { outcomeOf, tellWin } from './outcome';

export interface SolveTask {
  color: Color;
  fen: string;
  lead: { fenBefore: string; san: string; uci: string }[];
  /** Your moves and their replies, starting with yours. */
  line: string[];
  /** 'win': something can be won. 'safe': the point is not to lose anything. */
  goal: 'win' | 'safe';
  /** The whole answer in words, shown at the end. */
  story: string;
  /** First hint: what there is to win. */
  prize?: string;
}

export interface SolveState {
  phase: 'intro' | 'you' | 'busy' | 'done' | 'error';
  fen: string;
  lastMove: [string, string] | null;
  note: Note;
  help: string[];
  danger: string[];
  misses: number;
  /** Set at the end. */
  solved: boolean | null;
}

export interface SolveOptions {
  task: SolveTask;
  search: Search;
  paceMs?: number;
  onDone?: (solved: boolean) => void;
  ask?: string;
}

const DEPTH = 13;
/** Two wrong tries get help; the third shows the answer. */
const TRIES = 3;
const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());
const ends = (uci: string): [string, string] => [uci.slice(0, 2), uci.slice(2, 4)];

/** Longer explanations need more than their first sentence to make sense. */
const SHORT = 130;

/**
 * What the move leaves behind, in one sentence: more pushes the buttons off a phone screen. Only when the engine's reply really goes there:
 * a weakness that nobody uses is not why the move was wrong. Says nothing about the better move.
 */
export function reasonAgainst(fen: string, uci: string, replyPv: string[]): string | null {
  const theirs = [replyPv[0], replyPv[2]].filter(Boolean);
  const { risks } = explainConsequences({ fen, playedUci: uci, replyPv });
  const risk = risks.find((r) => r.text.length <= SHORT && theirs.some((m) => r.arrows.some(([from, to]) => m === `${from}${to}`)));
  return risk ? `${uciToSan(fen, uci)}: ${risk.text.split('. ')[0].replace(/\.?$/, '.')}` : null;
}

export class SolveRun {
  state: SolveState;
  private chess: Chess;
  private listeners = new Set<() => void>();
  private disposed = false;
  private reported = false;
  /** How much of the line has been played. */
  private at = 0;
  private before = new Map<string, EngineLine>();
  private readonly pace: number;

  constructor(readonly opts: SolveOptions) {
    const { task } = opts;
    this.pace = opts.paceMs ?? 550;
    this.chess = new Chess(task.fen);
    this.state = {
      phase: 'intro',
      fen: task.lead[0]?.fenBefore ?? task.fen,
      lastMove: null,
      note: { tone: 'info', text: 'Watch how it got here…' },
      help: [],
      danger: [],
      misses: 0,
      solved: null,
    };
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): SolveState => this.state;
  dispose(): void {
    this.disposed = true;
  }
  private set(patch: Partial<SolveState>): void {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  async start(): Promise<void> {
    const { lead, fen } = this.opts.task;
    for (let i = 0; i < lead.length; i++) {
      await wait(this.pace);
      if (this.disposed) return;
      this.set({ fen: lead[i + 1]?.fenBefore ?? fen, lastMove: ends(lead[i].uci) });
    }
    this.set({ phase: 'you', fen, note: { tone: 'info', text: this.opts.ask ?? 'Your move. What would you play?' } });
  }

  async play(from: string, to: string, promotion?: string): Promise<void> {
    if (this.state.phase !== 'you') return;
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fen = this.chess.fen();
    const mv = tryMoveUci(this.chess, uci);
    if (!mv) return;
    playMoveSound(mv, this.chess.inCheck());
    this.set({ phase: 'busy', fen: this.chess.fen(), lastMove: [from, to], help: [], danger: [], note: { tone: 'info', text: 'Checking…' } });
    try {
      if (uci === this.opts.task.line[this.at] || this.chess.isCheckmate()) await this.right(fen, mv.san);
      else await this.other(fen, uci, mv.san);
    } catch (error) {
      if (this.disposed) return;
      console.error('Position stopped:', error);
      this.set({ phase: 'error', note: { tone: 'bad', text: 'The chess engine stopped working. Skip this one.' } });
    }
  }

  private async right(fen: string, san: string): Promise<void> {
    const { line, goal } = this.opts.task;
    this.at++;
    if (this.at >= line.length || this.chess.isCheckmate()) {
      this.finish(goal === 'safe' ? `${san} keeps everything safe.` : this.opts.task.story);
      return;
    }
    this.set({ note: { tone: 'good', text: 'Yes! Keep going…' } });
    await wait(this.pace);
    if (this.disposed) return;
    const reply = tryMoveUci(this.chess, line[this.at]);
    if (!reply || this.at + 1 >= line.length) {
      this.finish(this.opts.task.story);
      return;
    }
    this.at++;
    playMoveSound(reply, this.chess.inCheck());
    this.set({ phase: 'you', fen: this.chess.fen(), lastMove: [reply.from, reply.to], note: { tone: 'good', text: `${san}, and they answer ${reply.san}. What now?` } });
  }

  /** Not the move we had in mind. It may still be good. */
  private async other(fen: string, uci: string, san: string): Promise<void> {
    const cancelled = () => this.disposed;
    const best = this.before.get(fen) ?? (await this.opts.search(fen, DEPTH, 1, cancelled))?.[0];
    const reply = (await this.opts.search(this.chess.fen(), DEPTH, 1, cancelled))?.[0];
    if (this.disposed) return;
    if (!best || !reply) throw new Error('No analysis');
    this.before.set(fen, best);
    const { color, goal, line } = this.opts.task;
    const drop = winFor(best, color) - winFor(reply, color);
    const own = outcomeOf(fen, [uci, ...reply.pv]);
    // A win has to win something. Shuffling around in a won position does not count.
    const good = goal === 'safe' ? isSafeDrop(drop) : drop < 10 && Boolean(own);
    if (good) {
      this.finish(goal === 'safe' ? `${san} is safe too.` : `${san} wins too. The other way: ${this.opts.task.story}`);
      return;
    }
    await this.wrong(fen, uci, san, reply, winFor(best, color), line[this.at]);
  }

  private async wrong(fen: string, uci: string, san: string, reply: EngineLine, bestWin: number, answer: string): Promise<void> {
    soundFX.playError();
    const { goal } = this.opts.task;
    const misses = this.state.misses + 1;
    const punished = judgeMove(fen, uci, bestWin, reply).clear;
    const reason = goal === 'safe' || punished ? reasonAgainst(fen, uci, reply.pv) : null;
    const why = punished
      ? reason
        ? `${reason} They play ${tellWin(this.chess.fen(), reply.pv, 'they') || `${uciToSan(this.chess.fen(), reply.uciMove)}.`}`
        : `${san} loses something. They play ${tellWin(this.chess.fen(), reply.pv, 'they') || uciToSan(this.chess.fen(), reply.uciMove)}`
      : goal === 'safe'
        ? reason ?? `${san} gives up too much.`
        : `${san} is playable, but there is more here.`;
    this.set({ misses, note: { tone: 'bad', text: why } });
    await wait(this.pace * 1.5);
    if (this.disposed) return;
    if (punished) {
      // Seeing the punishment says more than reading it.
      const shown = new Chess(this.chess.fen());
      const mv = tryMoveUci(shown, reply.uciMove);
      if (mv) {
        this.set({ fen: shown.fen(), lastMove: [mv.from, mv.to], danger: [mv.to] });
        await wait(this.pace * 3);
        if (this.disposed) return;
      }
    }
    this.chess.undo();
    if (misses >= TRIES) {
      await this.show();
      return;
    }
    const prize = this.at === 0 ? this.opts.task.prize : undefined;
    const hint =
      misses === 1
        ? prize
          ? `You can ${prize}.`
          : goal === 'win'
            ? 'Look at every check and every capture.'
            : 'What does their last move attack?'
        : 'Use the piece on the green square.';
    this.set({
      phase: 'you',
      fen,
      lastMove: this.lastMove(),
      danger: [],
      help: misses >= 2 ? [answer.slice(0, 2)] : [],
      note: { tone: 'bad', text: `${why} ${hint}` },
    });
  }

  private lastMove(): [string, string] | null {
    const own = this.chess.history({ verbose: true }).at(-1);
    if (own) return [own.from, own.to];
    const uci = this.opts.task.lead.at(-1)?.uci;
    return uci ? ends(uci) : null;
  }

  /** Plays the rest of the answer on the board. */
  async show(): Promise<void> {
    if (this.disposed || this.state.phase === 'done') return;
    const { line } = this.opts.task;
    this.set({ phase: 'busy', fen: this.chess.fen(), lastMove: this.lastMove(), danger: [], help: [], note: { tone: 'info', text: 'Watch this…' } });
    // Record the miss before the animation so skipping or closing mid-line cannot drop it.
    this.report(false);
    for (; this.at < line.length; this.at++) {
      await wait(this.pace * 1.6);
      if (this.disposed) return;
      const mv = tryMoveUci(this.chess, line[this.at]);
      if (!mv) break;
      playMoveSound(mv, this.chess.inCheck());
      this.set({ fen: this.chess.fen(), lastMove: [mv.from, mv.to] });
    }
    this.end(false, `${this.opts.task.story} You will see this one again.`);
  }

  private finish(text: string): void {
    soundFX.playSuccess();
    this.end(this.state.misses === 0, text);
  }

  private report(solved: boolean): void {
    if (this.reported || this.disposed) return;
    this.reported = true;
    this.opts.onDone?.(solved);
  }

  private end(solved: boolean, text: string): void {
    if (this.disposed) return;
    this.set({ phase: 'done', fen: this.chess.fen(), lastMove: this.lastMove(), help: [], danger: [], solved, note: { tone: solved ? 'good' : 'info', text } });
    this.report(solved);
  }
}
