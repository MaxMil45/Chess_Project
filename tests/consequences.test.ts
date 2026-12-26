import { describe, expect, it } from 'vitest';
import { explainConsequences } from '../src/analysis/consequences';
import { diagnosePositionalMistake } from '../src/analysis/positionalCoach';

const risks = (fen: string, playedUci: string, replyPv: string[] = []) =>
  explainConsequences({ fen, playedUci, replyPv }).risks.map((r) => r.text).join('\n');

// White has castled short; Black has a knight on d5 and a bishop on b7.
const CASTLED = 'r2q1rk1/pb3ppp/1p2p3/3n4/3P4/3B1N2/PP3PPP/R2Q1RK1 w - - 0 15';

describe('what a pawn move leaves behind', () => {
  it('names the squares that can never be guarded again, and who can use them', () => {
    const text = risks(CASTLED, 'g2g4');
    expect(text).toContain('none of your pawns can guard f4, h3 or h4 any more');
    expect(text).toContain('close to your king');
    expect(text).toContain('Their knight on d5 can jump to f4 right away');
  });

  it('points out when Stockfish’s line goes to that very square', () => {
    expect(risks(CASTLED, 'g2g4', ['d5f4', 'd3e4'])).toContain('Stockfish expects exactly that: Nf4.');
  });

  it('works the same for Black', () => {
    const fen = 'r2q1rk1/pp3ppp/3b1n2/3p4/3N4/4P3/PB3PPP/R2Q1RK1 b - - 0 15';
    const text = risks(fen, 'g7g5');
    expect(text).toMatch(/none of your pawns can guard .*f5.* any more/);
    expect(text).toContain('Their knight on d4 can jump to f5 right away');
  });

  it('says when a neighbouring pawn loses its support', () => {
    // c2-c4 leaves the d3 pawn without a pawn to guard it.
    expect(risks('4k3/pp3ppp/8/4p3/8/3P4/PPP2PPP/4K3 w - - 0 1', 'c2c4')).toContain('Your pawn on d3 can no longer be protected by another pawn');
  });

  it('leaves out squares nobody can use, and names a weak pawn only once', () => {
    expect(risks('7r/7P/3k4/P7/8/1P6/4K3/2R4R w - - 1 44', 'b3b4')).toBe('');
    const text = risks('r1b2rk1/1pp2ppp/1qBb4/p3p3/P7/1PB2N2/2PP1PPP/R2QK2R b KQ - 0 12', 'b7c6');
    expect(text).toContain('doubled pawns on the c-file');
    expect(text.match(/pawn on a5/g)).toHaveLength(1);
  });

  it('does not invent weaknesses for a normal first move', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    for (const move of ['e2e4', 'd2d4', 'c2c4']) expect(risks(start, move)).toBe('');
  });
});

