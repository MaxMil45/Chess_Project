import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { clearAllLocalData, exportAllData, importAllData } from '../src/db/database';
import { CLEAR_DROP, isSafeDrop, SAFE_DROP, type Search } from '../src/features/arcade/engine';
import { loadProgress, recordAttempt } from '../src/features/arcade/moments';
import { apart, confirm, findChecks, hasSafeMove, judgeSafe, pickRun, RUN_LENGTH, type Check, type Ready } from '../src/features/arcade/quickCheck';
import { measure } from '../src/features/session/plan';
import { QuickCheckRun } from '../src/features/arcade/quickCheckRun';
import type { AnalyzedMove, Color, EngineLine, ReviewedGame } from '../src/types/chess';
import { soundFX } from '../src/utils/sound';

beforeAll(() => {
  soundFX.enabled = false;
});

/** 1.e4 e5 2.Qh5 Nc6: taking on e5 loses the queen. */
const QUEEN_OUT = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3';
/** The queen can come to h4, where Nf3 hits it. Harmless. */
const QUEEN_HOME = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2';
/** Bxc6 swaps bishop for knight. */
const SPANISH = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';

const move = (fenBefore: string, uci: string, ply: number, extra: Partial<AnalyzedMove>): AnalyzedMove => {
  const c = new Chess(fenBefore);
  const mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4) });
  return {
    ply, san: mv.san, uci, fenBefore, fenAfter: c.fen(), color: mv.color, winProbBefore: 50, winProbDrop: 0,
    evalAfter: { type: 'cp', value: 0 }, classification: 'good', ...extra,
  };
};
const hung = (ply = 21) => move(QUEEN_OUT, 'h5e5', ply, { winProbDrop: 45, replyPv: ['c6e5', 'b1c3'] });
const swap = (ply = 23) => move(SPANISH, 'b5c6', ply, { replyPv: ['d7c6', 'd2d3'] });
const game = (id: string, moves: AnalyzedMove[], userColor: Color = 'w'): ReviewedGame => {
  const filler = Array.from({ length: 10 }, (_, i) => move(new Chess().fen(), 'e2e4', i + 1, { classification: 'book' }));
  return { id, source: 'pgn', pgn: '', userColor, white: 'A', black: 'B', result: 'loss', playedAt: 1, depth: 12, analyzedAt: 1, moves: [...filler, ...moves] };
};

describe('gifts taken in real games', () => {
  const gift = move(QUEEN_HOME, 'd8h4', 20, { winProbDrop: 45, replyPv: ['f3h4', 'g8f6'] });
  const take = move(gift.fenAfter, 'f3h4', 21, {});
  const miss = move(gift.fenAfter, 'a2a3', 21, { winProbDrop: 42 });

  it('counts each opportunity, including equally good alternatives', () => {
    const games = [take, miss, { ...miss, winProbDrop: 4 }].map((reply, i) => game(String(i), [gift, reply]));
    expect(measure(games).gifts).toEqual({ taken: 2, of: 3 });
  });

  it('excludes unanswered, unscored and ineligible moves', () => {
    expect(measure([
      game('last', [gift]),
      game('unknown', [gift, { ...miss, winProbDrop: undefined }]),
      game('book', [{ ...gift, classification: 'book' }, take]),
      game('capture', [hung(), move(hung().fenAfter, 'c6e5', 22, {})], 'b'),
    ]).gifts).toEqual({ taken: 0, of: 0 });
  });
});

describe('finding questions', () => {
  it('calls a hung queen unsafe and an even swap safe', () => {
    const found = findChecks([game('a', [hung(), swap()])]);
    expect(found).toMatchObject([
      { id: 'a#21', kind: 'safe', trap: true, look: 'capture' },
      { id: 'a#23', kind: 'safe', trap: false, look: 'capture' },
    ]);
  });
  it('sees the same mistake as a gift from the other side', () => {
    const quiet = move(QUEEN_HOME, 'd8h4', 21, { winProbDrop: 45, replyPv: ['f3h4', 'g8f6'] });
    expect(findChecks([game('a', [quiet], 'w')])).toMatchObject([{ kind: 'slip', trap: true, color: 'w', look: 'attacked' }]);
    // Their captures are left out: there is nearly always something to take back.
    expect(findChecks([game('a', [hung()], 'b')])).toEqual([]);
  });
  it('leaves out book moves, early moves, decided games and moves that tempt nobody', () => {
    const none = (m: AnalyzedMove) => expect(findChecks([game('a', [m])])).toEqual([]);
    none({ ...hung(), classification: 'book' });
    none(hung(7));
    none({ ...hung(), winProbBefore: 95 });
    none({ ...hung(), winProbBefore: 5 });
    // Only two pawns to win.
    none(move('4k3/2r5/8/8/8/2P5/2P1K3/8 w - - 0 40', 'e2f3', 21, { winProbDrop: 20, replyPv: ['c7c3', 'f3e4', 'c3c2', 'e4d4'] }));
    none(move(new Chess().fen(), 'a2a3', 21, { replyPv: ['a7a6', 'b2b3'] }));
  });
});

