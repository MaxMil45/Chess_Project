import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Chess } from 'chess.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import tree from '../src/data/openingTree.json?raw';
import { explainConsequences } from '../src/analysis/consequences';
import { nextTimeTip } from '../src/analysis/mistakeCoach';
import { diagnosePositionalMistake, explainGoodMove } from '../src/analysis/positionalCoach';
import { analyzeGame, describeOpening, parseGame, type ParsedGame } from '../src/features/review/analyzeGame';
import { explainMove, gamePhase, type ExplainInput } from '../src/features/review/explain';
import { TAG_LABEL } from '../src/features/review/gameStats';
import { ReviewCoachCard } from '../src/features/review/ReviewCoachCard';
import type { AnalyzedMove, EvalScore, GamePhase } from '../src/types/chess';
import { tryMoveUci } from '../src/utils/chessHelpers';

const cp = (value: number): EvalScore => ({ type: 'cp', value });
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** What Review says about one move. Lines are UCI moves. */
function explain(fen: string, uci: string, classification: ExplainInput['classification'], more: Partial<ExplainInput> & { best?: string } = {}) {
  const color = fen.split(' ')[1] as 'w' | 'b';
  const san = (u: string) => tryMoveUci(new Chess(fen), u)!.san;
  const best = more.best ?? uci;
  return explainMove({
    fenBefore: fen, color, san: san(uci), uci, classification, drop: 0, bestUci: best, bestSan: san(best), bestPv: [best], replyPv: [],
    evalBefore: cp(0), evalAfter: cp(0), phase: gamePhase(fen, 30), timeTroubleSec: 0, ...more,
  })!;
}
const good = (fen: string, uci: string, phase: GamePhase = 'middlegame') => explainGoodMove(fen, uci, fen.split(' ')[1] as 'w' | 'b', phase) ?? '';
const slip = (fen: string, played: string, best: string, reply: string, phase: GamePhase = 'middlegame', lostPawn = false) => {
  const c = new Chess(fen);
  const bestSan = tryMoveUci(new Chess(fen), best)!.san;
  const playedSan = tryMoveUci(c, played)!.san;
  return diagnosePositionalMistake({
    fenBefore: fen, color: fen.split(' ')[1] as 'w' | 'b', playedUci: played, playedSan, bestUci: best, bestSan, replyUci: reply, phase, lostPawn,
  }).reason;
};

describe('book moves', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', async () => new Response(tree));
  });
  afterEach(() => vi.unstubAllGlobals());

  /** Every position is level and the first legal move is best. */
  const review = async (fen: string | null, ...sans: string[]) => reviewAt(0, fen, ...sans);
  const reviewAt = async (score: number, fen: string | null, ...sans: string[]) => {
    const c = fen ? new Chess(fen) : new Chess();
    for (const s of sans) c.move(s);
    return (await analyzeGame(parseGame(c.pgn()) as ParsedGame, {
      depth: 12, engines: 1, isCancelled: () => false, onProgress: () => {},
      withEngine: (_lease, work) => work({
        ready: async () => true,
        search: async (f) => new Chess(f).moves({ verbose: true }).slice(0, 2).map((m, i) => ({ multipv: i + 1, depth: 12, score: cp(score), pv: [m.lan], uciMove: m.lan })),
      }),
    }))!;
  };
  const G4 = 'r1bq1rk1/ppppnppp/2n5/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 6';

  it('are not found in a game from a set-up position', async () => {
    for (const [fen, san] of [
      [G4, 'g4'],
      ['6k1/8/8/8/8/2K5/1P6/R7 w - - 99 98', 'b4'],
      // The usual pieces, but without the right to castle, or with Black to move, it is another game.
      [START.replace('KQkq', '-'), 'e4'],
      [START.replace(' w ', ' b '), 'e5'],
    ]) {
      const [move] = await review(fen, san);
      expect(move.classification, san).not.toBe('book');
      expect(await describeOpening([move])).toEqual({ name: null, exit: null });
    }
  });

  it('are found from the normal start, also when the game spells it out', async () => {
    for (const fen of [null, START, START.replace('0 1', '0 5')]) {
      const moves = await review(fen, 'e4', 'e5', 'Nf3');
      expect(moves.map((m) => m.classification)).toEqual(['book', 'book', 'book']);
      expect((await describeOpening(moves)).name).toBeTruthy();
    }
  });

  it('copes with a game without moves', async () => {
    expect(await describeOpening([])).toEqual({ name: null, exit: null });
  });

  it('says that a third repetition is what went wrong, and gives no reply to it', async () => {
    const moves = await reviewAt(900, '6k1/8/8/8/8/2K5/1P6/R7 w - - 0 1', 'Ra2', 'Kg7', 'Ra1', 'Kg8', 'Ra2', 'Kg7', 'Ra1', 'Kg8', 'Ra2');
    expect(moves[8]).toMatchObject({ classification: 'blunder', replyPv: [], tags: [] });
    expect(moves[8].reason).toContain('After Ra2 a draw can be claimed: the same position has come up three times.');
    expect(moves[8].reason).not.toContain('your opponent\'s best reply');
    expect(moves[4].reason ?? '').not.toContain('three times');
    expect(moves[4].replyPv).not.toEqual([]);
  });
});

