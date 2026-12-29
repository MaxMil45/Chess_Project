import type { GameMeta } from '../../types/chess';

export const SAMPLE_PGN = `1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Nc3 Nxe4 8. O-O Nxc3 9. bxc3 Bxc3 10. Qb3 Bxa1 11. Bxf7+ Kf8 12. Bg5 Ne7 13. Ne5 Bxd4 14. Bg6 d5 15. Qf3+ Bf5 16. Bxf5 Bxe5 17. Be6+ Bf6 18. Bxf6`;

// Earlier versions saved the example as an ordinary pasted game.
export function isSample(game: GameMeta | null): boolean {
  return game?.source === 'pgn' && game.pgn.trim().replace(/\s+/g, ' ') === SAMPLE_PGN;
}
