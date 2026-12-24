import { beforeAll, describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { lineTargets, type Search } from '../src/features/arcade/engine';
import { FIX_GAP_MS, recordAttempt } from '../src/features/arcade/moments';
import { outcomeOf, patternOf, PATTERNS, pieceList, prize, tellWin } from '../src/features/session/outcome';
import { findOwn, measure, planSession, trend, type Found } from '../src/features/session/plan';
import { puzzleTask } from '../src/features/session/puzzleTask';
import { SolveRun, type SolveTask } from '../src/features/session/solveRun';
import { passTurn, threatOf } from '../src/features/session/threat';
import { THEME_INFO } from '../src/data/puzzleBank';
import type { AnalyzedMove, EngineLine, ReviewedGame } from '../src/types/chess';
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
    const copies = <T extends { id: string }>(m: T) => Array.from({ length: n }, (_, i) => ({ ...m, id: `${m.id}-${i}` }));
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
    f.wins.push({ ...f.wins[0], id: 'other#5' });
    const wins = planSession(f, {}, null, 0, () => 0.5).steps.flatMap((s) => (s.kind === 'find' ? [s.moment.id] : []));
    expect(wins).toContain('other#5');
  });
  it('changes the pattern when there is another one', () => {
    const f = found(3);
    f.wins.push({ ...f.wins[0], id: 'x', pattern: 'fork' });
    expect(planSession(f, {}, null, 0, () => 0.5).pattern).toBe('sacrifice');
    expect(planSession(f, {}, 'sacrifice', 0, () => 0.5).pattern).toBe('fork');
  });
});

describe('the three numbers', () => {
  it('counts what happened in real games', () => {
    const n = measure([game('a', 2, 'loss', [missed, hung]), game('b', 1, 'win', [{ ...missed, uci: 'b3f7', winProbDrop: 0, sharpness: 20 }])]);
    expect(n).toEqual({ games: 2, winning: { won: 1, of: 2 }, deeper: { found: 1, of: 2 }, given: 0.5 });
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
  it('stops cleanly when the engine fails', async () => {
    const { run } = await start(never);
    await run.play('g1', 'h1');
    expect(run.state.phase).toBe('error');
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
