import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { castlingGivenUp, fiftyMoveDraw, kingCoverLost, quickMate } from '../src/analysis/moveNotes';
import { explainGoodMove } from '../src/analysis/positionalCoach';
import { explainMove, type ExplainInput } from '../src/features/review/explain';
import { ReviewCoachCard } from '../src/features/review/ReviewCoachCard';
import { tryMoveUci } from '../src/utils/chessHelpers';
import type { AnalyzedMove, GamePhase } from '../src/types/chess';

function moved(fen: string, uci: string) {
  const before = new Chess(fen);
  const after = new Chess(fen);
  return { before, after, played: tryMoveUci(after, uci)! };
}

const castling = (fen: string, uci: string, phase: GamePhase = 'opening') => {
  const { before, after, played } = moved(fen, uci);
  return castlingGivenUp(before, after, played, phase);
};
const cover = (fen: string, uci: string, best: string | null = null, phase: GamePhase = 'middlegame') => {
  const { before, after, played } = moved(fen, uci);
  return kingCoverLost(before, after, played, best ? tryMoveUci(new Chess(fen), best) : null, phase);
};
const draw = (fen: string, uci: string) => {
  const { after, played } = moved(fen, uci);
  return fiftyMoveDraw(after, played.san);
};
const explain = (fen: string, uci: string, classification: ExplainInput['classification'], more: Partial<ExplainInput> = {}) => {
  const { played } = moved(`${fen.split(' ').slice(0, 4).join(' ')} 0 1`, uci);
  return explainMove({
    fenBefore: fen, color: played.color, san: played.san, uci, classification, drop: 0, bestUci: uci, bestSan: played.san,
    bestPv: [uci], replyPv: [], evalBefore: { type: 'cp', value: 0 }, evalAfter: { type: 'cp', value: 0 },
    phase: 'middlegame', timeTroubleSec: 0, ...more,
  });
};

const OPEN_KINGS = 'r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R';

describe('castling given up', () => {
  it('says so once, for either colour, and names the side a rook move loses', () => {
    expect(castling(`${OPEN_KINGS} w KQkq - 0 9`, 'e1e2')).toBe('Ke2 gives up castling for good.');
    expect(castling(`${OPEN_KINGS} b KQkq - 0 9`, 'e8e7')).toBe('Ke7 gives up castling for good.');
    expect(castling(`${OPEN_KINGS} w KQkq - 0 9`, 'h1g1')).toBe('Rg1 gives up castling on the king side for good.');
    expect(castling(`${OPEN_KINGS} b KQkq - 0 9`, 'a8b8')).toBe('Rb8 gives up castling on the queen side for good.');
    // The other side was already gone, so nothing is left.
    expect(castling(`${OPEN_KINGS} w K - 0 9`, 'h1g1')).toBe('Rg1 gives up castling for good.');
  });

  it('is silent when castling, when the right was already gone, in check and in an endgame', () => {
    expect(castling(`${OPEN_KINGS} w KQkq - 0 9`, 'e1g1')).toBeNull();
    expect(castling(`${OPEN_KINGS} w KQkq - 0 9`, 'e1c1')).toBeNull();
    expect(castling(`${OPEN_KINGS} w kq - 0 9`, 'e1e2')).toBeNull();
    expect(castling(`${OPEN_KINGS} w Q - 0 9`, 'h1g1')).toBeNull();
    expect(castling(`${OPEN_KINGS} w KQkq - 0 9`, 'e1e2', 'endgame')).toBeNull();
    expect(castling('rnb1kbnr/pppp1ppp/8/8/2B1Pp1q/8/PPPP2PP/RNBQK1NR w KQkq - 2 4', 'e1f1')).toBeNull();
  });

  it('is silent when another piece captures the rook, for the side that captured', () => {
    // The bishop takes on h8: Black loses the right, White keeps both.
    expect(castling('rnbqk2r/pppppp1p/8/8/3B4/8/PPPPPPPP/RN1QKBNR w KQkq - 0 5', 'd4h8')).toBeNull();
  });

  it('comes first in a small mistake and stays out when the better move also gives it up', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const against = (bestUci: string, bestSan: string) =>
      explain(fen, 'e1e2', 'mistake', { bestUci, bestSan, bestPv: [bestUci], replyPv: ['g8f6'], phase: 'opening', evalAfter: { type: 'cp', value: -120 } })!.reason;
    expect(against('g1f3', 'Nf3')).toMatch(/^Ke2 gives up castling for good\. After Ke2, your opponent can play Nf6, which attacks your pawn on e4\. Nf3 was stronger/);
    const rook = explain(`${OPEN_KINGS} w KQkq - 0 9`, 'e1e2', 'mistake', { bestUci: 'e1f1', bestSan: 'Kf1', bestPv: ['e1f1'], replyPv: ['h7h6'] })!.reason;
    expect(rook).not.toContain('castling for good');
  });

  it('does not stand in front of a mate', () => {
    // 1.e4 e5 2.Qh5 Ke7: the king move also allows Qxe5 mate.
    const { reason } = explain('rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2', 'e8e7', 'blunder', {
      bestUci: 'b8c6', bestSan: 'Nc6', bestPv: ['b8c6'], replyPv: ['h5e5'], evalAfter: { type: 'mate', value: 1 }, phase: 'opening',
    })!;
    expect(reason).toContain('Qxe5#');
    expect(reason).not.toContain('castling');
  });
});