describe('what any move leaves behind', () => {
  it('spots a piece that lost its only defender', () => {
    // The knight on f3 guards the bishop on d4, which the rook on d8 attacks.
    expect(risks('3r2k1/5ppp/8/8/3B4/5N2/5PPP/6K1 w - - 0 1', 'f3h4')).toContain(
      'The knight was guarding your bishop on d4. Now nothing protects it, and their rook on d8 attacks it.'
    );
  });

  it('explains lost time when an early queen is chased', () => {
    const fen = 'rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
    expect(risks(fen, 'd8d5', ['b1c3'])).toContain('Nc3 attacks your queen on d5 with a knight. You have to move it again');
  });

  it('explains giving up castling, and an opened line to the king', () => {
    expect(risks('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'e1e2')).toContain('Without castling, your king stays near the middle');
    // Out of check, or in an endgame, the king has better things to do than castle.
    expect(risks('rnb1kbnr/pppp1ppp/8/8/2B1Pp1q/8/PPPP2PP/RNBQK1NR w KQkq - 2 4', 'e1f1')).not.toContain('castling');
    expect(risks('4k2r/pp3ppp/8/8/8/8/PP3PPP/4K2R b Kk - 0 1', 'e8e7')).not.toContain('castling');
    // The pawn on f2 blocks the bishop on c5; once it moves, g1's neighbour is in range.
    expect(risks('6k1/5ppp/8/2b5/8/8/5PPP/7K w - - 0 1', 'f2f4')).toContain('their bishop on c5 now reaches g1');
  });
});

describe('a pawn that becomes a target', () => {
  // 7.g4 in an Italian Game: the knight and the bishop both hit the pawn, and Stockfish's line takes it.
  const fen = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/3P1N1P/PPP2PP1/RNBQ1RK1 w - - 1 7';

  it('leads with the pawn when the engine goes on to take it', () => {
    const [first] = explainConsequences({ fen, playedUci: 'g2g4', replyPv: ['c6a5', 'c4b3', 'f6g4', 'd3d4'] }).risks;
    expect(first.text).toBe(
      'The pawn on g4 is now a target: their bishop on c8 and knight on f6 attack it, and Stockfish’s line goes on to take it with Nxg4.'
    );
    expect(first.squares).toEqual(['g4']);
    expect(first.arrows).toEqual([['c8', 'g4'], ['f6', 'g4']]);
  });

  it('gives king safety as the reason, even if the better move was another pawn move', () => {
    const d = diagnosePositionalMistake({
      fenBefore: fen, color: 'w', playedUci: 'g2g4', playedSan: 'g4', bestUci: 'c2c3', bestSan: 'c3',
      replyUci: 'c6a5', replySan: 'Na5', phase: 'opening', lostPawn: true,
    });
    expect(d.tag).toBe('king-safety');
    expect(d.reason).toContain('pawn shield');
  });

  it('does not tell a player who has castled to castle', () => {
    const d = diagnosePositionalMistake({
      fenBefore: fen, color: 'w', playedUci: 'a2a3', playedSan: 'a3', bestUci: 'c2c3', bestSan: 'c3', phase: 'opening', lostPawn: false,
    });
    expect(d.reason).not.toContain('castling');
  });
});

describe('what to draw on the board', () => {
  const risk = (fen: string, playedUci: string, replyPv: string[], about: string) =>
    explainConsequences({ fen, playedUci, replyPv }).risks.find((r) => r.text.includes(about))!;

  it('marks the weak squares and the jump that uses one', () => {
    const r = risk(CASTLED, 'g2g4', [], 'can guard');
    expect([...r.squares].sort()).toEqual(['f4', 'h3', 'h4']);
    expect(r.arrows).toEqual([['d5', 'f4']]);
  });

  it('draws the route Stockfish expects, step by step', () => {
    // The knight goes e7-d5-f4 in the engine's line.
    const fen = 'r2q1rk1/pb2nppp/1p2p3/8/3P4/3B1N2/PP3PPP/R2Q1RK1 w - - 0 15';
    expect(risk(fen, 'g2g4', ['e7d5', 'a2a3', 'd5f4'], 'can guard').arrows).toEqual([['e7', 'd5'], ['d5', 'f4']]);
  });

  it('draws a two-jump knight route through a square the knight can really use', () => {
    // From f6 the knight reaches f4 through d5 or h5, but the pawn on g4 covers h5.
    const fen = '3q1rk1/p4ppp/1p3n2/8/8/5N2/PP3PPP/R2Q1RK1 w - - 0 15';
    expect(risk(fen, 'g2g4', [], 'two jumps').arrows).toEqual([['f6', 'd5'], ['d5', 'f4']]);
  });

  it('points attackers at loose pieces, and open lines at the king', () => {
    expect(risk('3r2k1/5ppp/8/8/3B4/5N2/5PPP/6K1 w - - 0 1', 'f3h4', [], 'nothing protects')).toMatchObject({
      squares: ['d4'],
      arrows: [['d8', 'd4']],
    });
    expect(risk('6k1/5ppp/8/2b5/8/8/5PPP/7K w - - 0 1', 'f2f4', [], 'opens a line').arrows).toEqual([['c5', 'g1']]);
  });
});

describe('what happens next', () => {
  it('shows the line, and the better move only when it is given', () => {
    const played = { fen: CASTLED, playedUci: 'g2g4', replyPv: ['d5f4', 'd3e4', 'b7e4'] };
    expect(explainConsequences(played)).toMatchObject({ line: 'Nf4 Be4 Bxe4', better: null });
    expect(explainConsequences({ ...played, bestUci: 'a1c1' }).better).toMatchObject({ san: 'Rc1' });
  });

  it('returns nothing for impossible input', () => {
    const none = { risks: [], line: null, better: null };
    expect(explainConsequences({ fen: 'bad', playedUci: 'a2a3' })).toEqual(none);
    expect(explainConsequences({ fen: CASTLED, playedUci: 'a1a8' })).toEqual(none);
  });
});