/** Many questions of every sort, `per` of each in each game. */
const pool = (games: number, per = 1): Check[] => {
  const [trap, safe] = findChecks([game('a', [hung(), swap()])]);
  return Array.from({ length: games }, (_, g) =>
    Array.from({ length: per }, (_, k) =>
      (['safe', 'slip'] as const).flatMap((kind) => [trap, safe].map((c): Check => ({ ...c, kind, id: `g${g}#${k}${kind}${c.trap}`, game: `g${g}` })))
    ).flat()
  ).flat();
};
/** A repeatable random number. */
const seeded = (s: number) => () => ((s = (s * 16807) % 2147483647) & 0xffff) / 0x10000;

describe('choosing a run', () => {
  it('has ten questions, four to six traps, both sorts, and never two in a row from one game', () => {
    const seen = new Set<number>();
    for (let s = 1; s <= 300; s++) {
      const { questions: q } = pickRun(pool(12), {}, 0, seeded(s));
      expect(q).toHaveLength(RUN_LENGTH);
      const traps = q.filter((c) => c.trap).length;
      seen.add(traps);
      for (const kind of ['safe', 'slip']) {
        const own = q.filter((c) => c.kind === kind);
        const bad = own.filter((c) => c.trap).length;
        expect(bad).toBeGreaterThanOrEqual(2);
        expect(own.length - bad).toBeGreaterThanOrEqual(2);
      }
      q.forEach((c, i) => i > 0 && expect(c.game).not.toBe(q[i - 1].game));
      expect(new Set(q.map((c) => c.id)).size).toBe(RUN_LENGTH);
    }
    expect([...seen].sort()).toEqual([4, 5, 6]);
  });
  it('scores the same answer every time at 60% or less', () => {
    for (let s = 1; s <= 300; s++) {
      const { questions: q } = pickRun(pool(12), {}, 0, seeded(s));
      const traps = q.filter((c) => c.trap).length;
      expect(Math.max(traps, q.length - traps) / q.length).toBeLessThanOrEqual(0.6);
    }
  });
  it('gets shorter with few games, and stays balanced', () => {
    for (let s = 1; s <= 50; s++) {
      const { questions: q } = pickRun(pool(2).filter((c) => !c.trap || c.game === 'g0'), {}, 0, seeded(s));
      expect(q.length).toBeGreaterThan(0);
      expect(q.length).toBeLessThan(RUN_LENGTH);
      q.forEach((c, i) => i > 0 && expect(c.game).not.toBe(q[i - 1].game));
    }
    expect(pickRun([], {}, 0, Math.random).questions).toEqual([]);
    // Without a single trap "safe" would always be right.
    expect(pickRun(pool(9).filter((c) => !c.trap), {}, 0, Math.random).questions).toEqual([]);
  });
  it('shows safe moves that look like the unsafe ones', () => {
    const checks = pool(12).map((c, i): Check => (c.trap ? { ...c, look: 'quiet' } : { ...c, look: i % 8 < 4 ? 'quiet' : 'capture' }));
    expect(pickRun(checks, {}, 0, seeded(3)).questions.every((c) => c.look === 'quiet')).toBe(true);
  });
  it('brings back at most one old question of each sort, and rests the solved ones', () => {
    const checks = pool(12);
    const failed = checks.filter((c) => c.game < 'g5').reduce((p, c) => recordAttempt(p, { id: c.id, kind: 'mistake' }, false, false, 0), {});
    const old = pickRun(checks, failed, 1, seeded(5)).questions.filter((c) => c.id in failed);
    expect(old).toHaveLength(4);
    const solved = checks.reduce((p, c) => recordAttempt(p, { id: c.id, kind: 'mistake' }, true, false, 0), {});
    expect(pickRun(checks, solved, 1, seeded(5)).questions).toEqual([]);
  });
  it('places what it can when one game dominates', () => {
    const g = (s: string) => [...s].map((x) => ({ game: x }));
    expect(apart(g('aaab')).map((c) => c.game).join('')).toBe('aba');
    expect(apart(g('abcaa')).map((c) => c.game).join('')).toBe('abaca');
    expect(apart(g('ab'), 'a').map((c) => c.game).join('')).toBe('ba');
  });
});

