import { beforeAll, describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { describeWin, judgeMove, lineGain, lineTargets, type Search } from '../src/features/arcade/engine';
import { HEARTS, SecondChanceRun } from '../src/features/arcade/momentRun';
import { findMoments, firstTrySkill, FIX_GAP_MS, isFixed, pickRun, realGames, recordAttempt, type GameMoment } from '../src/features/arcade/moments';
import { Match, RESCUES } from '../src/features/arcade/match';
import { accuracyTrend, bestScore, movePoints, openingStart, POINTS, QUICK_MOVES, quickStart } from '../src/features/arcade/quick';
import { EndgameRun, HOLD_MOVES } from '../src/features/arcade/endgameRun';
import { endingType, isDue, LESSONS, lessonOrder, lessonTask, mirror, scatterMate, studyEndgames, suggest, type EndgameTask } from '../src/features/arcade/endgames';
import { lostPieces, trailOf } from '../src/features/arcade/trail';
import type { EngineLine, ReviewedGame } from '../src/types/chess';
import { soundFX } from '../src/utils/sound';

beforeAll(() => {
  soundFX.enabled = false;
});

const line = (value: number, pv: string[]): EngineLine => ({
  multipv: 1,
  depth: 10,
  score: { type: 'cp', value },
  pv,
  uciMove: pv[0],
});

/** 1.e4 e5 2.Qh5 Nc6: taking on e5 loses the queen. */
const QUEEN_OUT = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3';
const AFTER_QXE5 = 'r1bqkbnr/pppp1ppp/2n5/4Q3/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 3';

describe('judging moves', () => {
  it('counts what a line wins once the exchanges settle', () => {
    expect(lineGain(AFTER_QXE5, ['c6e5', 'd2d4'], 'b')).toBe(9);
    // 1.e4 d5 2.exd5 Qxd5 is an even trade of pawns.
    expect(lineGain('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', ['e4d5', 'd8d5', 'b1c3'], 'w')).toBe(0);
  });
  it('calls a lost queen a clear mistake, and a quiet move not', () => {
    const bad = judgeMove(QUEEN_OUT, 'h5e5', 52, line(-800, ['c6e5', 'd2d4']));
    expect(bad).toMatchObject({ clear: true, loss: 8 });
    expect(judgeMove(QUEEN_OUT, 'f1c4', 52, line(10, ['g7g6', 'h5f3'])).clear).toBe(false);
  });
  it('names the target', () => {
    const best = line(-800, ['c6e5', 'd2d4']);
    expect(lineTargets(AFTER_QXE5, best, 'b')).toEqual(['e5']);
    expect(describeWin(AFTER_QXE5, best, 'b')).toBe('Nxe5 takes the queen.');
  });
});

/** Plays the given bot moves and knows that 3.Qxe5+ loses the queen. Everything else is level. */
function scripted(botMoves: string[]): Search {
  return async (fen) => {
    // Any other answer to the check leaves White a queen on the board.
    if (fen.includes('4Q3') && fen !== AFTER_QXE5) return [line(300, ['e5g3'])];
    if (fen === AFTER_QXE5) return [line(-800, ['c6e5', 'd2d4'])];
    const chess = new Chess(fen);
    const legal = chess.moves({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion ?? ''}`);
    if (chess.turn() === 'w') return [line(20, [legal[0]])];
    const wanted = botMoves[chess.moveNumber() - 1] ?? legal[0];
    return [wanted, ...legal.filter((u) => u !== wanted)].map((u, i) => line(i === 0 ? 20 : 900, [u]));
  };
}

async function toQueenOut() {
  const m = new Match({ color: 'w', level: 'hard', search: scripted(['e7e5', 'b8c6', 'c6e5']), random: () => 0.99, paceMs: 0 });
  await m.start();
  await m.play('e2', 'e4');
  await m.play('d1', 'h5');
  expect(m.state.fen).toBe(QUEEN_OUT);
  return m;
}

describe('Flip Side', () => {
  it('flips on a blunder and gives the move back when you punish it', async () => {
    const m = await toQueenOut();
    await m.play('h5', 'e5');
    expect(m.state).toMatchObject({ phase: 'flip', flip: { san: 'Qxe5+', before: 'Nc6' } });
    await m.play('c6', 'e5');
    // Found without help, so it costs nothing.
    expect(m.state).toMatchObject({ phase: 'you', fen: QUEEN_OUT, rescues: RESCUES, flipsSolved: 1, run: 0 });
    await m.play('h5', 'e5');
    expect(m.state).toMatchObject({ phase: 'you', fen: QUEEN_OUT }); // the same mistake is not accepted again
  });
  it('gives clearer hints after each miss and never plays the answer for you', async () => {
    const m = await toQueenOut();
    await m.play('h5', 'e5');
    await m.play('f8', 'e7');
    expect(m.state).toMatchObject({ phase: 'flip', fen: AFTER_QXE5, flip: { misses: 1, danger: [], help: [] } });
    await m.callSafe();
    expect(m.state.flip).toMatchObject({ misses: 2, danger: ['e5'], help: [] });
    await m.play('f8', 'e7');
    expect(m.state.flip).toMatchObject({ help: ['c6'] });
    await m.play('f8', 'e7');
    expect(m.state.flip).toMatchObject({ help: ['c6', 'e5'] });
    await m.play('c6', 'e5');
    expect(m.state).toMatchObject({ phase: 'you', fen: QUEEN_OUT, rescues: RESCUES - 1, flipsSolved: 0 });
  });
  it('can be stopped, and replays the mistake from the other side', async () => {
    const m = await toQueenOut();
    m.state = { ...m.state, rescues: 0 };
    await m.play('h5', 'e5');
    m.stop();
    expect(m.state.result?.outcome).toBe('stopped');
    await m.replay(0);
    expect(m.state).toMatchObject({ phase: 'replay', fen: AFTER_QXE5 });
    await m.play('c6', 'e5');
    expect(m.state.replay?.solved).toBe(true);
    m.closeReplay();
    expect(m.state).toMatchObject({ phase: 'over', replay: null });
  });
});

describe('Second Chance', () => {
  const moment = (over: Partial<GameMoment> = {}): GameMoment => ({
    id: 'a#5',
    kind: 'mistake',
    color: 'w',
    opponent: 'them',
    playedAt: 1,
    moveNo: 3,
    fen: QUEEN_OUT,
    lead: [],
    played: { san: 'Qxe5+', uci: 'h5e5' },
    tag: 'hung-piece',
    drop: 40,
    lowTime: false,
    times: 1,
    ...over,
  });
  const saved = (id: string, over: object = {}): ReviewedGame => ({
    id,
    source: 'chesscom',
    pgn: '',
    userColor: 'w',
    white: 'me',
    black: 'them',
    result: 'loss',
    playedAt: 1,
    depth: 12,
    analyzedAt: 1,
    moves: Array.from({ length: 12 }, (_, i) => ({
      ply: i + 1,
      san: 'Qxe5+',
      uci: 'h5e5',
      fenBefore: i === 4 ? QUEEN_OUT : AFTER_QXE5,
      fenAfter: AFTER_QXE5,
      color: i % 2 ? ('b' as const) : ('w' as const),
      ...(i === 4 ? { winProbBefore: 52, winProbDrop: 40, tags: ['hung-piece' as const], clockSec: 6, ...over } : {}),
    })),
  });

  it('leaves out games against the app’s own bot', () => {
    expect(realGames([saved('a'), { ...saved('b'), black: 'Stockfish (800)' }])).toHaveLength(1);
  });
  it('finds teachable mistakes, remembers repeats and spots low time', () => {
    const [m, ...rest] = findMoments([saved('a'), saved('b')]);
    expect(rest).toEqual([]);
    expect(m).toMatchObject({ kind: 'mistake', times: 2, lowTime: true, moveNo: 3, opponent: 'them' });
    expect(m.lead).toHaveLength(4);
    expect(findMoments([saved('a', { winProbBefore: 5 })])).toEqual([]); // already lost
    expect(findMoments([saved('a', { tags: ['positional'] })])).toEqual([]);
  });
  it('fixes a moment after two solves three days apart, and a miss starts again', () => {
    const m = moment();
    let p = recordAttempt({}, m, true, false, 1000);
    p = recordAttempt(p, m, true, false, 2000);
    expect(isFixed(p[m.id])).toBe(false);
    p = recordAttempt(p, m, true, true, 1000 + FIX_GAP_MS);
    expect(isFixed(p[m.id])).toBe(true);
    p = recordAttempt(p, m, false, false, 2 * FIX_GAP_MS);
    expect(p[m.id].solves).toBe(0);
    expect(firstTrySkill(p)).toEqual({ solved: 1, of: 1 });
  });
  it('brings missed moments back, leaves fixed ones out and never repeats one in a run', () => {
    const all = Array.from({ length: 8 }, (_, i) => moment({ id: `g${i}#5`, lowTime: i < 2 }));
    const now = 10 * FIX_GAP_MS;
    const progress = { 'g0#5': { solves: 0, lastPracticedAt: 1 }, 'g1#5': { solves: 2, lastPracticedAt: 1 } };
    const ids = pickRun(all, progress, 'normal', now, Math.random).map((x) => x.moment.id);
    expect(ids).toHaveLength(5);
    expect(new Set(ids).size).toBe(5);
    expect(ids).toContain('g0#5');
    expect(ids).not.toContain('g1#5');
    expect(pickRun(all, progress, 'clock', now, Math.random)).toEqual([{ moment: all[0], clocked: true }]);
    expect(pickRun([], {}, 'normal', now, Math.random)).toEqual([]);
  });

  const play = async (picks: { moment: GameMoment; clocked: boolean }[]) => {
    const results: boolean[] = [];
    const run = new SecondChanceRun({
      picks,
      search: scripted([]),
      random: () => 0,
      paceMs: 0,
      onResult: (_, solved) => results.push(solved),
    });
    await run.start();
    return { run, results };
  };
  const legalMove = (fen: string) => new Chess(fen).moves({ verbose: true })[0];

  it('solves a moment with three sound moves', async () => {
    const { run, results } = await play([{ moment: moment(), clocked: false }]);
    for (let i = 0; i < 3; i++) {
      const mv = legalMove(run.state.fen);
      await run.play(mv.from, mv.to, mv.promotion);
    }
    expect(run.state).toMatchObject({ phase: 'done', hearts: HEARTS, movesDone: 3 });
    expect(results).toEqual([true]);
    await run.next();
    expect(run.state.phase).toBe('over');
  });
  it('flips on the old mistake, costs a heart only with help, and asks for a better move', async () => {
    const { run, results } = await play([{ moment: moment(), clocked: false }]);
    await run.play('h5', 'e5');
    expect(run.state).toMatchObject({ phase: 'flip', fen: AFTER_QXE5, hearts: HEARTS });
    for (let i = 0; i < 3; i++) await run.play('f8', 'e7');
    expect(run.state).toMatchObject({ hearts: HEARTS - 1, flip: { help: ['c6'] } });
    await run.play('c6', 'e5');
    expect(run.state).toMatchObject({ phase: 'you', fen: QUEEN_OUT, flip: null });
    for (let i = 0; i < 3; i++) {
      const mv = legalMove(run.state.fen);
      await run.play(mv.from, mv.to, mv.promotion);
    }
    expect(run.state.results[0].result).toBe('helped');
    expect(results).toEqual([false]);
  });
  it('runs the clock only while you think, and running out costs no heart', async () => {
    const { run } = await play([{ moment: moment(), clocked: true }]);
    expect(run.state.clock.since).not.toBeNull();
    const mv = legalMove(run.state.fen);
    const done = run.play(mv.from, mv.to);
    expect(run.state.clock.since).toBeNull();
    await done;
    expect(run.state.clock.since).not.toBeNull();
    run.dispose();
  });
});

