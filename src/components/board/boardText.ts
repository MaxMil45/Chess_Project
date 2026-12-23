import { Chess } from 'chess.js';

const NAMES: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const ORDER = ['k', 'q', 'r', 'b', 'n', 'p'];

/** Reads a position aloud for screen readers: "White: king e1, pawns a2 b2. Black: ... White to move." */
export function describePosition(fen: string): string {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return 'Position unavailable.';
  }
  const cells = chess.board().flat();
  const side = (color: 'w' | 'b') =>
    ORDER.map((type) => {
      const squares = cells.filter((c) => c?.color === color && c.type === type).map((c) => c!.square);
      if (squares.length === 0) return '';
      return `${NAMES[type]}${squares.length > 1 ? 's' : ''} ${squares.join(' ')}`;
    })
      .filter(Boolean)
      .join(', ');
  const state = chess.isCheckmate() ? 'Checkmate.' : chess.isStalemate() ? 'Stalemate.' : chess.inCheck() ? 'Check.' : '';
  return `White: ${side('w')}. Black: ${side('b')}. ${chess.turn() === 'w' ? 'White' : 'Black'} to move. ${state}`.trim();
}

/** "e4, white pawn" or "e5, empty". */
export function describeSquare(fen: string, square: string): string {
  try {
    const piece = new Chess(fen).get(square as never);
    return piece ? `${square}, ${piece.color === 'w' ? 'white' : 'black'} ${NAMES[piece.type]}` : `${square}, empty`;
  } catch {
    return square;
  }
}

/** Moves a keyboard cursor one square on screen, staying on the board. */
export function stepSquare(square: string, key: string, orientation: 'white' | 'black'): string {
  const flip = orientation === 'white' ? 1 : -1;
  let file = square.charCodeAt(0) - 97;
  let rank = Number(square[1]);
  if (key === 'ArrowLeft') file -= flip;
  if (key === 'ArrowRight') file += flip;
  if (key === 'ArrowUp') rank += flip;
  if (key === 'ArrowDown') rank -= flip;
  file = Math.max(0, Math.min(7, file));
  rank = Math.max(1, Math.min(8, rank));
  return `${String.fromCharCode(97 + file)}${rank}`;
}