describe('the king tip', () => {
  const KING = 'In an endgame it is often the king.';
  it('is for endgames only', () => {
    expect(nextTimeTip(['piece-activity'], 'endgame')).toContain(KING);
    expect(nextTimeTip(['time-trouble', 'piece-activity'], 'endgame')).toContain(KING);
    expect(nextTimeTip(['piece-activity'], 'opening')).not.toContain(KING);
    expect(nextTimeTip(['piece-activity'], 'middlegame')).not.toContain(KING);
    expect(nextTimeTip(['piece-activity'])).not.toContain(KING);
    expect(nextTimeTip(['hung-piece'], 'endgame')).not.toContain(KING);
  });

  it('has no opposite: nobody is told off for a king in the middle of an endgame', () => {
    const fen = '4k3/8/8/8/8/6P1/r4P2/R3K3 w - - 0 40';
    expect(slip(fen, 'a1d1', 'a1a2', 'a2a1', 'endgame')).not.toContain('still in the center');
    expect(slip('rnbqkbnr/pppp1pp1/7p/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 3', 'b8a6', 'b8c6', 'c4f7', 'opening')).toContain('still in the center');
  });
});

describe('checkmate', () => {
  it('is all there is to say, whatever the grade', () => {
    for (const grade of ['great', 'best', 'book', 'brilliant'] as const) {
      expect(explain('7k/R7/6K1/8/8/8/8/8 w - - 99 90', 'a7a8', grade)).toEqual({ reason: 'Ra8# is checkmate.', tags: [] });
    }
    expect(explain('rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', 'd8h4', 'great').reason).toBe('Qh4# is checkmate.');
    expect(explain('7k/P7/6K1/8/8/8/8/8 w - - 0 90', 'a7a8q', 'best').reason).toBe('a8=Q# is checkmate.');
    // En passant.
    expect(explain('8/6p1/7k/5pP1/7K/8/8/5R1B w - f6 0 1', 'g5f6', 'good').reason).not.toContain('checkmate');
  });

  it('is not claimed for a check or a quiet move', () => {
    expect(explain('6k1/8/8/b7/8/2K5/1P6/R7 w - - 90 98', 'a1a5', 'best').reason).not.toContain('checkmate');
    expect(explain('7k/1R6/6K1/8/8/8/8/8 w - - 0 90', 'b7a7', 'best')?.reason ?? '').not.toContain('checkmate');
  });

  it('is said by the card about a review saved before', () => {
    const nothing = () => {};
    const card = (san: string) => renderToStaticMarkup(createElement(ReviewCoachCard, {
      activeMove: { san, color: 'w', classification: 'great', reason: 'Old text.' } as unknown as AnalyzedMove,
      activeEval: null, bestPreview: null, canShowBest: true, showExplain: false, onToggleExplain: nothing, onToggleBest: nothing, onNext: nothing,
      canNext: false, userColor: 'w', onWatchRefutation: nothing, onWatchBestLine: nothing, onTryIt: nothing, onSavePuzzle: nothing,
      scanning: false, hasGame: true, isAtStart: false,
    }));
    expect(card('Ra8#')).toContain('Ra8# is checkmate.');
    expect(card('Ra8#')).not.toContain('Old text.');
    expect(card('Ra8')).toContain('Old text.');
  });
});

