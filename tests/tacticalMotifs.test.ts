import { describe, expect, it } from 'vitest';
import { coachMistake } from '../src/analysis/mistakeCoach';
import { detectMoveMotif } from '../src/analysis/tacticalMotifs';

describe('back-rank mate', () => {
  it.each([
    ['rook', '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', 'd1d8'],
    ['queen', '6k1/5ppp/8/8/8/8/5PPP/3Q2K1 w - - 0 1', 'd1d8'],
    ['king in the corner', '7k/6pp/8/8/8/8/6PP/3R3K w - - 0 1', 'd1d8'],
    ['against White', '3r2k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 'd8d1'],
  ])('is named when the king is shut in by its own pawns: %s', (_name, fen, uci) => {
    const found = detectMoveMotif(fen, uci)!;
    expect(found.motif).toBe('Back-Rank Mate');
    expect(found.description).toContain('behind its own pawns');
  });

  it('says pieces when it is not only pawns that shut the king in', () => {
    const found = detectMoveMotif('7k/6np/8/8/8/8/8/5RK1 w - - 0 1', 'f1f8')!;
    expect(found.motif).toBe('Back-Rank Mate');
    expect(found.description).toContain('behind its own pieces');
  });

  it.each([
    ['Scholar’s mate', 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4', 'h5f7'],
    ['queen on g7 backed by a pawn', '5rk1/5ppp/5P2/6Q1/8/8/8/6K1 w - - 0 1', 'g5g7'],
    // Lichess puzzle JDtiP: f7 is empty, and the knight takes it away.
    ['a knight covers the way out', '4r1k1/p1qr2pp/1p6/2pn1pN1/1P3P2/P2PQ1PP/8/1R1R2K1 w - - 2 26', 'e3e8'],
    // The two-rook ladder: nothing of Black's is in the king's way.
    ['a second rook covers the way out', '6k1/R7/8/8/8/8/8/1R4K1 w - - 0 1', 'b1b8'],
  ])('is not claimed for another mate: %s', (_name, fen, uci) => {
    const found = detectMoveMotif(fen, uci)!;
    expect(found.motif).toBe('Checkmate');
    expect(found.description).not.toMatch(/back-rank|trapped/);
  });

  it('is not given as the reason for a missed Scholar’s mate', () => {
    const why = coachMistake({
      fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
      playedUci: 'b1c3',
      bestUci: 'h5f7',
      evalBefore: { type: 'mate', value: 1 },
      evalAfter: { type: 'cp', value: -300 },
    })!.why;
    expect(why).toContain('forced checkmate in 1 with Qxf7#');
    expect(why).not.toMatch(/back-rank|trapped/);
  });
});
