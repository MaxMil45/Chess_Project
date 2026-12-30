import { beforeAll, describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { lineTargets, type Search } from '../src/features/arcade/engine';
import { dueAt, FIX_GAP_MS, isFixed, recordAttempt, type MomentProgress } from '../src/features/arcade/moments';
import { outcomeOf, patternOf, PATTERNS, pieceList, prize, tellWin } from '../src/features/session/outcome';
import { findOwn, measure, pickReturns, planSession, stayed, stepFen, tallyReturns, trend, type Found, type Step } from '../src/features/session/plan';
import { puzzleTask } from '../src/features/session/puzzleTask';
import { recallTask } from '../src/features/session/recall';
import { reasonAgainst, SolveRun, type SolveTask } from '../src/features/session/solveRun';
import { passTurn, threatOf } from '../src/features/session/threat';
import { clearAllLocalData, db } from '../src/db/database';
import { savePuzzleMiss } from '../src/features/tactics/savePuzzleMiss';
import { THEME_INFO } from '../src/data/puzzleBank';
import type { AnalyzedMove, EngineLine, NemesisCard, ReviewedGame } from '../src/types/chess';
import { soundFX } from '../src/utils/sound';

beforeAll(() => {
  soundFX.enabled = false;
});

/** Bxf7+ gives the bishop, Ne5+ forks king and queen. */
const SAC = 'r3kbnr/1b1qpppp/n7/p1p5/Pp1P4/1B3N2/1PP1NPPP/R1BQ1RK1 w kq - 0 12';
const SAC_LINE = ['b3f7', 'e8f7', 'f3e5', 'f7e8', 'e5d7', 'g8f6'];

/** 1.e4 e5 2.Qh5 Nc6: taking on e5 loses the queen. */
const QUEEN_OUT = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3';
const AFTER_QXE5 = 'r1bqkbnr/pppp1ppp/2n5/4Q3/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 3';

const line = (value: number, pv: string[]): EngineLine => ({ multipv: 1, depth: 10, score: { type: 'cp', value }, pv, uciMove: pv[0] });

describe('what a line wins', () => {
  it('sees a sacrifice through to the end', () => {
    const o = outcomeOf(SAC, SAC_LINE)!;
    expect(o).toMatchObject({ plies: 5, moves: 3, mate: false, sacrifice: true, gave: ['b'] });
    expect(patternOf(SAC, SAC_LINE, o)).toBe('sacrifice');
    expect(tellWin(SAC, SAC_LINE)).toBe('Bxf7+, then Ne5+, then Nxd7. You win a queen and a pawn for a bishop.');
    expect(prize(o)).toBe('win a queen and a pawn for a bishop');
  });
  it('does not count a trade or an unfinished exchange', () => {
    expect(outcomeOf(QUEEN_OUT, ['h5e5', 'c6e5'])).toBeNull();
    expect(outcomeOf(SAC, SAC_LINE.slice(0, 4))).toBeNull();
  });
  it('sees checkmate', () => {
    const fen = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    expect(outcomeOf(fen, ['h5f7'])).toMatchObject({ mate: true, moves: 1 });
    expect(tellWin(fen, ['h5f7'])).toBe('Qxf7#: checkmate.');
  });
  it('lists pieces in words', () => {
    expect(pieceList(['p', 'q', 'p'])).toBe('a queen and two pawns');
    expect(pieceList(['n', 'r', 'p'])).toBe('a rook, a knight and a pawn');
  });
  it('has puzzles for every pattern', () => {
    for (const p of Object.values(PATTERNS)) for (const t of p.themes) expect(THEME_INFO[t], t).toBeDefined();
  });
});

const move = (fenBefore: string, uci: string, ply: number, extra: Partial<AnalyzedMove>): AnalyzedMove => {
  const c = new Chess(fenBefore);
  const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
  return { ply, san: mv.san, uci, fenBefore, fenAfter: c.fen(), color: mv.color, winProbBefore: 50, winProbDrop: 0, ...extra };
};
const game = (id: string, playedAt: number, result: ReviewedGame['result'], moves: AnalyzedMove[]): ReviewedGame => {
  const start = new Chess().fen();
  const filler = Array.from({ length: 10 }, (_, i) => move(start, 'e2e4', i + 1, { color: 'b' }));
  return { id, source: 'chesscom', pgn: '', userColor: 'w', white: 'me', black: 'them', result, timeClass: 'rapid', playedAt, depth: 12, analyzedAt: 1, moves: [...filler, ...moves] };
};
const missed = move(SAC, 'd4c5', 23, { winProbBefore: 95, winProbDrop: 27, bestMoveUci: 'b3f7', bestPv: SAC_LINE });
const hung = move(QUEEN_OUT, 'h5e5', 25, { winProbBefore: 50, winProbDrop: 45, bestMoveUci: 'b1c3', bestPv: ['b1c3', 'g8f6'], replyPv: ['c6e5', 'b1c3'] });

describe('today’s session', () => {
  it('finds missed wins, dangers and thrown wins', () => {
    const f = findOwn([game('a', 2, 'loss', [missed, hung])]);
    expect(f.wins).toMatchObject([{ id: 'a#23', pattern: 'sacrifice', line: SAC_LINE.slice(0, 5) }]);
    expect(f.dangers).toMatchObject([{ id: 'a#25', best: 'b1c3' }]);
    expect(f.thrown).toMatchObject([{ id: 'a#finish', fen: SAC }]);
    expect(findOwn([game('b', 1, 'win', [missed])]).thrown).toEqual([]);
  });

  const found = (n: number): Found => {
    const f = findOwn([game('a', 2, 'loss', [missed, hung])]);
    // Different positions: one position is never asked twice in a session.
    const copies = <T extends { id: string; fen: string }>(m: T) => Array.from({ length: n }, (_, i) => ({ ...m, id: `${m.id}-${i}`, fen: `${m.id}-${i} w - -` }));
    return { wins: copies(f.wins[0]), dangers: copies(f.dangers[0]), thrown: copies(f.thrown[0]) };
  };
  it('mixes a quiet moment in with the wins', () => {
    const kinds = planSession(found(4), {}, null, 0, () => 0.5).steps.map((s) => s.kind);
    expect([...kinds].sort()).toEqual(['danger', 'danger', 'find', 'find', 'finish', 'puzzle', 'puzzle', 'puzzle', 'safe']);
    expect(kinds.slice(0, 3)).toContain('safe');
  });
  it('still works without any games', () => {
    const p = planSession({ wins: [], dangers: [], thrown: [] }, {}, null, 0, () => 0.5);
    expect(p.steps.length).toBe(6);
    expect(p.steps.every((s) => s.kind === 'puzzle')).toBe(true);
  });
  it('brings back what was missed and rests what was solved', () => {
    const f = found(5);
    const [a, b] = f.wins;
    let progress = recordAttempt({}, { id: a.id, kind: 'mistake' }, false, false, 0);
    progress = recordAttempt(progress, { id: b.id, kind: 'mistake' }, true, false, 0);
    const ids = (now: number) => planSession(f, progress, null, now, () => 0.5).steps.flatMap((s) => (s.kind === 'find' ? [s.moment.id] : []));
    expect(ids(1)).toContain(a.id);
    expect(ids(1)).not.toContain(b.id);
    expect(ids(FIX_GAP_MS)).toContain(b.id);
  });
  it('takes its questions from different games', () => {
    const f = found(3);
    f.wins.push({ ...f.wins[0], id: 'other#5', fen: 'other w - -' });
    const wins = planSession(f, {}, null, 0, () => 0.5).steps.flatMap((s) => (s.kind === 'find' ? [s.moment.id] : []));
    expect(wins).toContain('other#5');
  });
  it('changes the pattern when there is another one', () => {
    const f = found(3);
    f.wins.push({ ...f.wins[0], id: 'x', fen: 'x w - -', pattern: 'fork' });
    expect(planSession(f, {}, null, 0, () => 0.5).pattern).toBe('sacrifice');
    expect(planSession(f, {}, 'sacrifice', 0, () => 0.5).pattern).toBe('fork');
  });
});

const DAY = FIX_GAP_MS / 3;
const card = (over: Partial<NemesisCard> = {}): NemesisCard => ({
  id: 'c', fen: SAC, playerColor: 'w', bestMoveUci: 'b3f7', bestMoveSan: 'Bxf7+', yourBadMoveSan: 'dxc5', bestPv: SAC_LINE, winProbDrop: 27,
  sourceModule: 'review', sourceTitle: 'vs them • move 12', createdAt: 0, dueAt: 0, intervalDays: 0, easeFactor: 2.5, reps: 0, lapses: 0, ...over,
});
const idOf = (s: Step) => (s.kind === 'puzzle' ? 'puzzle' : s.kind === 'recall' ? s.card.id : s.moment.id);

describe('mistakes that come back', () => {
  const base = findOwn([game('a', 2, 'loss', [missed, hung])]);
  const win = (id: string, over = {}) => ({ ...base.wins[0], id, fen: `${id} w - -`, ...over });
  const failed = (at: number) => ({ solves: 0, lastPracticedAt: at });
  const none: Found = { wins: [], dangers: [], thrown: [] };

  it('brings a missed win back even when today is about another pattern', () => {
    const wins = [win('failed#1'), ...['b', 'c', 'd'].map((g) => win(`${g}#1`, { pattern: 'fork' }))];
    const plan = planSession({ ...none, wins }, { 'failed#1': failed(5) }, 'sacrifice', 10, () => 0.5);
    expect(plan.pattern).toBe('fork');
    expect(plan.steps[0]).toMatchObject({ kind: 'find', back: true, moment: { id: 'failed#1' } });
  });

  it('rests 3, 14 and 45 days, then counts as learned; a miss starts over', () => {
    let p: MomentProgress = {};
    let now = 0;
    const solve = (ok: boolean) => (p = recordAttempt(p, { id: 'm', kind: 'mistake' }, ok, false, now));
    solve(true);
    for (const rest of [3, 14, 45]) {
      expect(dueAt(p.m)).toBe(now + rest * DAY);
      // Meeting it earlier elsewhere does not skip a check.
      now += rest * DAY - 1;
      solve(true);
      expect(dueAt(p.m)).toBe(now + 1);
      now += 1;
      solve(true);
    }
    expect(dueAt(p.m)).toBe(Infinity);
    solve(false);
    expect(p.m.solves).toBe(0);
    expect(dueAt(p.m)).toBe(now);
  });

  it('checks moments solved twice before this existed, and leaves their row alone', () => {
    const row = { solves: 2, solvedAt: 0, lastPracticedAt: 0 };
    const p = { 'old#1': row };
    expect(isFixed(row)).toBe(true);
    const at = (now: number) => pickReturns({ ...none, wins: [win('old#1')] }, [], p, now).map(idOf);
    expect(at(13 * DAY)).toEqual([]);
    expect(at(14 * DAY)).toEqual(['old#1']);
    expect(p).toEqual({ 'old#1': { solves: 2, solvedAt: 0, lastPracticedAt: 0 } });
  });

  it('works through a backlog three at a time, missed ones first, then the longest waiting', () => {
    const wins = Array.from({ length: 30 }, (_, i) => win(`g${i}#1`));
    const p: MomentProgress = Object.fromEntries(wins.map((w, i) => [w.id, { solves: 2, solvedAt: i, lastPracticedAt: i }]));
    p['g20#1'] = failed(50);
    const deck = Array.from({ length: 5 }, (_, i) => card({ id: `c${i}`, fen: SAC.replace(' w kq', i % 2 ? ' w k' : ' w q'), lapses: 1 }));
    const now = 100 * DAY;
    expect(pickReturns({ ...none, wins }, [], p, now).map(idOf)).toEqual(['g20#1', 'g0#1', 'g1#1']);
    const plan = planSession({ ...none, wins }, p, null, now, () => 0.5, deck);
    expect(plan.steps.filter((s) => s.back)).toHaveLength(3);
    expect(plan.steps.filter((s) => s.kind === 'recall').length).toBeLessThanOrEqual(2);
    expect(plan.steps.length).toBeLessThanOrEqual(9);
  });

  it('finds a due moment in a game older than the ones read for new moments', () => {
    const other = move(new Chess().fen(), 'e2e4', 11, {});
    const games = [game('old', 0, 'win', [missed]), ...Array.from({ length: 70 }, (_, i) => game(`n${i}`, i + 1, 'win', [other]))];
    expect(findOwn(games).wins).toEqual([]);
    const f = findOwn(games, { 'old#23': failed(0) });
    expect(f.wins).toMatchObject([{ id: 'old#23', old: true }]);
    expect(planSession(f, { 'old#23': failed(0) }, null, 1, () => 0.5)).toMatchObject({ missed: 0, steps: [{ back: true }, {}, {}, {}] });
  });

  it('keeps the history when the same mistake is in a newer game', () => {
    const games = [game('new', 10, 'win', [missed]), game('old', 1, 'win', [missed])];
    expect(findOwn(games, { 'old#23': failed(5) }).wins[0].id).toBe('old#23');
    expect(findOwn(games, { 'old#23': { solves: 1, solvedAt: 20, lastPracticedAt: 20 } }).wins[0].id).toBe('old#23');
    // Solved, then made again in a real game: that is a new mistake.
    expect(findOwn(games, { 'old#23': { solves: 1, solvedAt: 5, lastPracticedAt: 5 } }).wins[0].id).toBe('new#23');
  });

  it('keeps one place for the most recent game', () => {
    const wins = [...Array.from({ length: 20 }, (_, i) => win(`o${i}#1`, { playedAt: i })), win('last#9', { playedAt: 99, pattern: 'fork' })];
    const p = Object.fromEntries(['o1#1', 'o2#1', 'o3#1'].map((id) => [id, failed(1)]));
    const plan = planSession({ ...none, wins, latestGame: 'last' }, p, 'fork', 10, () => 0.1);
    expect(plan.steps.map(idOf)).toContain('last#9');
    expect(plan.latest).toEqual({ id: 'last', newest: true });
    expect(planSession({ ...none, wins, latestGame: 'newer' }, p, 'fork', 10, () => 0.1).latest?.newest).toBe(false);
  });

  it('never asks one position twice, whatever list it is on', () => {
    // The win, the thrown game and the saved card are all the same position.
    const plan = planSession(base, {}, null, 10 * DAY, () => 0.5, [card({ lapses: 1 })]);
    const fens = plan.steps.flatMap((s) => stepFen(s) ?? []);
    expect(new Set(fens).size).toBe(fens.length);
    expect(plan.steps[0]).toMatchObject({ kind: 'find', back: true });
    // Resting in My Mistakes: neither due nor new.
    const rest = planSession({ ...base, thrown: [] }, {}, null, 0, () => 0.5, [card({ reps: 1, lastTrainedAt: 0, dueAt: DAY })]);
    expect(rest.steps.map(idOf)).not.toContain('a#23');
  });

  it('asks a saved puzzle or review mistake only when there is a fair question', () => {
    expect(recallTask(card())).toMatchObject({ goal: 'win', line: SAC_LINE.slice(0, 5) });
    const puzzle = card({ sourceModule: 'tactics', bestPv: undefined, bestMoveUci: 'f1e1' });
    expect(recallTask(puzzle)).toMatchObject({ goal: 'win', line: ['f1e1'], story: 'Re1.' });
    const lost = card({ fen: QUEEN_OUT, bestMoveUci: 'b1c3', bestPv: ['b1c3', 'g8f6'], yourBadMoveUci: 'h5e5', replyPv: ['c6e5', 'b1c3'] });
    expect(recallTask(lost)).toMatchObject({ goal: 'safe', line: ['b1c3'] });
    expect(recallTask({ ...lost, replyPv: ['g8f6', 'e5e2'] })).toBeNull();
    expect(recallTask({ ...lost, sourceModule: 'openings' })).toBeNull();
    expect(pickReturns(none, [card({ sourceModule: 'tactics' })], {}, 1)).toMatchObject([{ kind: 'recall', back: true }]);
  });

  it('keeps the full line when a longer puzzle is missed and recalled', async () => {
    await clearAllLocalData();
    const puzzle = {
      id: 'DFSa5',
      fen: '3rr2k/pp4pp/2p1qp2/2b5/6Q1/1PB2R2/1P4PP/4R2K w - - 0 24',
      moves: ['e1e6', 'd8d1', 'c3e1', 'd1e1', 'e6e1', 'e8e1', 'f3f1', 'e1f1'],
      rating: 937,
      themes: ['mateIn3'],
      primary: 'mateIn3',
    };
    const task = puzzleTask(puzzle);
    await savePuzzleMiss(puzzle, { fen: task.fen, bestUci: task.line[0], pv: task.line }, null);
    const [saved] = await db.nemesisCards.toArray();
    expect(recallTask(saved)).toMatchObject({
      goal: 'win',
      line: task.line,
      prize: 'force checkmate',
    });
  });

  it('never repeats the same position right away under another step kind', () => {
    // Same position appears as both a missed win (a#23) and a thrown win (a#finish).
    const solved = { 'a#23': { solves: 1, solvedAt: 0, lastPracticedAt: 0 } };
    const afterSolve = planSession(base, solved, null, DAY, () => 0.5);
    expect(afterSolve.steps.flatMap((s) => stepFen(s) ?? [])).not.toContain(SAC);
    // Learned as a missed win: should not come back as a new finish step either.
    const learned = { 'a#23': { solves: 4, solvedAt: 0, lastPracticedAt: 0 } };
    const afterLearned = planSession(base, learned, null, 100 * DAY, () => 0.5);
    expect(afterLearned.steps.flatMap((s) => stepFen(s) ?? [])).not.toContain(SAC);
  });

  it('counts what came back, and what stayed after two weeks', () => {
    const steps: Step[] = [{ kind: 'puzzle' }, { kind: 'recall', card: card(), back: true, restedMs: 20 * DAY }, { kind: 'recall', card: card(), back: true, restedMs: DAY }];
    expect(tallyReturns(steps, [true, true, false])).toEqual({ returns: { right: 1, of: 2 }, rested: { right: 1, of: 1 } });
    expect(tallyReturns(steps, [true])).toEqual({});
    const row = { mode: 'session' as const, at: 1, score: 1, of: 1, pattern: 'fork' as const };
    expect(stayed([row, { ...row, rested: { right: 1, of: 2 } }])).toEqual({ right: 1, of: 2 });
  });
});

describe('why a move was wrong', () => {
  const LOOSE = '3r2k1/5ppp/8/8/3B4/5N2/5PPP/6K1 w - - 0 1';
  it('gives the reason only when the reply proves it', () => {
    expect(reasonAgainst(LOOSE, 'f3h4', ['d8d4', 'g2g3'])).toBe('Nh4: The knight was guarding your bishop on d4.');
    expect(reasonAgainst(LOOSE, 'f3h4', ['h7h6', 'h4f3'])).toBeNull();
  });
  it('shows it with the punishment, and never the better move', async () => {
    const task: SolveTask = { color: 'w', fen: LOOSE, lead: [], line: ['d4e3'], goal: 'safe', story: 'Be3 was the safe move.' };
    const search: Search = async (fen) => [fen === LOOSE ? line(150, ['d4e3']) : line(-400, ['d8d4', 'g2g3'])];
    const { run } = await start(search, task);
    await run.play('f3', 'h4');
    expect(run.state.note.text).toContain('guarding your bishop on d4');
    expect(run.state.note.text).toContain('They play Rxd4');
    expect(run.state.note.text).not.toContain('Be3');
  });
});

describe('the three numbers', () => {
  it('counts what happened in real games', () => {
    const n = measure([game('a', 2, 'loss', [missed, hung]), game('b', 1, 'win', [{ ...missed, uci: 'b3f7', winProbDrop: 0, sharpness: 20 }])]);
    expect(n).toEqual({ games: 2, winning: { won: 1, of: 2 }, deeper: { found: 1, of: 2 }, given: 0.5, gifts: { taken: 0, of: 0 } });
  });
  it('compares only with enough earlier games at the same speed', () => {
    const games = Array.from({ length: 30 }, (_, i) => game(`g${i}`, i, 'win', [missed]));
    expect(trend(games)?.before?.games).toBe(10);
    expect(trend(games.slice(0, 25))?.before).toBeNull();
    expect(trend([...games.slice(0, 25), { ...games[0], id: 'z', timeClass: 'blitz' }])?.now.games).toBe(20);
    expect(trend([])).toBeNull();
  });
});

const TASK: SolveTask = { color: 'w', fen: SAC, lead: [], line: SAC_LINE.slice(0, 5), goal: 'win', story: 'story', prize: 'win a queen' };
const start = async (search: Search, task = TASK) => {
  const done: boolean[] = [];
  const run = new SolveRun({ task, search, paceMs: 0, onDone: (s) => done.push(s) });
  await run.start();
  return { run, done };
};
const never: Search = () => Promise.reject(new Error('not needed'));

describe('solving a position', () => {
  it('plays the whole idea out, not just its first move', async () => {
    const { run, done } = await start(never);
    await run.play('b3', 'f7');
    expect(run.state.phase).toBe('you');
    await run.play('f3', 'e5');
    await run.play('e5', 'd7');
    expect(run.state).toMatchObject({ phase: 'done', solved: true, note: { text: 'story' } });
    expect(done).toEqual([true]);
  });
  it('takes a wrong move back, says what there is to win, then helps', async () => {
    const search: Search = async (fen) => [fen === SAC ? line(800, SAC_LINE) : line(100, ['a6c5', 'a1b1'])];
    const { run, done } = await start(search);
    await run.play('d4', 'c5');
    expect(run.state).toMatchObject({ phase: 'you', fen: SAC, misses: 1, help: [] });
    expect(run.state.note.text).toContain('You can win a queen.');
    await run.play('d4', 'c5');
    expect(run.state.help).toEqual(['b3']);
    await run.play('d4', 'c5');
    expect(run.state).toMatchObject({ phase: 'done', solved: false });
    expect(done).toEqual([false]);
  });
  it('accepts another move that wins', async () => {
    const search: Search = async (fen) => [fen === SAC ? line(800, SAC_LINE) : line(760, ['e8c8', 'e5d7', 'd8d7', 'a1b1'])];
    const { run } = await start(search);
    await run.play('f3', 'e5');
    expect(run.state).toMatchObject({ phase: 'done', solved: true });
  });
  it('does not accept a quiet move in a won position', async () => {
    const search: Search = async (fen) => [fen === SAC ? line(800, SAC_LINE) : line(780, ['e7e6', 'g1h1'])];
    const { run } = await start(search);
    await run.play('g1', 'h1');
    expect(run.state).toMatchObject({ phase: 'you', misses: 1 });
  });
  it('accepts a safe move only under the shared SAFE_DROP limit', async () => {
    const safeTask: SolveTask = { ...TASK, goal: 'safe', line: ['b3f7'], story: 'Bxf7+ was safe.' };
    // +10cp (~50.9%) -> -70cp (~43.6%) is ~7.3 points lost (< 8): accepted.
    const okSearch: Search = async (fen) => [fen === SAC ? line(10, ['b3f7']) : line(-70, ['a7a6', 'g1h1'])];
    const ok = await start(okSearch, safeTask);
    await ok.run.play('g1', 'h1');
    expect(ok.run.state).toMatchObject({ phase: 'done', solved: true });
    // +10cp (~50.9%) -> -100cp (~40.9%) is ~10 points lost (>= 8): rejected.
    const badSearch: Search = async (fen) => [fen === SAC ? line(10, ['b3f7']) : line(-100, ['a7a6', 'g1h1'])];
    const bad = await start(badSearch, safeTask);
    await bad.run.play('g1', 'h1');
    expect(bad.run.state).toMatchObject({ phase: 'you', misses: 1 });
  });
  it('stops cleanly when the engine fails', async () => {
    const { run } = await start(never);
    await run.play('g1', 'h1');
    expect(run.state.phase).toBe('error');
  });
  it('records the miss when Show me starts even if skipped mid-animation', async () => {
    const done: boolean[] = [];
    const run = new SolveRun({ task: TASK, search: never, paceMs: 50, onDone: (s) => done.push(s) });
    await run.start();
    const showing = run.show();
    run.dispose();
    await showing;
    expect(done).toEqual([false]);
  });
  it('reads a bank puzzle', () => {
    const t = puzzleTask({ id: 'x', fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR b KQkq - 3 3', moves: ['a7a6', 'f3f7'], rating: 500, themes: ['mateIn1'], primary: 'mateIn1' });
    expect(t).toMatchObject({ color: 'w', line: ['f3f7'], story: 'Qxf7#: checkmate.' });
  });
});

describe('spotting the danger', () => {
  const danger = findOwn([game('a', 2, 'loss', [hung])]).dangers[0];
  it('asks about the piece the move in the game gave away', async () => {
    const t = await threatOf(danger, async () => [line(0, ['g8f6'])], () => false);
    expect(t).toMatchObject({ when: 'after', fen: AFTER_QXE5, targets: ['e5'], from: 'c6' });
  });
  it('notices a threat that was already there', async () => {
    // Black's g6 already attacks the queen; White develops and loses it.
    const fen = 'rnbqkbnr/pppp1p1p/6p1/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 0 3';
    const m = move(fen, 'b1c3', 25, { winProbDrop: 45, bestMoveUci: 'h5f3', bestPv: ['h5f3', 'g8f6'], replyPv: ['g6h5', 'g1f3'] });
    const d = findOwn([game('a', 2, 'loss', [m])]).dangers[0];
    const t = await threatOf(d, async () => [line(-900, ['g6h5', 'g1f3'])], () => false);
    expect(t).toMatchObject({ when: 'before', targets: ['h5'], story: 'gxh5. They win a queen.' });
  });
  it('never passes the turn out of check', () => {
    expect(passTurn('rnb1kbnr/pppp1ppp/8/4p3/5PPq/8/PPPPP2P/RNBQKBNR w KQkq - 1 3')).toBeNull();
    expect(passTurn(QUEEN_OUT)?.split(' ')[1]).toBe('b');
  });
  it('points at the king when it is mate', () => {
    const mate: EngineLine = { ...line(0, ['d8h4']), score: { type: 'mate', value: -1 } };
    expect(lineTargets('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', mate, 'b')).toContain('e1');
  });
});