const line = (value: number, pv: string[]): EngineLine => ({ multipv: 1, depth: 18, score: { type: 'cp', value }, pv, uciMove: pv[0] });
const after = (c: Check) => c.fenAfter.split(' ')[0];
/** White is level before every move. After Qxe5 the queen is lost; after Bxc6 nothing is. */
const engine: Search = async (fen) => {
  if (fen.includes('4Q3') && fen.split(' ')[1] === 'b') return [line(-800, ['c6e5', 'b1c3', 'g8f6', 'd2d4'])];
  if (fen.split(' ')[1] === 'b' && fen.includes('p1B5')) return [line(10, ['d7c6', 'd2d3']), line(20, ['b7c6', 'd2d3'])];
  if (fen.split(' ')[1] === 'b') return [line(-20, [new Chess(fen).moves({ verbose: true }).map((m) => m.from + m.to)[0]])];
  return [line(10, [new Chess(fen).moves({ verbose: true }).map((m) => m.from + m.to)[0]])];
};
const [TRAP, SWAP] = findChecks([game('a', [hung(), swap()])]);
const never = () => false;

describe('looking deeper before asking', () => {
  it('keeps a question that holds up, with the pieces at risk and the answer', async () => {
    expect(await confirm(TRAP, engine, never)).toMatchObject({ targets: ['e5'], line: ['c6e5'], story: 'Nxe5. They win a queen.' });
    const safe = await confirm(SWAP, engine, never);
    expect(safe?.story).toMatch(/^If (bxc6|dxc6), both sides have taken something, and you lose nothing\.$/);
  });
  it('drops it when the deeper look disagrees', async () => {
    expect(await confirm(TRAP, async () => [line(0, ['g8f6', 'd2d3'])], never)).toBeNull();
    // "Safe", but it loses a knight after all.
    expect(await confirm(SWAP, async (fen) => (after(SWAP) === fen.split(' ')[0] ? [line(-500, ['d7c6', 'f3e5', 'd8d4', 'e1g1', 'd4e5', 'd2d3'])] : [line(10, ['b5c6'])]), never)).toBeNull();
    // The best reply wins nothing, but one that is just as good wins a pawn.
    expect(await confirm(SWAP, async (fen) => (after(SWAP) === fen.split(' ')[0] ? [line(0, ['d7c6', 'd2d3']), line(5, ['d7c6', 'a2a3', 'd8g5', 'b1c3', 'g5g2', 'h1g1'])] : [line(10, ['b5c6'])]), never)).toBeNull();
  });
});

const run = async (questions: Check[], search = engine, spares: Check[] = []) => {
  const saved: [string, boolean][] = [];
  const r = new QuickCheckRun({ run: { questions, spare: () => spares.shift() ?? null }, search, paceMs: 0, onResult: (c, right) => saved.push([c.id, right]) });
  await r.start();
  return { r, saved };
};
const settle = () => new Promise((res) => setTimeout(res, 20));