describe('a rook activated onto a file', () => {
  it('has come from a file that was not open', () => {
    expect(good('r5k1/1pp2ppp/8/8/8/8/PPP2PPP/R5K1 w - - 0 20', 'a1d1')).toContain('Activates your rook onto the open d-file');
    expect(good('r5k1/ppp2ppp/8/8/8/8/PPP2PPP/R5K1 b - - 0 20', 'a8d8')).toContain('Activates your rook onto the open d-file');
    expect(good('r5k1/ppp1pppp/8/8/8/8/PPP2PPP/R5K1 w - - 0 20', 'a1e1')).toContain('half-open e-file');
  });

  it('did not just move along it, or from one open file to another', () => {
    expect(good('6k1/8/8/b7/8/2K5/1P6/R7 w - - 90 98', 'a1a5', 'endgame')).toBe('Takes the bishop on a5.');
    for (const [fen, uci] of [
      ['6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 30', 'a1a6'],
      ['r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 30', 'a8a3'],
      ['6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 30', 'd1e1'],
    ]) expect(good(fen, uci)).not.toMatch(/Activates|toward the center/);
    // Already on the rank it is said to reach.
    expect(good('6k1/R4ppp/8/8/8/8/5PPP/6K1 w - - 0 30', 'a7b7')).not.toContain('reaches');
  });

  it('is not advised when the best move stays on the file', () => {
    const fen = '1k1r4/ppp2ppp/2n5/8/8/2N5/PPP2PPP/3R2K1 w - - 0 20';
    expect(slip(fen, 'h2h3', 'd1d5', 'h7h6')).not.toContain('Activate your rooks');
    expect(slip('1k2r3/ppp2ppp/2n5/8/8/2N5/PPP2PPP/R5K1 w - - 0 20', 'h2h3', 'a1d1', 'h7h6')).toContain('Activate your rooks onto open files: Rd1');
  });
});

describe('the only good move', () => {
  const WON = '8/8/4k3/4p3/8/8/4K3/7r b - - 99 90';
  it('says what it kept', () => {
    expect(explain(WON, 'e5e4', 'great', { evalAfter: { type: 'mate', value: -15 } }).reason).toBe('Only move! e4 was the one move that kept your winning position.');
    expect(explain(WON, 'e5e4', 'great', { evalAfter: cp(-900) }).reason).toContain('kept your winning position');
    expect(explain('8/8/4k3/8/4P3/4K3/8/8 b - - 0 60', 'e6e5', 'great', { evalAfter: cp(0) }).reason).toContain('kept the game level');
  });

  it('claims neither when it is neither, or when another move was as good', () => {
    for (const more of [{ evalAfter: cp(-200) }, { evalAfter: cp(200) }, { evalAfter: undefined }, { evalAfter: cp(-900), best: 'h1h2' }]) {
      const { reason } = explain(WON, 'e5e4', 'great', more);
      expect(reason).not.toMatch(/Only move|healthy|winning position|level/);
      expect(reason).toContain('strong');
    }
  });
});

