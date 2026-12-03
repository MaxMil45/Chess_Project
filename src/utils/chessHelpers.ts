import { Chess, type Move } from 'chess.js';
import { soundFX } from './sound';

export function uciToSan(fen: string, uci: string): string {
  try {
    const chess = new Chess(fen);
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const promotion = uci.length === 5 ? (uci[4] as 'q' | 'r' | 'b' | 'n') : undefined;
    const mv = chess.move({ from, to, promotion });
    return mv ? mv.san : uci;
  } catch {
    return uci;
  }
}

/**
 * chess.js 1.x THROWS on illegal moves (it no longer returns null), so a plain
 * `if (!mv) return` guard never fires. Always go through this wrapper for moves that
 * come from the UI or the engine so a stale/invalid move can never crash a view.
 */
export function tryMove(
  chess: Chess,
  from: string,
  to: string,
  promotion?: string | null
): Move | null {
  try {
    return chess.move({
      from,
      to,
      promotion: (promotion ? promotion.toLowerCase() : undefined) as 'q' | 'r' | 'b' | 'n' | undefined,
    });
  } catch {
    return null;
  }
}

/** Plays a UCI string (e2e4, e7e8q) through tryMove. */
export function tryMoveUci(chess: Chess, uci: string): Move | null {
  if (!uci || uci.length < 4) return null;
  return tryMove(chess, uci.slice(0, 2), uci.slice(2, 4), uci[4]);
}

export function playMoveSound(move: Move, isCheck: boolean): void {
  if (move.promotion) {
    soundFX.playPromote();
  } else if (isCheck) {
    soundFX.playCheck();
  } else if (move.flags.includes('k') || move.flags.includes('q')) {
    soundFX.playCastle();
  } else if (move.captured) {
    soundFX.playCapture();
  } else {
    soundFX.playMove();
  }
}

const PIECE_VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };

export function computeMaterialDiff(fen: string): {
  whiteScore: number;
  blackScore: number;
  diff: number; // positive = white ahead
} {
  const chess = new Chess(fen);
  let w = 0;
  let b = 0;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      const v = PIECE_VAL[sq.type] ?? 0;
      if (sq.color === 'w') w += v;
      else b += v;
    }
  }
  return { whiteScore: w, blackScore: b, diff: w - b };
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Parses a PGN string into clean UCI + SAN move arrays.
 */
export function parsePgnToMoves(pgn: string): { movesUci: string[]; movesSan: string[] } | null {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn.trim());
    const history = chess.history({ verbose: true });
    if (history.length < 2) return null;
    const movesUci = history.map((m) => `${m.from}${m.to}${m.promotion ?? ''}`);
    const movesSan = history.map((m) => m.san);
    return { movesUci, movesSan };
  } catch {
    return null;
  }
}
