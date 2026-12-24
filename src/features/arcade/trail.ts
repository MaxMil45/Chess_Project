/** The moves of a game as steps a player can look back through. */
import { Chess } from 'chess.js';

export interface Step {
  /** Position after the move. */
  fen: string;
  san: string;
  uci: string;
}

export interface Trail {
  /** Position before the first step. */
  start: string;
  steps: Step[];
}

/** `lead`: moves played before the game was taken over, oldest first. */
export function trailOf(chess: Chess, lead: { fenBefore: string; san: string; uci: string }[] = []): Trail {
  const own = chess.history({ verbose: true });
  const base = own[0]?.before ?? chess.fen();
  return {
    start: lead[0]?.fenBefore ?? base,
    steps: [
      ...lead.map(({ san, uci }, i) => ({ san, uci, fen: lead[i + 1]?.fenBefore ?? base })),
      ...own.map((m) => ({ san: m.san, uci: m.lan, fen: m.after })),
    ],
  };
}

const FULL = { p: 8, n: 2, b: 2, r: 2, q: 1 } as const;
type Kind = keyof typeof FULL;
const ORDER: Kind[] = ['q', 'r', 'b', 'n', 'p'];

/** Pieces each side has lost. A promoted pawn counts as a lost pawn, not as a queen that came back. */
export function lostPieces(fen: string): { w: Kind[]; b: Kind[] } {
  const board = fen.split(' ')[0];
  const lost = (color: 'w' | 'b') => {
    const missing = {} as Record<Kind, number>;
    let promoted = 0;
    for (const k of ORDER) {
      const letter = color === 'w' ? k.toUpperCase() : k;
      const n = FULL[k] - (board.split(letter).length - 1);
      missing[k] = Math.max(0, n);
      if (n < 0) promoted -= n;
    }
    missing.p = Math.max(0, missing.p - promoted);
    return ORDER.flatMap((k) => Array<Kind>(missing[k]).fill(k));
  };
  return { w: lost('w'), b: lost('b') };
}