describe('cover taken away from the king', () => {
  const WHITE = 'r1bq1rk1/ppppnppp/2n5/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQ1RK1 w - - 6 6';

  it('names the diagonal an early f-pawn opens, for both colours', () => {
    expect(cover('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 'f7f6', 'e7e5')).toBe(
      "f6 weakens your king's cover: it opens the diagonal from h5 to your king on e8, and a pawn cannot move back."
    );
    expect(cover('rnbqkbnr/pppp1ppp/8/4p3/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 2', 'f2f3', 'e2e4')).toContain('from h4 to your king on e1');
  });

  it('is silent about the f-pawn when the diagonal stays shut or the best move pushes it too', () => {
    expect(cover('rnbqkbnr/pppppp1p/6p1/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2', 'f7f6', 'e7e5')).toBeNull();
    expect(cover('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', 'f7f6', 'f7f5')).toBeNull();
  });

  it('names a shield pawn pushed away from a castled king', () => {
    expect(cover(WHITE, 'g2g4', 'c1g5')).toBe('g4 weakens the pawn shield in front of your king, and pawns cannot move back to repair it.');
    expect(cover(WHITE.replace(' w ', ' b '), 'g7g5', 'd7d6')).toContain('g5 weakens the pawn shield');
    const { reason } = explain(WHITE, 'g2g4', 'mistake', { bestUci: 'c1g5', bestSan: 'Bg5', bestPv: ['c1g5'], replyPv: ['d7d6'], evalAfter: { type: 'cp', value: -100 } })!;
    expect(reason.match(/pawn shield/g)).toHaveLength(1);
  });

  it('is silent for h3, a fianchetto, a pawn far from the king, an endgame, and no enemy queen', () => {
    expect(cover(WHITE, 'h2h3', 'c1g5')).toBeNull();
    expect(cover('rnbq1rk1/ppppppbp/5np1/8/2PP4/5N2/PP2PPPP/RNBQ1BKR w - - 0 5', 'g2g3', 'e2e3')).toBeNull();
    expect(cover('r1bq1rk1/ppp2ppp/2np1n2/4p3/4P3/2NPBP2/PPPQ2PP/2KR1BNR w - - 0 9', 'g2g4', 'g1e2')).toBeNull();
    expect(cover(WHITE, 'g2g4', 'c1g5', 'endgame')).toBeNull();
    expect(cover(WHITE.replace('r1bq1rk1', 'r1b2rk1'), 'g2g4', 'c1g5')).toBeNull();
  });

  it('is never said about a move the engine likes', () => {
    expect(explain(WHITE, 'g2g4', 'good')?.reason ?? '').not.toContain('shield');
  });
});

describe('a piece that only looks free', () => {
  it('gives the mate that follows, for both colours', () => {
    const white = explain('4r1k1/3p1ppp/8/8/4N3/7P/5PP1/3R2K1 w - - 0 1', 'd1d7', 'excellent')!;
    expect(white.reason).toContain('Your knight on e4 looks free, but it cannot be taken: Rxe4 allows forced checkmate with Rd8+ Re8 Rxe8#.');
    expect(white.important).toBe(true);
    const black = explain('3qr1k1/5ppp/8/8/8/8/2Q2PPP/3R2K1 b - - 0 1', 'd8d5', 'excellent')!;
    expect(black.reason).toContain('Your queen on d5 looks free, but it cannot be taken: Rxd5 allows forced checkmate with Re1#.');
  });

  it('is silent when the king has a way out, the piece is protected, or a second capture is safe', () => {
    const quiet = (fen: string, uci: string) => expect(explain(fen, uci, 'good')?.reason ?? '').not.toContain('looks free');
    quiet('3r2k1/5pp1/7p/4n3/8/7P/3P1PP1/4R1K1 b - - 0 1', 'd8d2');
    quiet('4r1k1/3p1pp1/7p/8/4N3/5P1P/6P1/3R2K1 w - - 0 1', 'd1d7');
    quiet('4r1k1/1b1p1ppp/8/8/4N3/7P/5PP1/3R2K1 w - - 0 1', 'd1d7');
  });

  // Rxe5 takes the rook off the first rank, which was guarding the queen on c1.
  const LOOSE = '2r3k1/3b1ppp/8/4n3/8/7P/5PP1/2Q1R1K1 b - - 0 1';
  const TAKES = ['e1e5', 'c8c1', 'g1h2', 'h7h6', 'e5e7', 'd7e6', 'e7b7'];

  it('gives the material when the engine line shows the capture losing it', () => {
    const { reason } = explain(LOOSE, 'g7g6', 'good', { replyPv: ['c1a3'], otherReplyPv: TAKES })!;
    expect(reason).toContain('Your knight on e5 looks free, but taking it costs more than it wins. After Rxe5 Rxc1+ you have won a queen for a knight.');
  });

  it('is silent when the line is too short to be sure, or the opponent gets the material back', () => {
    const quiet = (line: string[]) => expect(explain(LOOSE, 'g7g6', 'good', { replyPv: line })?.reason ?? '').not.toContain('looks free');
    quiet(TAKES.slice(0, 4));
    // The queen is won back, and then the bishop is lost for it: an even trade, not a loss.
    const even = explain('r1bqkb1r/pppn1ppp/5n2/3N2B1/3P4/8/PP2PPPP/R2QKBNR b KQkq - 0 6', 'f6d5', 'best', {
      replyPv: ['g5d8', 'f8b4', 'd1d2', 'e8d8', 'e2e4', 'b4d2', 'e1d2', 'd5f6'],
    });
    expect(even?.reason ?? '').not.toContain('looks free');
  });

  it('finds only mates that no defence stops, and leaves the board alone', () => {
    const chess = new Chess('6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1');
    const fen = chess.fen();
    expect(quickMate(chess)).toEqual({ line: 'Ra8#', only: true });
    expect(chess.fen()).toBe(fen);
    expect(quickMate(new Chess('6k1/5pp1/7p/8/8/8/8/R5K1 w - - 0 1'))).toBeNull();
  });
});

describe('the fifty-move rule', () => {
  it('can be claimed at exactly 100 and is automatic at 150, for both colours', () => {
    expect(draw('7k/8/8/8/8/8/6B1/4K1R1 w - - 99 80', 'e1d1')).toBe(
      'After Kd1 a draw can be claimed: each side has made 50 moves without a capture or a pawn move.'
    );
    expect(draw('8/8/8/8/3k4/8/r7/5K2 b - - 99 120', 'a2b2')).toContain('can be claimed');
    expect(draw('8/8/8/8/3k4/8/r7/5K2 b - - 149 150', 'a2b2')).toContain('the game is drawn: each side has made 75 moves');
  });

  it('is silent before and after the count, after a pawn move or capture, and when the game is already over', () => {
    expect(draw('7k/8/8/8/8/8/6B1/4K1R1 w - - 98 80', 'e1d1')).toBeNull();
    expect(draw('7k/8/8/8/8/8/6B1/4K1R1 w - - 100 80', 'e1d1')).toBeNull();
    expect(draw('8/8/4k3/4p3/8/8/4K3/7r b - - 99 90', 'e5e4')).toBeNull();
    expect(draw('8/8/8/8/3k4/8/r7/1R3K2 b - - 99 120', 'a2b2')).not.toBeNull();
    expect(draw('8/8/8/8/3k4/8/1r6/1R3K2 b - - 99 120', 'b2b1')).toBeNull();
    expect(draw('7k/R7/6K1/8/8/8/8/8 w - - 99 90', 'a7a8')).toBeNull();
    expect(draw('7k/8/5K2/6Q1/8/8/8/8 w - - 99 90', 'g5g6')).toBeNull();
    expect(draw('7k/8/8/8/8/8/6B1/4K3 w - - 99 80', 'e1d1')).toBeNull();
  });

  it('opens the note on a sound move, and copes with missing or odd counters', () => {
    const board = '7k/8/8/8/8/8/6B1/4K1R1 w - -';
    expect(explain(`${board} 99 80`, 'e1d1', 'best')).toMatchObject({ important: true, reason: expect.stringContaining('can be claimed') });
    for (const counters of ['', ' x y', ' -3 0', ' 12']) expect(() => explain(board + counters, 'e1d1', 'best')).not.toThrow();
    expect(explain(board, 'e1d1', 'best')?.important).toBeUndefined();
  });
});

describe('a rook on the rank where the enemy pawns start', () => {
  it('is worded the same for both colours and claims only what is on the board', () => {
    const black = explainGoodMove('3r2k1/5ppp/8/4n3/8/8/3P1PPP/4R1K1 b - - 0 1', 'd8d2', 'b', 'middlegame')!;
    expect(black).toBe("Your rook reaches d2, on the rank where your opponent's pawns start. It aims at the pawns still there and makes it harder for their king to come out.");
    const white = explainGoodMove('4r1k1/3p1ppp/8/8/4N3/7P/5PP1/3R2K1 w - - 0 1', 'd1d7', 'w', 'middlegame')!;
    expect(white).toContain("Your rook reaches d7, on the rank where your opponent's pawns start.");
    const bare = explainGoodMove('8/8/8/8/3k1K2/8/8/r7 b - - 0 1', 'a1a2', 'b', 'endgame') ?? '';
    expect(bare).not.toMatch(/pawns still there|harder for their king|7th|seventh/);
  });
});

describe('the compact card', () => {
  const nothing = () => {};
  const card = (showReason?: boolean) => renderToStaticMarkup(createElement(ReviewCoachCard, {
    activeMove: { san: 'Kd1', color: 'w', classification: 'best', reason: 'After Kd1 a draw can be claimed.', showReason, bestMoveSan: 'Kd1', bestPv: [], replyPv: [] } as unknown as AnalyzedMove,
    activeEval: null, bestPreview: null, canShowBest: true, showExplain: false, onToggleExplain: nothing, onToggleBest: nothing, onNext: nothing,
    canNext: false, userColor: 'w', onWatchRefutation: nothing, onWatchBestLine: nothing, onTryIt: nothing, onSavePuzzle: nothing,
    scanning: false, hasGame: true, isAtStart: false,
  }));

  it('opens by itself only when the note says something the grade cannot', () => {
    expect(card(true)).toContain('a draw can be claimed');
    expect(card()).not.toContain('a draw can be claimed');
  });
});