describe('a game that is drawn', () => {
  const ROOK = '6k1/8/8/8/8/2K5/1P6/R7 w - -';
  const lost = (fen: string, uci: string, more = {}) =>
    explain(fen, uci, 'blunder', { best: 'b2b4', evalBefore: cp(900), replyPv: ['g8f7', 'a5a7', 'f7f6'], ...more });

  it('has no next move, and nothing but the draw is blamed', () => {
    expect(lost(`${ROOK} 149 135`, 'c3c4')).toMatchObject({
      reason: 'After Kc4 the game is drawn: each side has made 75 moves without a capture or a pawn move. b4 kept your winning position.', tags: [],
    });
    expect(lost(`${ROOK} 99 98`, 'a1a5')).toMatchObject({
      reason: 'After Ra5 a draw can be claimed: each side has made 50 moves without a capture or a pawn move. b4 kept your winning position.', tags: [],
    });
    expect(lost(`${ROOK} 20 98`, 'a1a5', { repeated: true, replyPv: [] }).reason).toBe(
      'After Ra5 a draw can be claimed: the same position has come up three times. b4 kept your winning position.'
    );
    const stuck = explain('7k/8/6K1/8/8/8/5Q2/8 w - - 4 60', 'f2f7', 'blunder', { best: 'f2f6', evalBefore: cp(900) });
    expect(stuck.reason).toBe('Qf7 draws by stalemate. Your opponent has no legal move and is not in check. Qf6+ kept your winning position.');
    const bare = explain('8/2P5/8/8/8/2K5/8/7k w - - 0 60', 'c7c8b', 'blunder', { best: 'c7c8r', evalBefore: cp(900) });
    expect(bare.reason).toContain('After c8=B the game is drawn: neither side has enough pieces left to give checkmate.');
  });

  it('still has one when the count is not there yet', () => {
    for (const count of [98, 0]) expect(lost(`${ROOK} ${count} 98`, 'a1a5').reason).toContain('your opponent\'s best reply is Kf7');
    // One more on the clock, but the pawn move starts the count again.
    expect(explain(`${ROOK} 99 98`, 'b2b3', 'blunder', { best: 'b2b4', evalBefore: cp(900), replyPv: ['g8f7'] }).reason).toContain('your opponent\'s best reply is Kf7');
  });

  it('keeps a mate the opponent would rather play than claim, until the draw is automatic', () => {
    const fen = (count: number) => `7k/8/8/8/6q1/8/r7/5K2 w - - ${count} 90`;
    const mate = (count: number) => explain(fen(count), 'f1e1', 'mistake', { best: 'f1e1', evalBefore: cp(-900), evalAfter: { type: 'mate', value: -1 }, replyPv: ['g4e2'] }).reason;
    expect(mate(99)).toContain('Qe2#');
    expect(mate(99)).toContain('a draw can be claimed');
    expect(mate(149)).toContain('the game is drawn');
    expect(mate(149)).not.toContain('Qe2#');
  });

  it('is the only thing said about a sound move that ends it', () => {
    expect(explain('8/8/8/3k4/3P4/8/8/3K4 b - - 0 60', 'd5d4', 'best').reason).toBe('After Kxd4 the game is drawn: neither side has enough pieces left to give checkmate.');
    expect(explain('8/8/8/3k4/3PP3/8/8/3K4 b - - 0 60', 'd5d4', 'best').reason).not.toContain('drawn');
  });

  it('leaves nothing behind on the board', () => {
    const risks = (count: number) => explainConsequences({ fen: `r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - ${count} 90`, playedUci: 'e1e2' }).risks.length;
    expect(risks(149)).toBe(0);
    expect(risks(10)).toBeGreaterThan(0);
  });
});

describe('labels', () => {
  it('name no phase, because the same tag is used in all of them', () => {
    for (const label of Object.values(TAG_LABEL)) expect(label).not.toMatch(/opening|middlegame|endgame/i);
  });
});

describe('castling connects the rooks', () => {
  const SAID = /connects your rooks/;
  it('when nothing stands between them', () => {
    const clear = 'r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R';
    for (const uci of ['e1g1', 'e1c1']) expect(good(`${clear} w KQkq - 0 8`, uci)).toMatch(SAID);
    expect(good(`${clear} b KQkq - 0 8`, 'e8g8')).toMatch(SAID);
    expect(slip(`${clear} w KQkq - 0 8`, 'a2a3', 'e1g1', 'a7a6')).toMatch(SAID);
  });

  it('and not when a piece does, or the other rook is gone', () => {
    const packed = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4';
    expect(good(packed, 'e1g1')).toBe('Takes your king out of the center.');
    expect(slip(packed, 'a2a3', 'e1g1', 'g8f6', 'opening')).not.toMatch(SAID);
    expect(good('4k3/8/8/8/8/8/5PPP/4K2R w K - 0 8', 'e1g1')).not.toMatch(SAID);
    expect(good('r2qk2r/pppb1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPP2PPP/R2QK2R b KQkq - 0 8', 'e8g8')).not.toMatch(SAID);
  });
});