describe('playing a run', () => {
  const other: Check = { ...SWAP, id: 'b#1', game: 'b' };
  /** The board as the question is asked must not say more for a trap than for a safe move. */
  it('asks both sorts with the same words and marks', async () => {
    const ask = async (c: Check) => {
      const { r } = await run([c]);
      return { ...r.state, check: null, fen: '', lastMove: null, arrow: r.state.arrow !== null, note: { ...r.state.note, text: r.state.note.text.replace(c.san, 'X') } };
    };
    expect(await ask(TRAP)).toEqual(await ask(SWAP));
    const slip = (c: Check): Check => ({ ...c, kind: 'slip', color: 'b' });
    expect(await ask(slip(TRAP))).toEqual(await ask(slip(SWAP)));
  });
  it('wants the piece at risk, not only "not safe"', async () => {
    const { r, saved } = await run([TRAP]);
    r.answer(true);
    expect(r.state).toMatchObject({ phase: 'tap', fen: TRAP.fenAfter });
    r.tap('a1');
    expect(r.state).toMatchObject({ phase: 'tap', help: ['c6'] });
    r.tap('e5');
    expect(r.state).toMatchObject({ phase: 'done', right: true, note: { text: 'Yes. They play Nxe5. They win a queen.' } });
    expect(saved).toEqual([['a#21', true]]);
    await settle();
    expect(r.trail().steps.map((s) => s.san).slice(-2)).toEqual(['Qxe5+', 'Nxe5']);
  });
  it('shows a wrong answer, asks once more at the end, and keeps only the first answer', async () => {
    const { r, saved } = await run([TRAP, other]);
    r.answer(false);
    expect(r.state).toMatchObject({ phase: 'done', right: false });
    await settle();
    expect(r.state.fen.split(' ')[0]).not.toBe(TRAP.fen.split(' ')[0]);
    await r.next();
    expect(r.state).toMatchObject({ number: 2, total: 2, again: false });
    r.answer(false);
    expect(r.isLast).toBe(false);
    await r.next();
    expect(r.state).toMatchObject({ phase: 'ask', again: true, fen: TRAP.fen });
    r.answer(true);
    r.tap('e5');
    expect(r.isLast).toBe(true);
    await r.next();
    expect(r.state.phase).toBe('over');
    expect(r.state.results.map((x) => x.right)).toEqual([false, true]);
    expect(saved).toEqual([['a#21', false], ['b#1', true]]);
  });
  it('lets the player win what was given away, or see that nothing was', async () => {
    const slip = (c: Check): Check => ({ ...c, kind: 'slip', color: 'b' });
    const { r } = await run([slip(TRAP)]);
    r.answer(true);
    await r.play('f8', 'e7');
    expect(r.state).toMatchObject({ phase: 'win', help: ['c6'], fen: TRAP.fenAfter });
    void r.play('c6', 'e5');
    expect(r.state).toMatchObject({ phase: 'done', right: true });
    const quiet = await run([slip(SWAP)]);
    quiet.r.answer(true);
    expect(quiet.r.state.note.text).toBe('Show it. Play the move.');
    await quiet.r.play('d8', 'g5');
    expect(quiet.r.state).toMatchObject({ phase: 'done', right: false });
    expect(quiet.r.state.note.text).toContain('There was nothing to win here.');
  });
  it('replaces a rejected question, or goes on without it', async () => {
    const wrong: Check = { ...TRAP, trap: false, id: 'bad', game: 'c' };
    const { r } = await run([wrong], engine, [other]);
    expect(r.state.check?.id).toBe('b#1');
    expect(r.rejected).toBe(1);
    const gone = await run([wrong, other]);
    expect(gone.r.state).toMatchObject({ check: { id: 'b#1' }, number: 1, total: 1 });
    expect((await run([wrong])).r.state.phase).toBe('over');
  });
  it('never shows two in a row from one game, also after replacing', async () => {
    const { r } = await run([TRAP, { ...SWAP }, other]);
    r.answer(true);
    r.tap('e5');
    await r.next();
    expect(r.state.check?.id).toBe('b#1');
  });
  it('says so when the engine stops', async () => {
    const quiet = console.error;
    console.error = () => {};
    const { r } = await run([TRAP], () => Promise.reject(new Error('gone')));
    console.error = quiet;
    expect(r.state.phase).toBe('error');
  });
});