describe('looking back', () => {
  it('has every move, with the ones that led there', () => {
    const chess = new Chess();
    chess.move('e4');
    const lead = chess.history({ verbose: true }).map((m) => ({ fenBefore: m.before, san: m.san, uci: m.lan }));
    const own = new Chess(chess.fen());
    expect(trailOf(own, lead)).toEqual({ start: new Chess().fen(), steps: [{ san: 'e4', uci: 'e2e4', fen: chess.fen() }] });
    own.move('e5');
    expect(trailOf(own, lead).steps.map((s) => s.san)).toEqual(['e4', 'e5']);
    expect(trailOf(own, lead).steps[1].fen).toBe(own.fen());
  });
  it('lists lost pieces, and a promotion costs a pawn', () => {
    expect(lostPieces(new Chess().fen())).toEqual({ w: [], b: [] });
    expect(lostPieces('rnb1kbnr/pppppppp/8/8/8/8/PPPPPPP1/RNBQKBQR w KQkq - 0 1')).toEqual({ w: ['n'], b: ['q'] });
  });
});

describe('Flip Side quick game', () => {
  const quick = (fen: string, extra: Partial<ConstructorParameters<typeof Match>[0]> = {}, seconds = 180) => {
    const told: boolean[] = [];
    const m = new Match({
      color: 'w', level: 'hard', search: scripted([]), random: () => 0.99, paceMs: 0,
      quick: { start: { fen, color: 'w', lead: [] }, seconds, onMoment: (ok) => told.push(ok) },
      ...extra,
    });
    return { m, told };
  };
  it('pays more for a streak and ends after ten moves', async () => {
    const { m, told } = quick(new Chess().fen());
    await m.start();
    for (let i = 0; i < QUICK_MOVES; i++) {
      expect(m.state.phase).toBe('you');
      const mv = new Chess(m.state.fen).moves({ verbose: true })[0];
      await m.play(mv.from, mv.to, mv.promotion);
    }
    const streak = Array.from({ length: QUICK_MOVES }, (_, i) => movePoints(i + 1)).reduce((a, b) => a + b);
    expect(m.state).toMatchObject({ phase: 'over', movesLeft: 0, score: streak });
    expect(m.state.clock.since).toBeNull();
    expect(told).toEqual([true]);
    m.dispose();
  });
  it('pays for punishing your own blunder, and ends when the last life goes', async () => {
    const { m, told } = quick(QUEEN_OUT);
    await m.start();
    await m.play('h5', 'e5');
    expect(m.state.phase).toBe('flip');
    await m.play('c6', 'e5');
    expect(m.state).toMatchObject({ phase: 'you', score: POINTS.punished, rescues: RESCUES, movesLeft: QUICK_MOVES });
    expect(told).toEqual([false]);
    m.dispose();

    const last = quick(QUEEN_OUT).m;
    await last.start();
    last.state = { ...last.state, rescues: 1 };
    await last.play('h5', 'e5');
    for (let i = 0; i < 3; i++) await last.play('f8', 'e7');
    await last.play('c6', 'e5');
    expect(last.state).toMatchObject({ phase: 'over', rescues: 0, score: 0, result: { text: 'Out of lives!' } });
  });
  it('stops when the time is up, counting only your thinking', async () => {
    let now = 0;
    const { m } = quick(new Chess().fen(), { now: () => now }, 0.05);
    await m.start();
    expect(m.state.clock).toEqual({ left: 0.05, since: 0 });
    now = 20;
    await m.play('e2', 'e4');
    expect(m.state.clock.left).toBeCloseTo(0.03);
    await new Promise((r) => setTimeout(r, 80));
    expect(m.state).toMatchObject({ phase: 'over', result: { text: 'Time!' }, clock: { left: 0, since: null } });
  });
  it('starts from an opening until games are searched, and always with the player to move', () => {
    for (let i = 0; i < 40; i++) {
      const s = openingStart(Math.random);
      expect(new Chess(s.fen).turn()).toBe(s.color);
      expect(s.lead).toHaveLength(4);
    }
    expect(quickStart([], {}, 60, null, 0, () => 0).moment).toBeUndefined();
  });
  it('keeps a best per clock and compares accuracy', () => {
    const row = (mode: string, score: number, accuracy: number | null) => ({ mode, score, accuracy, at: 1 });
    expect(bestScore([row('60', 90, 1), row('180', 300, 1)], 60)).toBe(90);
    expect(accuracyTrend([row('60', 1, 50)])).toBeNull();
    const rows = [50, 50, 50, 50, 50, 80, 80, 80, 80, 80].map((a) => row('60', 1, a));
    expect(accuracyTrend(rows)).toEqual({ now: 80, before: 50 });
  });
});