describe('a pawn is said to be lost', () => {
  const FEN = 'r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8';
  it('only when a pawn is what the line costs', () => {
    const say = (uci: string, reply: string) => explain(FEN, uci, 'mistake', { best: 'a2a3', bestPv: ['a2a3', 'a7a6', 'h2h3', 'h7h6'], evalBefore: cp(50), evalAfter: cp(-80), replyPv: reply.split(' ') }).reason;
    expect(say('c3b5', 'f6e4 b5a3 e4f6 h2h3')).toContain('You end up losing a pawn.');
    // Two pieces for a rook and a pawn: about one pawn of material, but no pawn is lost.
    expect(say('c4f7', 'f8f7 f3g5 f7e7 h2h3')).not.toContain('losing a pawn');
  });
});

describe('the reply that punishes a slip', () => {
  const FILLER = /overlooks|invades|prophylaxis|active piece play|key squares/;
  const CASTLED = 'r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8';

  it('is told as the capture it is', () => {
    const taken = slip(CASTLED, 'c3b5', 'a2a3', 'f6e4', 'middlegame', true);
    expect(taken).toBe('After Nb5, your opponent can take your pawn on e4 with Nxe4. You end up losing a pawn. a3 was stronger.');
    expect(slip(CASTLED, 'f3e5', 'a2a3', 'c6e5')).toContain('your opponent takes back with Nxe5');
    expect(slip('4k3/8/8/8/1p6/8/P7/4K3 w - - 0 40', 'a2a4', 'e1d2', 'b4a3', 'endgame')).toContain('take your pawn en passant with bxa3');
  });

  it('comes into your half only from outside it', () => {
    expect(slip(CASTLED, 'a2a3', 'd1e2', 'c8g4')).toContain('After a3, Bg4 brings their bishop into your half of the board. Qe2 was stronger.');
    expect(slip('r1bqkbnr/pppp1pp1/2n4p/4p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R b KQkq - 0 4', 'h6h5', 'd7d6', 'f3g5', 'opening')).toContain('into your half');
    const there = slip('r2q1rk1/ppp2ppp/2np1n2/4p3/2B1P1b1/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8', 'a2a3', 'h2h3', 'g4h5');
    expect(there).not.toContain('into your half');
    const moving = slip('r2q1rk1/ppp2ppp/2np1n2/4p3/2B1P1b1/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8', 'a2a3', 'h2h3', 'f6h5');
    expect(moving).not.toContain('into your half');
    for (const text of [there, moving]) expect(text).not.toMatch(FILLER);
  });

  it('hands over a file only to a rook that was not on it', () => {
    const fen = '3r2k1/pp3ppp/8/8/8/8/PP3PPP/R5K1 w - - 0 25';
    expect(slip(fen, 'h2h3', 'g1f1', 'd8d5')).not.toContain('-file');
    expect(slip(fen, 'h2h3', 'g1f1', 'd8e8')).toContain('your opponent can put a rook on the open e-file with Re8');
  });
});