describe('now find a safe one', () => {
  const BEST = line(10, ['h5f3', 'g8f6', 'b1c3', 'f8e7']);
  /** What they answer after each move: the queen on f7 is lost too, g4 loses a pawn, h3 drops 25 points and nothing else. */
  const replies: Record<string, EngineLine> = {
    h5f7: line(-800, ['e8f7', 'b1c3', 'g8f6', 'd2d4']),
    b1c3: line(0, ['g8f6', 'h5f3', 'f8e7', 'd2d3']),
    a2a4: line(-90, ['g8f6', 'h5e2', 'f6e4', 'd2d3', 'e4f6', 'b1c3']),
    h2h3: line(-300, ['g8f6', 'h5f3', 'f8e7', 'd2d3']),
  };
  const at = (uci: string) => move(QUEEN_OUT, uci, 1, {}).fenAfter;
  const judge: Search = async (fen, depth, n, stop) => {
    if (fen === QUEEN_OUT) return [BEST];
    const uci = Object.keys(replies).find((u) => at(u) === fen);
    return uci ? [replies[uci]] : engine(fen, depth, n, stop);
  };
  const spotted = async (search = judge) => {
    const x = await run([TRAP, { ...SWAP, id: 'b#1', game: 'b' }], search);
    x.r.answer(true);
    x.r.tap('e5');
    return x;
  };

  it('judges any move with the drill’s own test, and is kind about what is not unsafe', async () => {
    const ready = (await confirm(TRAP, judge, never))!;
    expect(hasSafeMove(ready)).toBe(true);
    expect(await judgeSafe(ready, 'h5f7', judge, never)).toMatchObject({ kind: 'unsafe', text: 'Qxf7+ is not safe. They play Kxf7. They win a queen.' });
    expect(await judgeSafe(ready, 'b1c3', judge, never)).toMatchObject({ kind: 'safe', text: 'Yes, Nc3 is safe. Their best reply is Nf6, and you lose nothing.' });
    expect(await judgeSafe(ready, 'a2a4', judge, never)).toMatchObject({ kind: 'but', text: expect.stringContaining('costs a little') });
    expect(await judgeSafe(ready, 'h2h3', judge, never)).toMatchObject({ kind: 'but', text: expect.stringContaining('Qf3 is stronger') });
    // The best move and the move in question are known already.
    const silent: Search = () => Promise.reject(new Error('not needed'));
    expect(await judgeSafe(ready, 'h5f3', silent, never)).toMatchObject({ kind: 'safe' });
    expect(await judgeSafe(ready, 'h5e5', silent, never)).toMatchObject({ kind: 'unsafe' });
    // No answer is no verdict.
    expect(await judgeSafe(ready, 'b1c3', async () => null, never)).toBeNull();
  });
  it('is left out when there is nothing to find', async () => {
    const ready = (await confirm(TRAP, judge, never))!;
    expect(hasSafeMove({ ...ready, best: line(-500, ['h5f3', 'c6d4', 'b1c3', 'd4f3', 'g1f3', 'd7d6']) })).toBe(false);
    expect(hasSafeMove({ ...ready, best: { ...BEST, score: { type: 'mate', value: -3 } } })).toBe(false);
    expect(hasSafeMove({ ...ready, check: SWAP })).toBe(false);
    // The king in the corner has one other move at most.
    const few: Check = { ...TRAP, fen: '7k/8/8/8/8/1q6/8/K7 w - - 0 1', uci: 'a1b1' };
    expect(hasSafeMove({ ...ready, check: few })).toBe(false);
  });
  it('comes after the result, accepts a safe move and changes nothing that is counted', async () => {
    const { r, saved } = await spotted();
    expect(r.state).toMatchObject({ phase: 'done', right: true, canFind: true });
    r.findSafe();
    expect(r.state).toMatchObject({ phase: 'find', fen: TRAP.fen });
    await settle();
    expect(r.state.fen).toBe(TRAP.fen);
    await r.playSafe('h5', 'f7');
    expect(r.state).toMatchObject({ phase: 'find', fen: TRAP.fen, help: ['h5'] });
    await r.playSafe('b1', 'c3');
    expect(r.state).toMatchObject({ phase: 'done', canFind: false, note: { tone: 'good' } });
    expect(saved).toEqual([['a#21', true]]);
    expect(r.state.results).toHaveLength(1);
    await r.next();
    expect(r.state).toMatchObject({ check: { id: 'b#1' }, number: 2 });
  });
  it('shows a safe move after two unsafe ones, still without counting', async () => {
    const { r, saved } = await spotted();
    r.findSafe();
    await r.playSafe('h5', 'f7');
    await r.playSafe('h5', 'e5');
    expect(r.state).toMatchObject({ phase: 'done', right: true, lastMove: ['h5', 'f3'] });
    expect(r.state.note.text).toContain('Qf3 was safe.');
    expect(saved).toEqual([['a#21', true]]);
    r.answer(false);
    await r.next();
    r.answer(false);
    await r.next();
    expect(r.state.phase).toBe('over');
  });
  it('can be skipped at any time, also while the engine is thinking', async () => {
    const { r } = await spotted((fen, ...rest) => (fen === at('b1c3') ? new Promise(() => {}) : judge(fen, ...rest)));
    r.findSafe();
    void r.playSafe('b1', 'c3');
    expect(r.state.phase).toBe('judging');
    await r.next();
    expect(r.state).toMatchObject({ phase: 'ask', check: { id: 'b#1' } });
  });
  it('uses the shared SAFE_DROP limit between 8 and 15 points of winning chance', async () => {
    expect(SAFE_DROP).toBe(8);
    expect(CLEAR_DROP).toBe(15);
    expect(isSafeDrop(7.9)).toBe(true);
    expect(isSafeDrop(8)).toBe(false);
    // +10cp (~50.9%) -> -100cp (~40.9%) is ~10 points lost with no material lost: not 'safe'.
    const slip = line(-100, ['g8f6', 'h5f3', 'f8e7', 'd2d3']);
    const slipSearch: Search = async (fen, depth, n, stop) =>
      fen === QUEEN_OUT ? [BEST] : fen === at('h2h3') ? [slip] : engine(fen, depth, n, stop);
    const ready = (await confirm(TRAP, slipSearch, never))!;
    expect(await judgeSafe(ready, 'h2h3', slipSearch, never)).toMatchObject({ kind: 'but', text: expect.stringContaining('Qf3 is stronger') });
  });
  it('supports Show me during find and judging without counting or double-triggering', async () => {
    const { r, saved } = await spotted((fen, ...rest) => (fen === at('b1c3') ? new Promise(() => {}) : judge(fen, ...rest)));
    r.findSafe();
    void r.playSafe('b1', 'c3');
    expect(r.state.phase).toBe('judging');
    r.showSafe();
    r.showSafe();
    expect(r.state).toMatchObject({ phase: 'done', right: true, note: { tone: 'info', text: 'Qf3 was safe.' } });
    await settle();
    expect(r.state.lastMove).toEqual(['h5', 'f3']);
    expect(saved).toEqual([['a#21', true]]);
    expect(r.state.results).toHaveLength(1);
  });
  it('handles promotion and playing as Black in find-a-safe-one', async () => {
    // Black can promote on a1 or blunder with the rook.
    const promoFen = '4k3/8/8/8/8/8/p6r/5K2 b - - 0 1';
    const promoBest = line(-900, ['a2a1q', 'f1e1', 'h2h3']);
    const promoTrap = move(promoFen, 'h2h1', 21, { winProbDrop: 60, replyPv: ['f1e2', 'a2a1q'] });
    const blackCheck: Check = { ...TRAP, id: 'blk#1', game: 'blk', color: 'b', fen: promoFen, fenAfter: promoTrap.fenAfter, uci: 'h2h1', san: 'Rh1+' };
    const blackReady: Ready = { check: blackCheck, best: promoBest, reply: line(100, ['f1e2', 'h1h2']), line: ['f1e2'], story: 'Ke2.', targets: ['h1'] };
    expect(hasSafeMove(blackReady)).toBe(true);
    expect(await judgeSafe(blackReady, 'a2a1q', async () => { throw new Error('known best'); }, never)).toMatchObject({ kind: 'safe', text: expect.stringContaining('a1=Q') });
    expect(await judgeSafe(blackReady, 'a2a1n', async () => [line(-800, ['f1e1'])], never)).toMatchObject({ kind: 'safe', text: expect.stringContaining('a1=N') });
  });
  it('gives no verdict when the engine fails, and goes on', async () => {
    const quiet = console.error;
    console.error = () => {};
    const { r } = await spotted((fen, ...rest) => (fen === at('b1c3') ? Promise.reject(new Error('gone')) : judge(fen, ...rest)));
    r.findSafe();
    await r.playSafe('b1', 'c3');
    console.error = quiet;
    expect(r.state).toMatchObject({ phase: 'find', fen: TRAP.fen, note: { tone: 'info', text: expect.stringContaining('no verdict') } });
    await r.next();
    expect(r.state.phase).toBe('ask');
  });
});

describe('saved progress', () => {
  beforeEach(clearAllLocalData);
  const row = (solves: number, at: number) => ({ solves, lastPracticedAt: at });
  const put = (v: object) => localStorage.setItem('kf-quick-check', JSON.stringify(v));

  it('survives backup and restore, apart from Second Chance', async () => {
    put({ a: row(1, 10), b: row(0, 10) });
    localStorage.setItem('kf-second-chance', JSON.stringify({ a: row(2, 5) }));
    const file = await exportAllData();
    await clearAllLocalData();
    put({ a: row(0, 20), c: row(1, 5) });
    await importAllData(file);
    expect(loadProgress('kf-quick-check')).toEqual({ a: row(0, 20), b: row(0, 10), c: row(1, 5) });
    expect(loadProgress()).toEqual({ a: row(2, 5) });
  });
  it('keeps what is here when an old backup does not have it', async () => {
    const file = await exportAllData();
    expect(file).not.toContain('kf-quick-check');
    put({ a: row(1, 10) });
    await importAllData(file);
    expect(loadProgress('kf-quick-check')).toEqual({ a: row(1, 10) });
  });
});
