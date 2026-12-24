import { describe, expect, it } from 'vitest';
import { coachMistake, type MistakeInput } from '../src/analysis/mistakeCoach';

const cp = (value: number) => ({ type: 'cp', value }) as const;
const mate = (value: number) => ({ type: 'mate', value }) as const;
const line = (moves: string) => moves.split(' ');
const why = (input: MistakeInput) => coachMistake(input)!;

// Positions and Stockfish lines from real games in bench/games.json.
describe('material claims match what the lines really win and lose', () => {
  it('does not call an even rook trade a win of material', () => {
    const c = why({
      fen: '3r1rk1/1p1bqp2/p1pR1p1p/8/4P3/P4B2/1PP1QPP1/3R3K w - - 2 22',
      playedUci: 'd1d2',
      bestUci: 'e2d2',
      bestPv: line('e2d2 d7g4 d6d8 e7d8 d2d8 g4f3'),
      replyPv: line('d7e6 e2d3 e7d6 d3d6 d8d6 d2d6'),
      evalBefore: cp(582),
      evalAfter: cp(27),
    });
    expect(c.why).not.toMatch(/win material|wins about|winning about/);
    expect(c.tags).not.toContain('missed-win');
  });

  it('does not say a knight was missed when the move played took that same knight', () => {
    const c = why({
      fen: '6r1/q4k2/P2p4/2P1p3/4n3/2NP2P1/2P2PK1/R2R4 w - - 0 34',
      playedUci: 'd3e4',
      bestUci: 'c3e4',
      bestPv: line('c3e4 d6d5 d1b1 a7a8 e4d6 f7f6'),
      replyPv: line('a7c5 d1d3 f7g7 a1b1 g8f8 b1b7'),
      evalBefore: cp(647),
      evalAfter: cp(244),
    });
    expect(c.why).toContain('Taking the knight on e4 was right, but Nxe4');
    expect(c.why).not.toMatch(/missed a chance to win material/);
    expect(c.tags).not.toContain('missed-win');
  });

  it('does not blame the move for material the best move loses too', () => {
    const c = why({
      fen: '3qkrr1/1p6/p1npQpn1/2pNp3/4P3/2NP2P1/PPP2P2/R4RK1 b - - 3 20',
      playedUci: 'g6e7',
      bestUci: 'c6e7',
      bestPv: line('c6e7 d5f6 f8f6 e6f6 d8d7 c3d5'),
      replyPv: line('d5f6 f8f6 e6f6 g8f8 f6g7 f8g8'),
      evalBefore: cp(303),
      evalAfter: cp(413),
    });
    expect(c.why).not.toContain('losing about');
    expect(c.tags).not.toContain('hung-piece');
  });

  it('does not tell the player to protect a square that was protected', () => {
    const c = why({
      fen: '3qkrr1/1p2n3/p1npQp2/2pNp3/4P3/2NP2P1/PPP2P2/R4RK1 w - - 4 21',
      playedUci: 'e6e7',
      bestUci: 'd5f6',
      bestPv: line('d5f6 f8f6 e6f6 g8f8 f6g7 f8g8'),
      replyPv: line('c6e7 g1g2 f6f5 f1h1 e7d5 c3d5'),
      evalBefore: cp(413),
      evalAfter: cp(-477),
    });
    expect(c.why).toContain('Nxe7 takes your queen on e7. It was protected');
    expect(c.why).not.toContain('Check that the square is protected');
    expect(c.tags).toContain('hung-piece');
  });

  it('does not call a pawn taking a piece a pawn break', () => {
    const c = why({
      fen: 'r2qkn1r/pp1bbp1p/5P2/3NP1p1/3P4/P2Q1N2/1P5P/R1B2RK1 b kq - 0 17',
      playedUci: 'g5g4',
      bestUci: 'e7c5',
      bestPv: line('e7c5 d4c5 d7c6 f1d1 f8g6 f3g5'),
      replyPv: line('f6e7 d8e7 f3g5 f8g6 g5e4 e7e6'),
    });
    expect(c.why).toContain('fxe7');
    expect(c.why).not.toContain('pawn break');
  });

  it('does not blame the move for a mate that was already forced', () => {
    const c = why({
      fen: '8/8/5q2/6kq/6P1/6K1/8/8 w - - 4 62',
      playedUci: 'g3g2',
      bestUci: 'g4h5',
      bestPv: line('g4h5 f6f4 g3g2 g5h5 g2h1 h5g4'),
      replyPv: line('h5g4 g2h2 f6h8'),
      evalBefore: mate(-6),
      evalAfter: mate(-2),
    });
    expect(c.why).toContain('already had a forced checkmate');
    expect(c.why).toContain('gxh5 would have held out longer');
    expect(c.why).not.toContain('lets your opponent force');
  });
});

describe('true material claims are kept', () => {
  it('a free knight that was not taken', () => {
    const c = why({
      fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1',
      playedUci: 'e1e2',
      bestUci: 'd1d5',
      bestPv: line('d1d5 e8e7 e1e2 e7e6'),
      replyPv: line('d5c3 e2d2 c3d1 d2d1'),
    });
    // Losing the rook is worse than not taking the knight, and is named first.
    expect(c.tags).toContain('hung-piece');
    const quiet = why({
      fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1',
      playedUci: 'd1d2',
      bestUci: 'd1d5',
      bestPv: line('d1d5 e8e7 e1e2 e7e6'),
      replyPv: line('d5f6 e1e2 e8e7 e2e3'),
    });
    expect(quiet.why).toContain('Rxd5 wins about 3 pawns');
    expect(quiet.tags).toContain('missed-win');
  });

  it('a free piece when only the best move is known', () => {
    const c = why({ fen: '4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1', playedUci: 'd1d2', bestUci: 'd1d5' });
    expect(c.why).toContain('Rxd5 wins about 3 pawns');
  });

  it('an unprotected piece, and a mate the move allows', () => {
    const queen = why({
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
      playedUci: 'd8g5',
      bestUci: 'b8c6',
      replyPv: line('f3g5'),
    });
    expect(queen.why).toContain('puts your queen on g5 where it can be captured (Nxg5)');
    const mated = why({
      fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2',
      playedUci: 'g2g4',
      bestUci: 'd2d4',
      replyPv: line('d8h4'),
      evalBefore: cp(-50),
      evalAfter: mate(-1),
    });
    expect(mated.why).toContain('lets your opponent force checkmate in 1');
  });
});