describe('Endgames', () => {
  const KP = '8/8/4k3/8/4K3/8/4P3/8 w - - 0 1';
  const ROOK = '8/r4pkp/6p1/P7/8/6P1/5PKP/R7 w - - 0 1';
  const played = (id: string, fen: string, win: number[], drops: number[], result: ReviewedGame['result']): ReviewedGame => ({
    id, source: 'chesscom', pgn: '', userColor: 'w', white: 'me', black: 'them', result, playedAt: 1, depth: 12, analyzedAt: 1,
    moves: Array.from({ length: 12 }, (_, i) => ({
      ply: i + 1, san: `m${i}`, uci: 'a1a2', fenBefore: i < 6 ? new Chess().fen() : fen, fenAfter: fen, color: i % 2 ? ('b' as const) : ('w' as const),
      winProbBefore: win[(i - 6) / 2] ?? 50, winProbDrop: drops[(i - 6) / 2] ?? 0,
    })),
  });

  it('names the kind of endgame', () => {
    expect(endingType(new Chess().fen())).toBeNull();
    expect(endingType(KP)).toBe('pawn');
    expect(endingType(ROOK)).toBe('rook');
    expect(endingType('8/8/8/4k3/8/8/PP6/3QK3 w - - 0 1')).toBe('mate');
    expect(endingType('4k1n1/5p2/8/8/8/8/5P2/4K1B1 w - - 0 1')).toBe('minor');
    expect(endingType('4kr2/5p2/8/8/8/8/5P2/4K1B1 w - - 0 1')).toBe('mixed');
  });
  it('finds wins that got away and puts the costliest kind first', () => {
    const r = studyEndgames([
      played('pawn', KP, [80, 60, 40], [5, 20, 0], 'win'),
      played('rook', ROOK, [55, 85, 30], [0, 50, 0], 'loss'),
      played('none', new Chess().fen(), [90, 90, 90], [50, 0, 0], 'loss'),
    ]);
    expect(r).toMatchObject({ games: 3, reached: 2 });
    expect(r.types[0]).toMatchObject({ type: 'rook', reached: 1, winsLost: 1 });
    expect(r.tasks.map((t) => t.id)).toEqual(['rook#9', 'pawn#9']);
    expect(r.tasks[0]).toMatchObject({ goal: 'win', fen: ROOK, own: { winLost: true, played: 'm8', drop: 50, moveNo: 5 } });
    const order = lessonOrder(r);
    expect(order[0]).toMatchObject({ lesson: { id: 'rook-behind' }, because: 'rook' });
    expect(order).toHaveLength(LESSONS.length);
    expect(suggest(r, {}, null, 0, () => 0).id).toBe('rook#9');
    expect(suggest(r, {}, 'rook#9', 0, () => 0).id).toBe('rook-behind');
  });
  it('keeps going when everything is done, and rests what was solved', () => {
    const now = 1e12;
    const done = Object.fromEntries(LESSONS.map((l) => [l.id, { stars: 3, lastPracticedAt: now }]));
    for (let i = 0; i < 20; i++) expect(suggest(studyEndgames([]), done, 'ladder', now, Math.random).id).not.toBe('ladder');
    expect(isDue({ stars: 2, lastPracticedAt: now }, now)).toBe(false);
    expect(isDue({ stars: 2, lastPracticedAt: now }, now + 4 * 86_400_000)).toBe(true);
    expect(isDue({ stars: 3, lastPracticedAt: 0 }, now)).toBe(false);
  });
  it('starts every lesson from a legal position with the player to move', () => {
    expect(mirror('4k3/8/8/3KP3/8/8/8/8 b - - 0 1')).toBe('3k4/8/8/3PK3/8/8/8/8 b - - 0 1');
    for (const l of LESSONS) {
      for (let i = 0; i < 30; i++) {
        const t = lessonTask(l, Math.random);
        const c = new Chess(t.fen);
        expect(c.turn()).toBe(t.color);
        expect(c.isGameOver()).toBe(false);
        expect(c.isAttacked(c.findPiece({ type: 'k', color: t.color === 'w' ? 'b' : 'w' })[0], t.color)).toBe(false);
      }
    }
    expect(scatterMate('Q', () => 0)).toContain('Q');
  });

  const task = (over: Partial<EndgameTask> = {}): EndgameTask => ({ id: 't', title: '', color: 'w', fen: KP, goal: 'win', idea: 'idea', how: 'how', lead: [], ...over });
  /** e2-e3 and king moves forward win; Ke4-e3 lets it slip. */
  const search: Search = async (fen) => {
    const c = new Chess(fen);
    const legal = c.moves({ verbose: true });
    const slipped = fen.startsWith('8/8/4k3/8/8/4K3');
    return [line(slipped ? 0 : 600, [legal[0] ? legal[0].lan : ''])];
  };
  it('shows why a move slips, takes it back and does not accept it twice', async () => {
    const run = new EndgameRun({ task: task(), search, paceMs: 0 });
    await run.start();
    await run.play('e4', 'e3');
    expect(run.state).toMatchObject({ phase: 'you', fen: KP, slips: 1, moves: 0 });
    await run.play('e4', 'e3');
    expect(run.state).toMatchObject({ fen: KP, slips: 1 });
    await run.play('e2', 'e3');
    expect(run.state).toMatchObject({ phase: 'you', moves: 1 });
  });
  it('hints step by step, and only being shown the piece costs a star', async () => {
    let stars = -1;
    const mate = task({ fen: '7k/8/6K1/8/8/8/8/Q7 w - - 0 1' });
    const start = async () => {
      const run = new EndgameRun({ task: mate, search: async () => [line(900, ['a1a8'])], paceMs: 0, onDone: (n) => (stars = n) });
      await run.start();
      return run;
    };
    const a = await start();
    a.hint();
    expect(a.state).toMatchObject({ note: { text: 'how' }, help: [], shown: false });
    await a.play('a1', 'a8');
    expect(a.state.result).toMatchObject({ won: true, stars: 3 });
    const b = await start();
    b.hint();
    b.hint();
    expect(b.state.help).toEqual(['a1']);
    b.hint();
    expect(b.state.help).toEqual(['a1', 'a8']);
    await b.play('a1', 'a8');
    expect(stars).toBe(2);
  });
  it('takes back a stalemate', async () => {
    const run = new EndgameRun({
      task: task({ fen: '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1' }),
      search: async (fen) => [new Chess(fen).isStalemate() ? line(0, ['']) : line(900, ['f1f8'])],
      paceMs: 0,
    });
    await run.start();
    await run.play('f1', 'f7');
    expect(run.state).toMatchObject({ phase: 'you', slips: 1, result: null });
    expect(run.state.note.text).toContain('stalemate');
  });
  it('warns about going round in circles instead of ending a won position', async () => {
    const run = new EndgameRun({
      task: task({ fen: '4k3/8/8/8/8/8/8/R3K3 w - - 0 1' }),
      search: async (fen) => {
        const legal = new Chess(fen).moves({ verbose: true }).map((m) => m.lan);
        return [line(600, [legal.find((u) => u === 'e8e7' || u === 'e7e8') ?? legal[0]])];
      },
      paceMs: 0,
    });
    await run.start();
    for (let i = 0; i < 4; i++) await run.play(i % 2 ? 'a2' : 'a1', i % 2 ? 'a1' : 'a2');
    expect(run.state).toMatchObject({ phase: 'you', result: null, moves: 4 });
    expect(run.state.note.text).toContain('Try a new plan');
  });
  it('agrees a draw after enough safe moves', async () => {
    // Rooks shuffle on far files, never repeating a position three times.
    const run = new EndgameRun({
      task: task({ fen: '4k3/7r/8/8/8/8/R7/4K3 w - - 0 1', goal: 'hold' }),
      search: async (fen) => {
        const c = new Chess(fen);
        const y = 8 - Math.floor(Number(fen.split(' ')[5]) / 2) % 8;
        const mine = c.moves({ verbose: true }).filter((m) => m.piece === 'k' && !m.captured);
        return [line(0, [(mine[y % mine.length] ?? c.moves({ verbose: true })[0]).lan])];
      },
      paceMs: 0,
    });
    await run.start();
    const files = 'bcdfgh';
    for (let i = 0; i < HOLD_MOVES && run.state.phase === 'you'; i++) {
      const c = new Chess(run.state.fen);
      const m = c.moves({ verbose: true }).find((x) => x.piece === 'r' && !x.captured && !x.san.includes('+') && x.to[0] === files[i % 6] && !c.isAttacked(x.to, 'b')) ?? c.moves({ verbose: true }).find((x) => x.piece === 'r' && !x.captured)!;
      await run.play(m.from, m.to);
    }
    expect(run.state.result).toMatchObject({ won: true });
  });
});