describe('a slip is explained by facts on the board', () => {
  const VAGUE = /pressure|coordinat|contested|initiative|too passive|long-term|counterplay|your opponent gets|challenges the center|dominate|kept control|—/;
  const QUIET = 'r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 0 8';
  const say = (...a: Parameters<typeof slip>) => {
    const text = slip(...a);
    expect(text).not.toMatch(VAGUE);
    return text;
  };

  it('names a trade and who took back', () => {
    const fen = 'r1bq1rk1/ppp2ppp/2np1n2/3Np3/2B1P3/3P1N2/PPP2PPP/R1BQ1RK1 w - - 0 8';
    expect(say(fen, 'd5f6', 'a2a3', 'd8f6')).toBe('Nxf6+ trades your knight for a knight. After Nxf6+, your opponent takes back with Qxf6. That brings their queen off the back rank. a3 was stronger.');
    expect(say(fen, 'd5f6', 'a2a3', 'g7f6')).not.toContain('back rank');
    expect(say('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 3', 'b5c6', 'd2d3', 'd7c6', 'opening')).toMatch(/^Bxc6 gives up your bishop pair for a knight\. After Bxc6, your opponent takes back with dxc6\./);
    // Nobody took back, so it was no trade.
    expect(say(fen, 'd5f6', 'a2a3', 'g8h8')).not.toContain('trades');
  });

  it('says what a quiet reply attacks, and only if it could really take it', () => {
    expect(say('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', 'h2h3', 'f1b5', 'g8f6', 'opening')).toContain('your opponent can play Nf6, which attacks your pawn on e4');
    // The pawn is protected.
    expect(say('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3', 'h2h3', 'g1f3', 'g8f6', 'opening')).toContain('best reply is Nf6');
    // The rook that comes to e2 is pinned to the king, so the pawn on a2 is safe.
    expect(say('4k3/4r3/8/8/8/8/P6P/4R1K1 w - - 0 30', 'h2h3', 'g1f1', 'e7e2', 'endgame')).not.toContain('pawn on a2');
  });

  it('names the pawn a break attacks', () => {
    expect(say(QUIET, 'c4b3', 'h2h3', 'd6d5')).toContain('After Bb3, your opponent has the pawn break d5, which attacks your pawn on e4.');
    // A bishop is worth more than the pawn beside it.
    expect(say(QUIET, 'a2a3', 'h2h3', 'd6d5')).toContain('After a3, your opponent can play d5, which attacks your bishop on c4.');
    expect(say('r1bq1rk1/ppp2ppp/2np1n2/4p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 b - - 0 8', 'g8h8', 'd6d5', 'h2h3')).toContain('d5 was the pawn break to play: it attacks the pawn on e4');
    expect(say(QUIET, 'a2a3', 'h2h3', 'h7h6')).not.toContain('break');
  });

  it('tells a pawn move in the opening what it did', () => {
    expect(say('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', 'c7c6', 'd7d5', 'd2d4', 'opening')).toBe(
      "c6 takes the c6 square away from your knight. After c6, your opponent can play d4, which attacks your pawn on e5. d5 was stronger. It attacks the pawn on e4 with your own pawn, which can open lines for your pieces."
    );
    expect(say('rnbqkb1r/pppppp1p/5np1/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3', 'f2f3', 'e4e5', 'd7d5', 'opening')).toContain("f3 weakens your king's cover: it opens the diagonal from h4 to your king on e1");
  });

  it('names the pawn that is left alone, unless the better move leaves it alone too', () => {
    const fen = '4k3/pp3ppp/8/3p4/2P5/8/PP3PPP/4K3 w - - 0 30';
    expect(say(fen, 'c4c5', 'c4d5', 'e8e7', 'endgame')).not.toContain('isolated');
    expect(say('4k3/pp3ppp/8/2p5/3P4/4P3/PP3PPP/4K3 w - - 0 30', 'd4c5', 'e1e2', 'e8e7', 'endgame')).not.toContain('doubles');
    expect(say('4k3/pp3ppp/8/2p5/3P4/2P5/P4PPP/4K3 w - - 0 30', 'd4c5', 'e1e2', 'e8e7', 'endgame')).toMatch(/^dxc5 (doubles your pawns on the c-file|leaves your pawn on)/);
  });

  it('calls a square protected only by a pawn that could take back, and a pawn a target only in plain sight', () => {
    // The rook on c8 pins the pawn on c4 to the king.
    expect(good('2r3k1/8/5n2/3q4/2P2N2/8/8/2K5 w - - 0 1', 'f4d5', 'endgame')).toBe('Takes the queen on d5.');
    expect(good('6k1/8/5n2/3q4/2P2N2/8/8/2K5 w - - 0 1', 'f4d5', 'endgame')).toContain('a pawn protects it on d5');
    // The bishop on b7 stands between the rook and the pawn on h7.
    expect(good('6k1/1B5p/8/8/8/8/R7/6K1 w - - 0 1', 'a2a7', 'endgame')).not.toContain('aims at');
    expect(good('6k1/7p/8/8/8/8/R7/6K1 w - - 0 1', 'a2a7', 'endgame')).toContain('aims at the pawns still there');
  });

  it('praises a sound move without empty words', () => {
    expect(good('4k3/8/8/8/8/8/8/N3K3 w - - 0 40', 'a1c2', 'opening')).toBe('Develops your knight off the back rank.');
    expect(good('4k3/8/8/8/8/N7/8/4K3 w - - 0 40', 'a3c4')).toBe('Brings your knight towards the center, where it covers 8 squares instead of 4.');
    expect(good('4k3/8/8/3p4/8/8/2P5/4K3 w - - 0 40', 'c2c4')).toBe('Attacks the pawn on d5 with your own pawn, which can open lines for your pieces.');
  });
});
