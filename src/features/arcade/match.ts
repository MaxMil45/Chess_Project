/**
 * Flip Side: a game against the Arcade bot in which the player's own mistakes turn the board.
 * Holds no React, so tests can play whole games.
 */
import { Chess } from 'chess.js';
import type { Color, EngineLine } from '../../types/chess';
import { playMoveSound, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { detectImmediateThreats } from '../../analysis/tacticalMotifs';
import { classifyMove, computeAverageAccuracy, computeSharpness } from '../../engine/moveClassifier';
import { chooseBotMove, type Level, type Random } from './bot';
import { describeWin, JUDGE_DEPTH, judgeMove, lineTargets, other, winFor, type Search } from './engine';
import { foundIt, HELPED_AT, newFlip, nextRung, tryAnswer, type FlipState } from './ladder';
import type { Badge } from './momentRun';
import { movePoints, POINTS, QUICK_MOVES, type QuickStart } from './quick';
import { trailOf, type Trail } from './trail';

export const RESCUES = 3;
const MAX_DECOYS = 2;
/** Win chance lost that ends a run of good moves. */
const MISTAKE_DROP = 10;

export interface Moment {
  /** gift: the bot slipped. slip: the player's own mistake that stood. */
  kind: 'gift' | 'slip';
  moveNo: number;
  /** Position with the side that must find the answer to move. */
  fen: string;
  /** Position one move earlier, and the move that led here. */
  fenBefore: string;
  san: string;
  uci: string;
  targets: string[];
  /** Best line from `fen`. */
  line: EngineLine;
  /** What was there, in words. */
  text: string;
  outcome: 'caught' | 'missed';
}

export interface Note {
  tone: 'info' | 'good' | 'bad';
  text: string;
}

export interface MatchState {
  phase: 'intro' | 'bot' | 'you' | 'checking' | 'flip' | 'over' | 'replay' | 'error';
  fen: string;
  lastMove: [string, string] | null;
  sans: string[];
  note: Note | null;
  flip: FlipState | null;
  /** How good the player's last move was. */
  badge: Badge | null;
  /** Average accuracy of the player's first choice in each position. */
  accuracy: number | null;
  /** Red squares: pieces in trouble. */
  danger: string[];
  /** Real flips, and how many the player solved without being shown the piece. */
  flips: number;
  flipsSolved: number;
  rescues: number;
  decoysRight: number;
  decoysWrong: number;
  run: number;
  bestRun: number;
  moments: Moment[];
  result: { text: string; outcome: 'win' | 'loss' | 'draw' | 'stopped' } | null;
  /** Quick game only. */
  score: number;
  /** What the last thing the player did was worth. `n` tells two equal gains apart. */
  gain: { points: number; n: number } | null;
  movesLeft: number;
  /** Seconds left when the clock last stopped, and when it started running again. */
  clock: { left: number; since: number | null };
  replay: { index: number; tries: number; solved: boolean; shown: boolean } | null;
}

export interface QuickOptions {
  start: QuickStart;
  seconds: number;
  /** Told once whether the player got through the old mistake this time. */
  onMoment?: (solved: boolean) => void;
}

export interface MatchOptions {
  color: Color;
  level: Level;
  search: Search;
  random?: Random;
  quick?: QuickOptions;
  now?: () => number;
  /** Shortest time the bot appears to think. 0 in tests. */
  paceMs?: number;
}

interface Ready {
  fen: string;
  bestWin: number;
  lines: EngineLine[];
  moment: Moment | null;
  /** Win chance at stake in the moment. */
  stake: number;
}

interface PendingFlip {
  real: boolean;
  fenBefore: string;
  uci: string;
  san: string;
  drop: number;
  reply: EngineLine;
  badge: Badge;
}

const wait = (ms: number) => (ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve());

export class Match {
  state: MatchState = {
    phase: 'bot',
    fen: new Chess().fen(),
    lastMove: null,
    sans: [],
    note: null,
    flip: null,
    badge: null,
    accuracy: null,
    danger: [],
    flips: 0,
    flipsSolved: 0,
    rescues: RESCUES,
    decoysRight: 0,
    decoysWrong: 0,
    run: 0,
    bestRun: 0,
    moments: [],
    result: null,
    score: 0,
    gain: null,
    movesLeft: QUICK_MOVES,
    clock: { left: 0, since: null },
    replay: null,
  };

  private chess = new Chess();
  private listeners = new Set<() => void>();
  private disposed = false;
  private ready: Ready | null = null;
  private pending: PendingFlip | null = null;
  private lastMistakePly = 0;
  private lastFlipPly = 0;
  private decoys = 0;
  private drops: number[] = [];
  /** Moves already punished in the current position. */
  private banned = new Set<string>();
  private readonly random: Random;
  private readonly pace: number;
  /** Bumped whenever running work must stop, such as ending the game early. */
  private token = 0;
  private readonly now: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The old mistake this game starts from has been settled. */
  private momentTold = false;

  constructor(readonly opts: MatchOptions) {
    this.random = opts.random ?? Math.random;
    this.pace = opts.paceMs ?? 550;
    this.now = opts.now ?? Date.now;
    if (opts.quick) {
      const { start, seconds } = opts.quick;
      this.chess = new Chess(start.fen);
      this.state = { ...this.state, phase: 'intro', fen: start.lead[0]?.fenBefore ?? start.fen, clock: { left: seconds, since: null } };
    }
  }

  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = (): MatchState => this.state;

  /** Every move so far, with the ones that led to a quick game's start. */
  trail(): Trail {
    return trailOf(this.chess, this.opts.quick?.start.lead);
  }

  private set(patch: Partial<MatchState>): void {
    const was = this.state.phase;
    this.state = { ...this.state, ...patch };
    if (this.opts.quick && patch.phase && patch.phase !== was) {
      if (patch.phase === 'you' || patch.phase === 'flip') this.runClock();
      else this.stopClock();
    }
    for (const fn of this.listeners) fn();
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.token++;
  }

  start(): Promise<void> {
    return this.work(async (stale) => {
      if (this.opts.quick) await this.intro(this.opts.quick.start, stale);
      if (stale()) return;
      if (this.chess.turn() === this.opts.color) await this.prepare(null, stale);
      else await this.botTurn(stale);
    });
  }

  /** Shows the moves that led here. */
  private async intro({ lead, fen, moment }: QuickStart, stale: () => boolean): Promise<void> {
    this.set({
      note: { tone: 'info', text: moment ? `Your real game against ${moment.opponent}, move ${moment.moveNo}. Watch…` : 'Watch how it starts…' },
    });
    for (let i = 0; i < lead.length; i++) {
      await wait(this.pace);
      if (stale()) return;
      const { uci } = lead[i];
      this.set({ fen: lead[i + 1]?.fenBefore ?? fen, lastMove: [uci.slice(0, 2), uci.slice(2, 4)] });
    }
    await wait(this.pace / 2);
    if (!stale()) this.set({ note: { tone: 'info', text: moment ? 'Go! Play it better this time.' : 'Go!' } });
  }

  // ───────── the quick game's clock and score ─────────

  /** Runs only while the player is thinking. */
  private runClock(): void {
    if (!this.opts.quick || this.state.clock.since !== null) return;
    const { left } = this.state.clock;
    this.set({ clock: { left, since: this.now() } });
    this.timer = setTimeout(() => {
      this.token++;
      this.pending = null;
      this.set({ clock: { left: 0, since: null } });
      this.end('Time!', 'stopped');
    }, left * 1000);
  }

  private stopClock(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const { left, since } = this.state.clock;
    if (since !== null) this.set({ clock: { left: Math.max(0, left - (this.now() - since) / 1000), since: null } });
  }

  private earn(points: number): void {
    if (!this.opts.quick) return;
    this.set({ score: this.state.score + points, gain: { points, n: (this.state.gain?.n ?? 0) + 1 } });
  }

  /** The old mistake counts as solved after three moves without a new one, the first of them a good one. */
  private settleMoment(solved: boolean): void {
    if (this.momentTold) return;
    this.momentTold = true;
    this.opts.quick?.onMoment?.(solved);
  }

  private async work(job: (stale: () => boolean) => Promise<void>): Promise<void> {
    const token = ++this.token;
    const stale = () => this.disposed || token !== this.token;
    try {
      await job(stale);
    } catch (error) {
      if (stale()) return;
      console.error('Arcade game stopped:', error);
      this.set({ phase: 'error', note: { tone: 'bad', text: 'The chess engine stopped working. Start a new game.' } });
    }
  }

  private find(fen: string, stale: () => boolean, multipv = 1): Promise<EngineLine[] | null> {
    return this.opts.search(fen, JUDGE_DEPTH, multipv, stale);
  }

  private show(uci: string, note?: Note | null): void {
    this.set({
      fen: this.chess.fen(),
      lastMove: [uci.slice(0, 2), uci.slice(2, 4)],
      sans: this.chess.history(),
      ...(note === undefined ? {} : { note }),
    });
  }

  // ───────── the bot ─────────

  private async botTurn(stale: () => boolean): Promise<void> {
    this.set({ phase: 'bot' });
    const began = Date.now();
    const fenBefore = this.chess.fen();
    const choice = await this.pickBotMove(stale);
    if (stale()) return;
    if (!choice) throw new Error('No bot move');
    const { uci, bestWin } = choice;
    await wait(this.pace - (Date.now() - began));
    if (stale()) return;
    const mv = tryMoveUci(this.chess, uci);
    if (!mv) throw new Error(`Bot move ${uci} is illegal`);
    playMoveSound(mv, this.chess.inCheck());
    this.show(uci);
    if (this.finishIfOver()) return;
    this.set({ danger: [] });
    await this.prepare({ fenBefore, uci, san: mv.san, bestWin }, stale);
  }

  private async pickBotMove(stale: () => boolean) {
    const { level, search } = this.opts;
    const fen = this.chess.fen();
    const ply = this.chess.history().length;

    const gap = ply - this.lastMistakePly;
    // A quick game has no time for a quiet start.
    const mistake = this.opts.quick
      ? gap >= 3 && this.random() < 0.45
      : ply >= 7 && gap >= 6 && this.random() < Math.min(0.6, 0.15 + (gap - 6) * 0.04);
    const choice = await chooseBotMove(fen, { level, mistake }, search, this.random, stale);
    if (mistake) this.lastMistakePly = ply;
    return choice;
  }

  // ───────── before the player's move ─────────

  private async prepare(
    last: { fenBefore: string; uci: string; san: string; bestWin: number } | null,
    stale: () => boolean
  ): Promise<void> {
    const fen = this.chess.fen();
    const me = this.opts.color;
    const lines = await this.find(fen, stale, 2);
    if (stale()) return;
    if (!lines?.[0]) throw new Error('No analysis');
    const line = lines[0];
    let moment: Moment | null = null;
    let stake = 0;
    if (last) {
      const base = { moveNo: this.chess.moveNumber(), fen, fenBefore: last.fenBefore, san: last.san, uci: last.uci };
      const j = judgeMove(last.fenBefore, last.uci, last.bestWin, line);
      if (j.clear) {
        stake = j.drop;
        moment = {
          ...base,
          kind: 'gift',
          targets: this.around(lineTargets(fen, line, me), last.uci),
          line,
          text: describeWin(fen, line, me),
          outcome: 'missed',
        };
        this.lastMistakePly = this.chess.history().length;
      }
    }
    this.ready = { fen, bestWin: winFor(line, me), lines, moment, stake };
    this.banned.clear();
    this.set({ phase: 'you' });
  }

  /** The bot's piece that just moved also counts as "the square that matters". */
  private around(targets: string[], uci: string): string[] {
    return [...new Set([...targets, uci.slice(2, 4)])];
  }

  // ───────── the player's move ─────────

  play(from: string, to: string, promotion?: string): Promise<void> {
    if (this.state.phase === 'flip') return this.answerFlip(from, to, promotion);
    if (this.state.phase === 'replay') return this.answerReplay(from, to, promotion);
    if (this.state.phase !== 'you' || !this.ready) return Promise.resolve();
    const ready = this.ready;
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fenBefore = this.chess.fen();
    if (this.banned.has(uci)) {
      this.set({ note: { tone: 'bad', text: `${uciToSan(fenBefore, uci)} is the move you just punished. Find another one.` } });
      return Promise.resolve();
    }
    const mv = tryMoveUci(this.chess, uci);
    if (!mv) return Promise.resolve();
    playMoveSound(mv, this.chess.inCheck());
    this.show(uci, null);
    this.set({ phase: 'checking', badge: null, danger: [] });
    return this.work(async (stale) => {
      if (this.chess.isGameOver()) {
        const mate = this.chess.isCheckmate();
        const badge: Badge | null = mate ? { square: mv.to, san: mv.san, classification: 'best' } : null;
        if (badge) this.grade(0);
        if (mate) this.settleMoment(true);
        this.commit(ready, 0, null, badge);
        this.finishIfOver();
        return;
      }
      const lines = await this.find(this.chess.fen(), stale);
      if (stale()) return;
      if (!lines?.[0]) throw new Error('No analysis');
      const reply = lines[0];
      const j = judgeMove(fenBefore, uci, ready.bestWin, reply);
      const { classification, drop } = classifyMove({
        winProbBefore: ready.bestWin,
        winProbAfter: winFor(reply, this.opts.color),
        playedUci: uci,
        bestUci: ready.lines[0].uciMove,
        sharpness: computeSharpness(ready.lines, this.opts.color),
      });
      const badge: Badge = { square: mv.to, san: mv.san, classification };
      if (this.banned.size === 0) this.grade(drop);
      const own = this.chess.history().length;
      if (drop >= 15 || (own === 1 && drop > 5)) this.settleMoment(false);
      else if (own >= 5) this.settleMoment(true);
      const flip: PendingFlip = { real: j.clear, fenBefore, uci, san: mv.san, drop, reply, badge };

      if (this.state.rescues > 0 && (j.clear || this.wantsDecoy(drop))) {
        this.pending = flip;
        this.lastFlipPly = this.chess.history().length;
        if (j.clear) this.set({ flips: this.state.flips + 1 });
        else this.decoys++;
        await this.beginFlip(flip, stale);
        return;
      }
      this.commit(ready, drop, j.clear ? flip : null, badge);
      if (this.outOfMoves()) return;
      // Time to read what went wrong before the board changes again.
      if (this.state.note?.tone === 'bad') await wait(this.pace * 3);
      if (stale()) return;
      await this.botTurn(stale);
    });
  }

  private outOfMoves(): boolean {
    if (!this.opts.quick || this.state.movesLeft > 0) return false;
    this.end('Ten moves played!', 'stopped');
    return true;
  }

  private grade(drop: number): void {
    this.drops.push(drop);
    this.set({ accuracy: computeAverageAccuracy(this.drops) });
  }

  /** Turns the board and shows the player's move again from the other side. */
  private async beginFlip(p: PendingFlip, stale: () => boolean): Promise<void> {
    const sans = this.chess.history();
    this.set({
      flip: newFlip(p.san, sans[sans.length - 2] ?? null),
      fen: p.fenBefore,
      lastMove: null,
      note: { tone: 'info', text: 'Switching chairs. Here is your move again…' },
    });
    await wait(this.pace * 2);
    if (stale()) return;
    this.show(p.uci, {
      tone: 'info',
      text: `You're the opponent now. Does ${p.san} lose something? Punish it, or call it safe.`,
    });
    this.set({ phase: 'flip' });
  }

  /** A sound move that looks as if it might lose something. */
  private wantsDecoy(drop: number): boolean {
    const ply = this.chess.history().length;
    if (drop > 5 || this.decoys >= (this.opts.quick ? 1 : MAX_DECOYS) || ply < (this.opts.quick ? 4 : 8) || ply - this.lastFlipPly < 8) return false;
    const looksRisky = detectImmediateThreats(this.chess.fen(), other(this.opts.color)).some(
      (t) => t.severity !== 'pawn'
    );
    return this.random() < (looksRisky ? 0.45 : 0.04);
  }

  /** The player's move stands: settle what it was worth. */
  private commit(ready: Ready, drop: number, slip: PendingFlip | null, badge: Badge | null): void {
    const moments = [...this.state.moments];
    let { run, bestRun } = this.state;
    let note: Note | null = null;
    let danger: string[] = [];
    let caught = false;
    const m = ready.moment;
    if (m) {
      if (drop <= Math.max(4, ready.stake / 2)) {
        m.outcome = 'caught';
        caught = true;
        note = { tone: 'good', text: `You spotted it! ${m.san} was a mistake.` };
      }
      if (m.outcome === 'missed') note = { tone: 'bad', text: `You missed one. ${m.text}` };
      moments.push(m);
    }
    if (slip) {
      const s = this.slipMoment(slip);
      moments.push(s);
      danger = s.targets.slice(0, 1);
      note = { tone: 'bad', text: `${slip.san} was a mistake. ${s.text}` };
    } else if (drop >= MISTAKE_DROP && !note) {
      note = { tone: 'bad', text: `${badge?.san ?? 'That'} was a mistake. ${uciToSan(ready.fen, ready.lines[0].uciMove)} was stronger.` };
    }
    if (drop >= MISTAKE_DROP) run = 0;
    else {
      run += 1;
      bestRun = Math.max(bestRun, run);
      this.earn(movePoints(run) + (caught ? POINTS.caught : 0));
    }
    this.ready = null;
    this.set({ moments, run, bestRun, note, badge, danger, movesLeft: Math.max(0, this.state.movesLeft - 1) });
  }

  private slipMoment(slip: PendingFlip): Moment {
    const bot = other(this.opts.color);
    const after = new Chess(slip.fenBefore);
    const moveNo = after.moveNumber();
    tryMoveUci(after, slip.uci);
    return {
      kind: 'slip',
      moveNo,
      fen: after.fen(),
      fenBefore: slip.fenBefore,
      san: slip.san,
      uci: slip.uci,
      targets: lineTargets(after.fen(), slip.reply, bot),
      line: slip.reply,
      text: describeWin(after.fen(), slip.reply, bot),
      outcome: 'missed',
    };
  }

  // ───────── Flip Side ─────────

  private answerFlip(from: string, to: string, promotion?: string): Promise<void> {
    const p = this.pending;
    const flip = this.state.flip;
    if (!p || !flip) return Promise.resolve();
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    const fen = this.chess.fen();
    this.set({ phase: 'checking' });
    return this.work(async (stale) => {
      if (!p.real) {
        const misses = flip.misses + 1;
        const lines = await this.replyTo(fen, uci, stale);
        if (stale()) return;
        this.set({
          phase: 'flip',
          flip: { ...flip, misses },
          note: { tone: 'bad', text: `${uciToSan(fen, uci)}${lines} Look again, or call it safe.` },
        });
        return;
      }
      const tried = await tryAnswer(fen, uci, p.reply, Math.min(8, p.drop / 2), this.opts.search, stale);
      if (!tried || stale()) return;
      if (!tried.good) {
        this.miss(p, flip, fen, uci, tried.reply);
        return;
      }
      const own = flip.misses < HELPED_AT;
      const after = new Chess(fen);
      tryMoveUci(after, uci);
      this.set({
        fen: after.fen(),
        lastMove: [from, to],
        flip: { ...flip, danger: [], help: [] },
        flipsSolved: this.state.flipsSolved + (own ? 1 : 0),
        rescues: this.state.rescues - (own ? 0 : 1),
        note: { tone: 'good', text: `That's it! ${foundIt(fen, uci, p.reply)}` },
      });
      if (own) this.earn(POINTS.punished);
      await wait(this.pace * 2.5);
      if (stale()) return;
      if (this.opts.quick && this.state.rescues <= 0) {
        this.end('Out of lives!', 'stopped');
        return;
      }
      this.chess.undo();
      this.pending = null;
      this.banned.add(p.uci);
      const history = this.chess.history({ verbose: true });
      const prev = history[history.length - 1];
      this.set({
        phase: 'you',
        flip: null,
        fen: this.chess.fen(),
        sans: this.chess.history(),
        lastMove: prev ? [prev.from, prev.to] : null,
        run: 0,
        note: {
          tone: 'good',
          text: `That is what ${p.san} allowed. ${own ? 'You found it yourself, so it costs nothing.' : `You needed help, so it costs a ${this.opts.quick ? 'life' : 'rescue'}.`} Now find a better move.`,
        },
      });
    });
  }

  private async replyTo(fen: string, uci: string, stale: () => boolean): Promise<string> {
    const after = new Chess(fen);
    if (!tryMoveUci(after, uci) || after.isGameOver()) return ' wins nothing.';
    const lines = await this.find(after.fen(), stale);
    return lines?.[0] ? ` could be met by ${uciToSan(after.fen(), lines[0].uciMove)}.` : ' wins nothing.';
  }

  private miss(p: PendingFlip, flip: FlipState, fen: string, uci: string | null, reply: EngineLine | null): void {
    const next = nextRung(flip, fen, p.reply, uci, reply);
    this.set({ phase: 'flip', flip: next.flip, note: { tone: 'bad', text: next.text } });
  }

  callSafe(): Promise<void> {
    const p = this.pending;
    const flip = this.state.flip;
    if (this.state.phase !== 'flip' || !p || !flip) return Promise.resolve();
    if (p.real) {
      this.miss(p, flip, this.chess.fen(), null, null);
      return Promise.resolve();
    }
    this.set({ phase: 'checking' });
    return this.work(async (stale) => {
      const right = flip.misses === 0;
      this.set({ [right ? 'decoysRight' : 'decoysWrong']: this.state[right ? 'decoysRight' : 'decoysWrong'] + 1 });
      this.pending = null;
      if (this.ready) this.commit(this.ready, p.drop, null, p.badge);
      if (right) this.earn(POINTS.safe);
      this.set({
        flip: null,
        note: { tone: 'good', text: `Right, ${p.san} was safe. ${right ? 'You saw through the fake.' : 'That flip was a fake.'}` },
      });
      if (this.outOfMoves()) return;
      await this.botTurn(stale);
    });
  }

  /** Marks the player's pieces that can be taken right now. */
  showDanger(): void {
    if (this.state.phase !== 'you') return;
    const danger = detectImmediateThreats(this.chess.fen(), other(this.opts.color))
      .filter((t) => t.severity !== 'pawn')
      .map((t) => t.targetSq);
    this.set({
      danger,
      note: danger.length
        ? { tone: 'bad', text: 'The pieces on red squares can be taken.' }
        : { tone: 'info', text: 'None of your pieces can simply be taken right now.' },
    });
  }

  // ───────── the end ─────────

  private finishIfOver(): boolean {
    const c = this.chess;
    if (!c.isGameOver()) return false;
    if (c.isCheckmate()) {
      const won = c.turn() !== this.opts.color;
      if (won) this.earn(POINTS.mate);
      this.end(won ? 'Checkmate. You won!' : 'Checkmate. You lost this one.', won ? 'win' : 'loss');
    } else if (c.isStalemate()) this.end('Draw by stalemate.', 'draw');
    else if (c.isThreefoldRepetition()) this.end('Draw by repetition.', 'draw');
    else if (c.isInsufficientMaterial()) this.end('Draw: not enough pieces left to mate.', 'draw');
    else this.end('Draw by the fifty-move rule.', 'draw');
    return true;
  }

  private end(text: string, outcome: NonNullable<MatchState['result']>['outcome']): void {
    this.set({ phase: 'over', result: { text, outcome }, flip: null, note: null, danger: [] });
  }

  /** Ends the game early and goes straight to the results. */
  stop(): void {
    if (this.state.result) return;
    this.token++;
    this.pending = null;
    this.end('Game stopped early.', 'stopped');
  }

  // ───────── replaying a moment ─────────

  replay(index: number): Promise<void> {
    const m = this.state.moments[index];
    if (!m || !this.state.result) return Promise.resolve();
    this.set({
      phase: 'checking',
      fen: m.fenBefore,
      lastMove: null,
      badge: null,
      danger: [],
      note: { tone: 'info', text: 'Watch the move…' },
      replay: { index, tries: 0, solved: false, shown: false },
    });
    return this.work(async (stale) => {
      await wait(this.pace * 2);
      if (stale()) return;
      this.set({
        phase: 'replay',
        fen: m.fen,
        lastMove: [m.uci.slice(0, 2), m.uci.slice(2, 4)],
        note: {
          tone: 'info',
          text:
            m.kind === 'slip'
              ? `You played ${m.san}. Now you're the opponent: punish it.`
              : `The bot played ${m.san}. What did it give you?`,
        },
      });
    });
  }

  private answerReplay(from: string, to: string, promotion?: string): Promise<void> {
    const r = this.state.replay;
    const m = r && this.state.moments[r.index];
    if (!r || !m || r.solved || r.shown) return Promise.resolve();
    const uci = `${from}${to}${promotion?.toLowerCase() ?? ''}`;
    this.set({ phase: 'checking' });
    return this.work(async (stale) => {
      const tried = await tryAnswer(m.fen, uci, m.line, 8, this.opts.search, stale);
      if (!tried || stale()) return;
      if (!tried.good) {
        this.set({
          phase: 'replay',
          replay: { ...r, tries: r.tries + 1 },
          note: { tone: 'bad', text: `${uciToSan(m.fen, uci)} isn't it. Try again, or show the answer.` },
        });
        return;
      }
      this.showAnswer(m, uci, { ...r, solved: true }, { tone: 'good', text: uci === m.line.uciMove ? `Yes! ${m.text}` : `Yes! ${uciToSan(m.fen, uci)} works.` });
    });
  }

  revealReplay(): void {
    const r = this.state.replay;
    const m = r && this.state.moments[r.index];
    if (this.state.phase !== 'replay' || !r || !m) return;
    this.showAnswer(m, m.line.uciMove, { ...r, shown: true }, {
      tone: 'info',
      text: `The answer: ${m.text}`,
    });
  }

  private showAnswer(m: Moment, uci: string, replay: MatchState['replay'], note: Note): void {
    const after = new Chess(m.fen);
    tryMoveUci(after, uci);
    this.set({ phase: 'replay', replay, note, fen: after.fen(), lastMove: [uci.slice(0, 2), uci.slice(2, 4)] });
  }

  closeReplay(): void {
    this.token++;
    const history = this.chess.history({ verbose: true });
    const last = history[history.length - 1];
    this.set({
      phase: 'over',
      replay: null,
      note: null,
      fen: this.chess.fen(),
      lastMove: last ? [last.from, last.to] : null,
    });
  }
}
