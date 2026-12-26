import { describe, expect, it } from 'vitest';
import { explainConsequences } from '../src/analysis/consequences';
import { diagnosePositionalMistake, explainGoodMove } from '../src/analysis/positionalCoach';
import { explainMove } from '../src/features/review/explain';
import { exposingReply } from '../src/features/review/gameStats';
import { tryMoveUci } from '../src/utils/chessHelpers';
import type { AnalyzedMove, EvalScore, MistakeTag } from '../src/types/chess';
import { Chess } from 'chess.js';

const cp = (value: number): EvalScore => ({ type: 'cp', value });
const mate = (value: number): EvalScore => ({ type: 'mate', value });
const line = (moves: string) => moves.split(' ');

/** Positions from bench/explain, with the lines Stockfish gave in Review. */
function explain(fen: string, uci: string, bestPv: string, replyPv: string, evalBefore: EvalScore, evalAfter: EvalScore) {
  const color = new Chess(fen).turn();
  return explainMove({
    fenBefore: fen,
    color,
    san: tryMoveUci(new Chess(fen), uci)!.san,
    uci,
    classification: 'blunder',
    drop: 40,
    bestUci: line(bestPv)[0],
    bestSan: tryMoveUci(new Chess(fen), line(bestPv)[0])!.san,
    bestPv: line(bestPv),
    replyPv: line(replyPv),
    evalBefore,
    evalAfter,
    phase: 'middlegame',
    timeTroubleSec: 0,
  })!;
}

