import { describe, expect, it } from 'vitest';
import { blunderHint } from '../src/analysis/mistakeCoach';

const line = (moves: string) => moves.split(' ');

// Blunders from real games in bench/games.json, with Stockfish's answer to them.
describe('the hint shown before a blunder is final', () => {
  it('names the mate, not a loose pawn', () => {
    const first = blunderHint('4k1rr/3q4/P2p1p2/2pNp3/1P2P2n/2NP2P1/2P2P2/1R3RK1 w - - 1 28', 'b4c5', line('d7h3 b1b8 e8f7 b8b7 f7f8 b7b8'), { type: 'mate', value: -7 });
    expect(first).toContain('forced checkmate, starting with Qh3');
    const second = blunderHint('7r/P4k2/3p4/3Np3/4P3/3R2P1/R1P2PK1/1q6 w - - 3 39', 'a2a3', line('b1h1'), { type: 'mate', value: -1 });
    expect(second).toContain('Qh1#, which is checkmate');
  });

  it('names what the opponent takes, not a threat that was there before', () => {
    const hint = blunderHint('3qk1rr/8/P2p1p2/2pNp3/1P2P2n/2NP2P1/2P2P2/1R3RK1 b - - 0 27', 'd8d7', line('d5f6 e8f7 f6d7 h4f3 g1g2 f3h4'), { type: 'cp', value: 0 });
    expect(hint).toContain('Nxf6+ takes your pawn');
    expect(hint).not.toContain('h4');
  });

  it('is always a full sentence, also without a line from the engine', () => {
    expect(blunderHint('4k3/8/8/8/8/8/8/4K2R w K - 0 1', 'h1h7', [])).toBe('Rh7 gives away a large part of your winning chances.');
  });
});
