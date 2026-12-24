import type { Color, EngineLine, EvalScore } from '../types/chess';

/** Parses a Stockfish `info ... pv ...` line. Scores are converted to White's point of view. */
export function parseInfoLine(line: string, turn: Color): EngineLine | null {
  // Skip upperbound/lowerbound partial lines
  if (line.includes(' upperbound ') || line.includes(' lowerbound ')) return null;
  const pvIdx = line.indexOf(' pv ');
  if (pvIdx === -1) return null;

  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const multipvMatch = line.match(/\bmultipv\s+(\d+)/);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  if (!depthMatch || !scoreMatch) return null;

  let value = parseInt(scoreMatch[2], 10);
  // Stockfish reports scores from side-to-move's perspective -> normalize to White!
  if (turn === 'b') value = -value;
  const score: EvalScore = { type: scoreMatch[1] as 'cp' | 'mate', value };
  const pv = line
    .slice(pvIdx + 4)
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (pv.length === 0) return null;

  return {
    multipv: multipvMatch ? parseInt(multipvMatch[1], 10) : 1,
    depth: parseInt(depthMatch[1], 10),
    score,
    pv,
    uciMove: pv[0],
  };
}

/** Lines in MultiPV order, without a move that a later iteration left behind twice. */
export function sortedLines(map: Map<number, EngineLine>): EngineLine[] {
  const raw = Array.from(map.values()).sort((a, b) => a.multipv - b.multipv);
  const seen = new Set<string>();
  const out: EngineLine[] = [];
  for (const ln of raw) {
    if (seen.has(ln.uciMove)) continue;
    seen.add(ln.uciMove);
    out.push(ln);
  }
  return out;
}

export interface PositionHistory {
  /** FEN at the last irreversible move (pawn push, capture, or castling-right change). */
  baseFen: string;
  /** UCI moves played from `baseFen` to reach the position being searched. */
  moves: string[];
}

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function assertSafeFen(fen: string): string {
  const clean = fen.trim();
  if (!clean || clean.length > 128 || /[\r\n]/.test(clean) || !/^[1-8pnbrqkPNBRQK/\s\-wba-h0-9]+$/.test(clean)) {
    throw new Error('Invalid FEN passed to Stockfish engine.');
  }
  return clean;
}

/** Builds a UCI `position` command, preserving move history when prior positions have repeated. */
export function positionCommand(fen: string, history?: PositionHistory): string {
  if (!history || history.moves.length === 0) return `position fen ${assertSafeFen(fen)}`;
  const safeBase = assertSafeFen(history.baseFen);
  for (const m of history.moves) {
    if (!UCI_MOVE_RE.test(m)) throw new Error('Invalid UCI move passed to Stockfish engine.');
  }
  return `position fen ${safeBase} moves ${history.moves.join(' ')}`;
}