describe('a forced mate is shown to the end', () => {
  it('distinguishes stalemate from a level position with legal replies', () => {
    const fen = '8/k1P5/2K5/8/8/8/8/8 w - - 0 1';
    const best = 'c7c8r a7a6 c8a8';
    const draw = explain(fen, 'c7c8q', best, '', mate(2), cp(0));
    expect(draw.reason).toContain('c8=R Ka6 Ra8#');
    expect(draw.reason).toContain('c8=Q draws by stalemate');
    const live = explain('6k1/5ppp/8/p7/8/8/r4PPP/3R2K1 w - - 0 1', 'h2h3', 'd1d8', 'g8f8', mate(1), cp(0));
    expect(live.reason).not.toContain('stalemate');
  });

  it('names a mate in one once', () => {
    const { reason } = explain('rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', 'g2g4', 'e2e4', 'd8h4', cp(-60), mate(-1));
    expect(reason).toContain('force checkmate in 1: Qh4#. e4 would have stopped it.');
    expect(reason.match(/Qh4#/g)).toHaveLength(1);
  });

  it('says whose king is trapped on the back rank', () => {
    const { reason } = explain('3r2k1/5ppp/8/p7/8/8/P4PPP/4R1K1 b - - 0 1', 'd8d2', 'g8f8', 'e1e8', cp(0), mate(1));
    expect(reason).toContain('Your king is trapped behind its own pawns.');
    expect(reason).not.toContain('enemy king');
  });

  it('gives every move of a longer mate, and does not call it a fork', () => {
    const allowed = explain(
      'r2r2k1/pp4pp/3q4/6N1/2Q5/8/PP3PPP/R5K1 b - - 0 1', 'g8h8', 'd6d5', 'g5f7 h8g8 f7h6 g8h8 c4g8 d8g8 h6f7', cp(380), mate(4)
    );
    expect(allowed.reason).toContain('Nf7+ Kg8 Nh6+ Kh8 Qg8+ Rxg8 Nf7#');
    expect(allowed.reason).not.toContain('fork');
    expect(allowed.motif).toBeUndefined();
    const missed = explain('r1b2rk1/ppp3p1/1q1p2P1/8/8/8/PPP2PP1/2KQ3R w - - 0 1', 'd1d2', 'd1d5 c8e6 d5e6 f8f7 e6f7', 'c8e6 f2f4', mate(3), cp(-666));
    expect(missed.reason).toContain('You had a forced checkmate in 3 with Qd5+ Be6 Qxe6+ Rf7 Qxf7#.');
  });

  it('does not promise that a long mate is the shortest one', () => {
    // Mate in 4 is there. At Review depth the engine reports 5.
    const { reason, motif } = explain('r5k1/pQ4pp/8/2q5/6n1/8/PP4PP/3R3K b - - 0 1', 'c5f8', 'g4f2 h1g1 f2d1 g1h1', 'd1e1 g4f6', mate(-5), cp(-470));
    expect(reason).toContain('forced checkmate in 5 moves or fewer, starting with Nf2+.');
    expect(motif).toBe('Mate in 2+');
  });

  it('leaves out pawn advice when the reply is mate', () => {
    const c = explainConsequences({ fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', playedUci: 'g2g4', replyPv: ['d8h4'] });
    expect(c.risks).toEqual([]);
  });
});

describe('the material that goes is named, with the moves that win it', () => {
  it('finds a bishop lost on the third reply', () => {
    const { reason, tags } = explain('r5k1/5ppp/p2b4/8/8/8/3B1PPP/4R1K1 b - - 0 1', 'a8a7', 'a6a5 g1f1 a5a4 f1e2 f7f6 e1a1', 'e1e8 d6f8 d2b4 h7h5 b4f8 g8h7', cp(320), cp(442));
    expect(reason).toContain('After Re8+ Bf8 Bb4 h5 Bxf8 you have lost a bishop.');
    expect(tags).toEqual(['hung-piece']);
  });

  it('finds a rook lost after a check', () => {
    const { reason } = explain('rnbqk1nr/pppp1ppp/8/2b1p3/4PP2/8/PPPP2PP/RNBQKBNR w KQkq - 1 3', 'f4e5', 'g1f3 d7d6 b1c3 g8f6', 'd8h4 g2g3 h4e4 d1e2 e4h1 d2d4', cp(20), cp(-415));
    expect(reason).toContain('After Qh4+ g3 Qxe4+ Qe2 Qxh1 you have lost a rook.');
  });

  it('says what is given up for what', () => {
    const { reason } = explain('r4rk1/pp4pp/2pq4/6N1/2Q5/8/PP3PPP/R5K1 b - - 0 1', 'g8h8', 'd6d5 c4d5 c6d5 g5e6 f8c8 e6d4', 'g5f7 f8f7 c4f7 d6b4 b2b3 a8f8', cp(480), cp(5));
    expect(reason).toContain('After Nf7+ Rxf7 Qxf7 you have lost a rook for a knight.');
  });

  it('counts the piece that is taken back later', () => {
    const { reason } = explain('r4rk1/pp3ppp/2q5/3N4/8/8/PP2QPPP/3R2K1 w - - 0 1', 'h2h3', 'd5e7 g8h8 e7c6 a8e8 e2f3 b7c6', 'a8e8 d5e7 g8h8 e7c6 e8e2 g1f1', cp(610), cp(-468));
    expect(reason).toContain("winning about 6 pawns' worth");
    expect(reason).toContain('you have won a queen for a knight');
  });

  it('stops at the capture when that is the whole story', () => {
    const { reason } = explain('r1bqkbnr/pppp1ppp/2n5/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3', 'h5f7', 'f1c4 g7g6 h5f3 g8f6', 'e8f7 g1f3 d7d6 d2d4 e5d4 f1c4', cp(-29), cp(-711));
    expect(reason).toContain('can be captured (Kxf7). Check');
  });

  it('does not count a piece that comes back', () => {
    // 1...Nxe4 2.Nxe4 d5 wins the piece back.
    const { reason } = explain('r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R b KQkq - 5 4', 'f6e4', 'f8c5 d2d3 d7d6', 'c3e4 d7d5 c4d3 d5e4 d3e4 f8d6', cp(20), cp(30));
    expect(reason).not.toMatch(/you have lost|losing/);
  });
});

describe('claims the board disproves', () => {
  it('does not tell a pinned piece to move', () => {
    const text = (fen: string, uci: string, pv: string) =>
      explainConsequences({ fen, playedUci: uci, replyPv: line(pv) }).risks.map((r) => r.text).join('\n');
    expect(text('r3k2r/pp3ppp/2p5/3q4/8/8/PP3PPP/R2Q1RK1 b kq - 0 1', 'd5e5', 'f1e1 e5e1 d1e1')).not.toContain('You have to move it again');
    // A queen that can step away still gets the advice.
    expect(text('rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2', 'd8d5', 'b1c3 d5a5')).toContain('You have to move it again');
  });

  it('does not call taking a knight a pawn break', () => {
    expect(explainGoodMove('rn1qkbnr/ppp2p1p/3p2p1/4N3/2B1P1b1/2N5/PPPP1PPP/R1BQK2R b KQkq - 0 5', 'd6e5', 'b', 'opening')).not.toContain('pawn break');
  });

  it('does not say a pawn move improved a piece', () => {
    const { reason } = diagnosePositionalMistake({
      fenBefore: 'r5k1/5ppp/p2b4/8/8/8/3B1PPP/4R1K1 b - - 0 1', color: 'b', playedUci: 'a8a7', playedSan: 'Ra7', bestUci: 'g7g5', bestSan: 'g5', phase: 'endgame', lostPawn: false,
    });
    expect(reason).not.toContain('worst-placed piece');
    const edge = diagnosePositionalMistake({
      fenBefore: 'r5k1/5ppp/p2b4/8/8/8/3B1PPP/4R1K1 b - - 0 1', color: 'b', playedUci: 'a8a7', playedSan: 'Ra7', bestUci: 'a6a5', bestSan: 'a5', phase: 'endgame', lostPawn: false,
    });
    expect(edge.reason).not.toContain('worst-placed piece');
  });
});

describe('the reply drawn on the board', () => {
  const move = (tags: MistakeTag[], replyPv = ['d8h4']) => ({ classification: 'blunder', tags, replyPv }) as unknown as AnalyzedMove;
  it('is the opponent’s first move after a mistake', () => {
    expect(exposingReply(move(['allowed-mate']))).toEqual(['d8', 'h4']);
    expect(exposingReply(move(['hung-piece', 'time-trouble']))).toEqual(['d8', 'h4']);
  });
  it('is left out when the mistake was a chance not taken, and after good moves', () => {
    expect(exposingReply(move(['missed-mate']))).toBeNull();
    expect(exposingReply(move(['missed-win']))).toBeNull();
    expect(exposingReply(move(['hung-piece'], []))).toBeNull();
    expect(exposingReply({ ...move([]), classification: 'best' } as AnalyzedMove)).toBeNull();
  });
});
