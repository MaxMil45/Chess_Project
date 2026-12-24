/** Second Chance: a run of moments from the player's own games. Three hearts, and every mistake flips the board. */
import { Chess } from 'chess.js';
import { classifyMove, computeAverageAccuracy, computeSharpness } from '../../engine/moveClassifier';
import type { EngineLine, MoveClassification } from '../../types/chess';
import { playMoveSound, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { chooseBotMove, type Random } from './bot';
import { JUDGE_DEPTH, judgeMove, turnOf, winFor, type Search } from './engine';
import { foundIt, HELPED_AT, newFlip, nextRung, tryAnswer, type FlipState } from './ladder';
import type { Note } from './match';
import type { GameMoment, PickedMoment } from './moments';
import { trailOf, type Trail } from './trail';

export const HEARTS = 3;
export const MOVES_PER_MOMENT = 3;
export const CLOCK_SEC = 20;
export const CLOCK_BONUS_SEC = 2;
/** Win chance lost that counts as a mistake. */
const MISTAKE = 15;
/** The first move of a solved moment may lose at most this much. */
const CLEAN = 5;

export type MomentResult = 'solved' | 'late' | 'close' | 'helped' | 'missed';

export interface Badge {
  square: string;
  san: string;
  classification: MoveClassification;
}

export interface RunState {
  phase: 'intro' | 'you' | 'checking' | 'bot' | 'flip' | 'done' | 'over' | 'error';
  index: number;
  hearts: number;
  fen: string;
  lastMove: [string, string] | null;
  note: Note;
  badge: Badge | null;
  flip: FlipState | null;
  /** Green squares while looking for a better move. */
  help: string[];
  movesDone: number;
  accuracy: number | null;
  clocked: boolean;
  /** Seconds left when the clock last stopped, and when it started running again. */
  clock: { left: number; since: number | null };
  results: { moment: GameMoment; result: MomentResult }[];
}

export interface RunOptions {
  picks: PickedMoment[];
  search: Search;
  random?: Random;
  paceMs?: number;
  now?: () => number;
  onResult: (moment: GameMoment, solved: boolean, clocked: boolean) => void;
}

interface Ready {
  bestWin: number;
  lines: EngineLine[];
}

const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export class SecondChanceRun {
  state: RunState;
  private chess = new Chess();
  private listeners = new Set<() => void>();
  private disposed = false;
  private token = 0;
  private ready: Ready | null = null;
  private pending: { fenBefore: string; uci: string; reply: EngineLine; badge: Badge; drop: number } | null = null;
  private drops: number[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly random: Random;
  private readonly pace: number;
  private readonly now: () => number;

  /** What happened in the current moment. */
  private firstClean = true;
  private erred = false;
  private helped = false;
  private timedOut = false;
  private retries = 0;
  private banned = new Set<string>();

  constructor(readonly opts: RunOptions) {
    this.random = opts.random ?? Math.random;
    this.pace = opts.paceMs ?? 650;
    this.now = opts.now ?? Date.now;
    this.state = {
      phase: 'intro',
      index: 0,
      hearts: HEARTS,
      fen: opts.picks[0]?.moment.fen ?? new Chess().fen(),
      lastMove: null,
      note: { tone: 'info', text: '' },
      badge: null,
      flip: null,
      help: [],
      movesDone: 0,
      accuracy: null,
      clocked: false,
      clock: { left: CLOCK_SEC, since: null },
      results: [],
    };
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): RunState => this.state;
  /** The moment's moves so far, with the ones that led to it. */
  trail(): Trail {
    return trailOf(this.chess, this.moment.lead);
  }
  get moment(): GameMoment {
    return this.opts.picks[this.state.index].moment;
  }

  private set(patch: Partial<RunState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  dispose(): void {
    this.disposed = true;
    this.token++;
    if (this.timer) clearTimeout(this.timer);
  }

  private async work(job: (stale: () => boolean) => Promise<void>): Promise<void> {
    const token = ++this.token;
    const stale = () => this.disposed || token !== this.token;
    try {
      await job(stale);
    } catch (error) {
      if (stale()) return;
      console.error('Second Chance stopped:', error);
      this.set({ phase: 'error', note: { tone: 'bad', text: 'The chess engine stopped working. Leave and start a new run.' } });
    }
  }

  // ───────── a moment begins ─────────

  start(): Promise<void> {
    const pick = this.opts.picks[this.state.index];
    const m = pick.moment;
    this.chess = new Chess(m.fen);
    this.ready = null;
    this.pending = null;
    this.firstClean = true;
    this.erred = false;
    this.helped = false;
    this.timedOut = false;
    this.retries = 0;
    this.banned.clear();
    this.set({
      phase: 'intro',
      fen: m.lead[0]?.fenBefore ?? m.fen,
      lastMove: null,
      badge: null,
      flip: null,
      help: [],
      movesDone: 0,
      clocked: pick.clocked,
      clock: { left: CLOCK_SEC, since: null },
      note: { tone: 'info', text: `Your game against ${m.opponent}. Watch how you got here…` },
    });
    return this.work(async (stale) => {
      const search = this.opts.search(m.fen, JUDGE_DEPTH, 2, stale);
      search.catch(() => {}); // reported below
      for (let i = 0; i < m.lead.length; i++) {
        await wait(this.pace);
        if (stale()) return;
        const { uci } = m.lead[i];
        this.set({ fen: m.lead[i + 1]?.fenBefore ?? m.fen, lastMove: [uci.slice(0, 2), uci.slice(2, 4)] });
      }
      await wait(this.pace / 2);
      const lines = await search;
      if (stale()) return;
      if (!lines?.[0]) throw new Error('No analysis');
      this.ready = { bestWin: winFor(lines[0], m.color), lines };
      const last = m.lead[m.lead.length - 1];
      this.yourTurn({
        tone: 'info',
        text: `${last ? `${m.opponent} just played ${last.san}. ` : ''}What do you play?`,
      });
    });
  }

  private yourTurn(note: Note, help: string[] = []): void {
    this.set({ phase: 'you', note, help, flip: null });
    this.runClock();
  }

  // ───────── the clock: runs only while the player is thinking ─────────

  private runClock(): void {
    if (!this.state.clocked || this.timedOut) return;
    this.set({ clock: { left: this.state.clock.left, since: this.now() } });
    this.timer = setTimeout(() => {
      this.timedOut = true;
      this.set({
        clock: { left: 0, since: null },
        note: { tone: 'bad', text: 'Time! No heart lost. Finish it without the clock.' },
      });
    }, this.state.clock.left * 1000);
  }

  private stopClock(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const { left, since } = this.state.clock;
    if (since === null) return;
    const rest = Math.max(0, left - (this.now() - since) / 1000) + CLOCK_BONUS_SEC;
    this.set({ clock: { left: Math.min(CLOCK_SEC, rest), since: null } });
  }

  // ───────── the player's move ─────────

  play(from: string, to: string, promotion?: string): Promise<void> {
    if (this.state.phase === 'flip') return this.answerFlip(from, to, promotion);
    const ready = this.ready;
    if (this.state.phase !== 'you' || !ready) return Promise.resolve();
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fenBefore = this.chess.fen();
    if (this.banned.has(uci)) {
      this.set({ note: { tone: 'bad', text: `${uciToSan(fenBefore, uci)} is the move that went wrong. Find another one.` } });
      return Promise.resolve();
    }
    const mv = tryMoveUci(this.chess, uci);
    if (!mv) return Promise.resolve();
    this.stopClock();
    playMoveSound(mv, this.chess.inCheck());
    this.set({ phase: 'checking', fen: this.chess.fen(), lastMove: [from, to], badge: null, help: [] });

    return this.work(async (stale) => {
      const lines = await this.opts.search(this.chess.fen(), JUDGE_DEPTH, 1, stale);
      if (stale()) return;
      const reply = lines?.[0];
      if (!reply) throw new Error('No analysis');
      const j = judgeMove(fenBefore, uci, ready.bestWin, reply);
      const best = ready.lines[0];
      const { classification, drop } = classifyMove({
        winProbBefore: ready.bestWin,
        winProbAfter: winFor(reply, turnOf(fenBefore)),
        playedUci: uci,
        bestUci: best.uciMove,
        sharpness: computeSharpness(ready.lines, turnOf(fenBefore)),
      });
      const badge: Badge = { square: mv.to, san: mv.san, classification };
      if (this.retries === 0) {
        this.drops.push(drop);
        this.set({ accuracy: computeAverageAccuracy(this.drops) });
        if (this.state.movesDone === 0 && drop > CLEAN) this.firstClean = false;
      }

      if (drop >= MISTAKE) {
        this.erred = true;
        this.banned.add(uci);
        this.pending = { fenBefore, uci, reply, badge, drop };
        soundFX.playError();
        if (j.clear) await this.beginFlip(stale);
        else await this.takeBack(stale, `${mv.san} lets a better chance go. You had something stronger here.`, badge);
        return;
      }

      this.retries = 0;
      this.banned.clear();
      const movesDone = this.state.movesDone + 1;
      this.set({ badge, movesDone });
      if (movesDone >= MOVES_PER_MOMENT || this.chess.isGameOver()) {
        await wait(this.pace);
        if (!stale()) this.finishMoment();
        return;
      }
      await this.reply(stale);
    });
  }

  private async reply(stale: () => boolean): Promise<void> {
    this.set({ phase: 'bot', note: { tone: 'info', text: 'Your opponent is thinking…' } });
    const began = Date.now();
    const choice = await chooseBotMove(this.chess.fen(), { level: 'hard' }, this.opts.search, this.random, stale);
    if (stale()) return;
    if (!choice) throw new Error('No reply');
    await wait(this.pace * 1.5 - (Date.now() - began));
    if (stale()) return;
    const mv = tryMoveUci(this.chess, choice.uci);
    if (!mv) throw new Error('Illegal reply');
    playMoveSound(mv, this.chess.inCheck());
    this.set({ fen: this.chess.fen(), lastMove: [mv.from, mv.to] });
    if (this.chess.isGameOver()) {
      this.finishMoment();
      return;
    }
    const lines = await this.opts.search(this.chess.fen(), JUDGE_DEPTH, 2, stale);
    if (stale()) return;
    if (!lines?.[0]) throw new Error('No analysis');
    this.ready = { bestWin: winFor(lines[0], this.moment.color), lines };
    const left = MOVES_PER_MOMENT - this.state.movesDone;
    this.yourTurn({
      tone: 'info',
      text: `They played ${mv.san}. ${left === 1 ? 'One more good move.' : `${left} more good moves.`}`,
    });
  }

  // ───────── the flip ─────────

  /** Turns the board and shows the last moves again, so nobody loses the thread. */
  private async beginFlip(stale: () => boolean): Promise<void> {
    const p = this.pending!;
    const movesSoFar = this.chess.history({ verbose: true });
    const opponents = movesSoFar.length >= 2 ? movesSoFar[movesSoFar.length - 2].san : this.moment.lead.at(-1)?.san ?? null;
    await wait(this.pace / 2);
    if (stale()) return;
    this.set({
      flip: newFlip(p.badge.san, opponents),
      fen: p.fenBefore,
      lastMove: null,
      note: { tone: 'info', text: 'Switching chairs. Here is your move again…' },
    });
    await wait(this.pace * 2);
    if (stale()) return;
    this.set({
      phase: 'flip',
      fen: this.chess.fen(),
      lastMove: [p.uci.slice(0, 2), p.uci.slice(2, 4)],
      note: { tone: 'info', text: `You're your opponent now. ${p.badge.san} was a mistake: how do you punish it?` },
    });
  }

  private answerFlip(from: string, to: string, promotion?: string): Promise<void> {
    const p = this.pending;
    const flip = this.state.flip;
    if (!p || !flip) return Promise.resolve();
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fen = this.chess.fen();
    this.set({ phase: 'checking' });
    return this.work(async (stale) => {
      const tried = await tryAnswer(fen, uci, p.reply, Math.min(8, p.drop / 2), this.opts.search, stale);
      if (!tried || stale()) return;
      if (!tried.good) {
        const next = nextRung(flip, fen, p.reply, uci, tried.reply);
        if (next.flip.misses >= HELPED_AT) this.loseHeart();
        this.set({ phase: 'flip', flip: next.flip, note: { tone: 'bad', text: next.text } });
        return;
      }
      const after = new Chess(fen);
      tryMoveUci(after, uci);
      soundFX.playCapture();
      this.set({
        fen: after.fen(),
        lastMove: [from, to],
        flip: { ...flip, danger: [], help: [] },
        note: { tone: 'good', text: `That's it! ${foundIt(fen, uci, p.reply)}` },
      });
      await wait(this.pace * 2.5);
      if (stale()) return;
      await this.takeBack(stale, `That is what ${p.badge.san} allowed. Now find a better move.`, p.badge, true);
    });
  }

  /** Back to before the mistake. After more misses the right piece lights up, then its square. */
  private async takeBack(stale: () => boolean, text: string, badge: Badge, good = false): Promise<void> {
    if (!good) {
      this.set({ badge, note: { tone: 'bad', text } });
      await wait(this.pace * 2);
      if (stale()) return;
    }
    this.chess.undo();
    this.pending = null;
    this.retries++;
    const best = this.ready!.lines[0].uciMove;
    let help: string[] = [];
    let hint = this.retries === 2 ? ' Look at every check, capture and threat.' : '';
    if (this.retries >= 3) {
      this.loseHeart();
      help = this.retries >= 4 ? [best.slice(0, 2), best.slice(2, 4)] : [best.slice(0, 2)];
      hint = this.retries >= 4 ? ' Move the green piece to the other green square.' : ' Try the piece on the green square.';
    }
    const history = this.chess.history({ verbose: true });
    const last = history[history.length - 1]?.lan ?? this.moment.lead.at(-1)?.uci;
    this.set({
      fen: this.chess.fen(),
      lastMove: last ? [last.slice(0, 2), last.slice(2, 4)] : null,
      badge: null,
    });
    this.yourTurn({ tone: good ? 'good' : 'bad', text: text + hint }, help);
  }

  /** At most one heart per moment. */
  private loseHeart(): void {
    if (this.helped) return;
    this.helped = true;
    this.set({ hearts: this.state.hearts - 1 });
  }

  // ───────── a moment ends ─────────

  private finishMoment(): void {
    const m = this.moment;
    const clean = this.firstClean && !this.erred && !this.helped;
    const result: MomentResult = this.helped ? 'helped' : this.erred ? 'missed' : !clean ? 'close' : this.timedOut ? 'late' : 'solved';
    if (m.kind === 'mistake') this.opts.onResult(m, result === 'solved', this.state.clocked);
    if (result === 'solved') soundFX.playSuccess();
    const lead: Record<MomentResult, string> = {
      solved: 'Solved!',
      late: 'You knew it. The clock beat you.',
      close: 'You held it together, though your first move could be stronger.',
      missed: 'You worked it out in the end. This one will come back.',
      helped: 'That one needed help. It will come back.',
    };
    const then =
      m.kind === 'good'
        ? `In the real game you played ${m.played.san}, and that was right.`
        : `In the real game you played ${m.played.san}${m.clockSec !== undefined && m.lowTime ? ` with ${Math.round(m.clockSec)} seconds left` : ''}. ${m.played.reason ?? ''}`;
    this.set({
      phase: 'done',
      results: [...this.state.results, { moment: m, result }],
      note: { tone: result === 'solved' || result === 'late' ? 'good' : 'info', text: `${lead[result]} ${then}`.trim() },
    });
  }

  get isLast(): boolean {
    return this.state.hearts <= 0 || this.state.index + 1 >= this.opts.picks.length;
  }

  next(): Promise<void> {
    if (this.state.phase !== 'done') return Promise.resolve();
    if (this.isLast) {
      this.set({ phase: 'over', badge: null });
      return Promise.resolve();
    }
    this.set({ index: this.state.index + 1 });
    return this.start();
  }
}
