/**
 * The Playground's board model: a start position, a single line of moves, and a cursor.
 * It is plain data (no chess.js objects) so it can be sent to everyone in a room as-is.
 */
import { Chess, type Move } from 'chess.js';
import type { Color } from '../../types/chess';
import { tryMove, tryMoveUci } from '../../utils/chessHelpers';

export const START_FEN = new Chess().fen();

export interface BoardState {
  startFen: string;
  /** Moves in UCI (e2e4, e7e8q) from startFen. */
  moves: string[];
  /** How many of `moves` are on the board (0 = start position). */
  cursor: number;
}

export interface Ply {
  ply: number;
  uci: string;
  san: string;
  color: Color;
  fenBefore: string;
  fenAfter: string;
}

export const emptyState = (startFen = START_FEN): BoardState => ({ startFen, moves: [], cursor: 0 });

/** Replays the moves; stops at the first illegal one (bad data from a room or a paste). */
export function replay(state: BoardState): Ply[] {
  let chess: Chess;
  try {
    chess = new Chess(state.startFen);
  } catch {
    return [];
  }
  const plies: Ply[] = [];
  for (const uci of state.moves) {
    const fenBefore = chess.fen();
    const mv = tryMoveUci(chess, uci);
    if (!mv) break;
    plies.push({
      ply: plies.length + 1,
      uci,
      san: mv.san,
      color: mv.color as Color,
      fenBefore,
      fenAfter: chess.fen(),
    });
  }
  return plies;
}

export const fenAtCursor = (state: BoardState, plies: Ply[]): string =>
  state.cursor === 0 ? state.startFen : (plies[state.cursor - 1]?.fenAfter ?? state.startFen);

/**
 * Plays a move at the cursor. If it matches the next move already in the line, just steps
 * forward; otherwise the moves after the cursor are replaced by the new one.
 */
export function playMove(
  state: BoardState,
  plies: Ply[],
  from: string,
  to: string,
  promotion?: string
): { state: BoardState; move: Move } | null {
  const chess = new Chess(fenAtCursor(state, plies));
  const move = tryMove(chess, from, to, promotion);
  if (!move) return null;
  const uci = move.from + move.to + (move.promotion ?? '');
  const cursor = Math.min(state.cursor, plies.length);
  if (state.moves[cursor] === uci) {
    return { state: { ...state, cursor: cursor + 1 }, move };
  }
  return {
    state: { ...state, moves: [...state.moves.slice(0, cursor), uci], cursor: cursor + 1 },
    move,
  };
}

/** Removes the last `count` moves on the board (and anything after the cursor). */
export function takeBack(state: BoardState, count = 1): BoardState {
  if (state.cursor === 0) return state;
  const nextCursor = Math.max(0, state.cursor - Math.max(1, count));
  return { ...state, moves: state.moves.slice(0, nextCursor), cursor: nextCursor };
}

export function toPgn(state: BoardState, plies: Ply[]): string {
  const headers =
    state.startFen === START_FEN ? '' : `[SetUp "1"]\n[FEN "${state.startFen}"]\n\n`;
  const parts: string[] = [];
  plies.forEach((p, i) => {
    const moveNo = p.fenBefore.split(' ')[5] ?? '1';
    if (p.color === 'w') parts.push(`${moveNo}.`);
    else if (i === 0) parts.push(`${moveNo}...`);
    parts.push(p.san);
  });
  return headers + parts.join(' ');
}

const MAX_POSITION_INPUT_CHARS = 100_000;
const MAX_BOARD_MOVES = 600;

/** Reads pasted text as a FEN, or failing that as a PGN. Returns null if neither parses. */
export function parsePosition(text: string): BoardState | null {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > MAX_POSITION_INPUT_CHARS) return null;
  if (trimmed.length <= 128 && !/[\r\n]/.test(trimmed)) {
    try {
      const fen = new Chess(trimmed).fen();
      return emptyState(fen);
    } catch {
      /* not a FEN */
    }
  }
  try {
    const chess = new Chess();
    chess.loadPgn(trimmed);
    const history = chess.history({ verbose: true });
    if (history.length > MAX_BOARD_MOVES) return null;
    const startFen = history[0]?.before ?? chess.fen();
    const moves = history.map((m) => m.from + m.to + (m.promotion ?? ''));
    if (moves.length === 0 && startFen === START_FEN) return null;
    return { startFen, moves, cursor: moves.length };
  } catch {
    return null;
  }
}

/** Game-over message for the position at the cursor, or null. Repetition uses the move history. */
export function gameStatus(state: BoardState, plies: Ply[]): string | null {
  const fen = fenAtCursor(state, plies);
  try {
    const chess = new Chess(fen);
    if (chess.isCheckmate()) return `Checkmate. ${chess.turn() === 'w' ? 'Black' : 'White'} wins.`;
    if (chess.isStalemate()) return 'Stalemate. Draw.';
    if (chess.isInsufficientMaterial()) return 'Draw: insufficient material.';
    if (chess.isDraw()) return 'Draw: 50-move rule.';
  } catch {
    return null;
  }
  // Threefold repetition: same placement, side to move, castling and en passant rights.
  const key = (f: string) => f.split(' ').slice(0, 4).join(' ');
  const target = key(fen);
  let seen = key(state.startFen) === target ? 1 : 0;
  for (const p of plies.slice(0, state.cursor)) if (key(p.fenAfter) === target) seen++;
  return seen >= 3 ? 'Draw: threefold repetition.' : null;
}

/** How the game stands for one player. Unfinished games count as a draw, as in an imported PGN. */
export function resultFor(state: BoardState, plies: Ply[], player: 'w' | 'b'): 'win' | 'loss' | 'draw' {
  const end = { ...state, cursor: plies.length };
  const chess = new Chess(fenAtCursor(end, plies));
  if (!chess.isCheckmate()) return 'draw';
  return chess.turn() === player ? 'loss' : 'win';
}

/** Restores a board saved earlier, dropping anything that no longer replays cleanly. */
export function sanitizeBoard(raw: unknown): BoardState | null {
  const b = raw as BoardState;
  if (
    !b ||
    typeof b.startFen !== 'string' ||
    b.startFen.length === 0 ||
    b.startFen.length > 128 ||
    /[\r\n]/.test(b.startFen) ||
    !Array.isArray(b.moves) ||
    b.moves.length > MAX_BOARD_MOVES ||
    typeof b.cursor !== 'number' ||
    !Number.isFinite(b.cursor)
  ) {
    return null;
  }
  let normalizedFen: string;
  try {
    normalizedFen = new Chess(b.startFen).fen();
  } catch {
    return null;
  }
  const moves = b.moves.filter((m): m is string => typeof m === 'string');
  const candidate: BoardState = { startFen: normalizedFen, moves, cursor: 0 };
  const plies = replay({ ...candidate, cursor: moves.length });
  if (plies.length === 0 && moves.length > 0) return null;
  const valid = moves.slice(0, plies.length);
  return { startFen: normalizedFen, moves: valid, cursor: Math.max(0, Math.min(valid.length, Math.floor(b.cursor))) };
}
