/** What a line of moves really wins, in words a player can check on the board. */
import { Chess } from 'chess.js';
import { detectMoveMotif } from '../../analysis/tacticalMotifs';
import type { Color, TacticMotif } from '../../types/chess';
import { tryMoveUci } from '../../utils/chessHelpers';
import { balance, PIECE_NAME, PIECE_VALUE } from '../arcade/engine';

export interface Outcome {
  /** Half-moves up to and including the move that settles it. */
  plies: number;
  /** Moves the winning side has to find. */
  moves: number;
  mate: boolean;
  /** Points of material won. */
  gain: number;
  /** Pieces won and given up, with equal trades left out. */
  won: string[];
  gave: string[];
  /** Material goes down first and comes back later. */
  sacrifice: boolean;
}

/** Less than this is a pawn here or there. */
export const WORTH = 2;

/** Takes equal pieces off both lists. */
function withoutTrades(won: string[], gave: string[]): { won: string[]; gave: string[] } {
  const left = [...gave];
  const kept = won.filter((p) => {
    const i = left.indexOf(p);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
  return { won: kept, gave: left };
}

/** Null when the side to move does not clearly win anything in this line. */
export function outcomeOf(fen: string, pv: string[]): Outcome | null {
  const chess = new Chess(fen);
  const me = chess.turn() as Color;
  const start = balance(chess, me);
  const won: string[] = [];
  const gave: string[] = [];
  /** Taken after each reply, when the other side has had its say. */
  const settled: { gain: number; won: string[]; gave: string[] }[] = [];
  for (let i = 0; i < pv.length; i++) {
    const mv = tryMoveUci(chess, pv[i]);
    if (!mv) break;
    if (mv.captured) (mv.color === me ? won : gave).push(mv.captured);
    if (mv.color === me && chess.isCheckmate()) {
      return { plies: i + 1, moves: i / 2 + 1, mate: true, gain: 0, won: [], gave: [], sacrifice: (settled[0]?.gain ?? 0) <= -WORTH };
    }
    if (i % 2 === 1) settled.push({ gain: balance(chess, me) - start, won: [...won], gave: [...gave] });
  }
  const k = settled.findIndex((_, i) => settled.slice(i).every((s) => s.gain >= WORTH));
  if (k < 0) return null;
  return {
    plies: 2 * k + 1,
    moves: k + 1,
    mate: false,
    gain: settled[k].gain,
    ...withoutTrades(settled[k].won, settled[k].gave),
    sacrifice: k > 0 && settled[0].gain <= -WORTH,
  };
}

const NUMBER = ['', 'a', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

/** "a queen and two pawns", most valuable first. */
export function pieceList(pieces: string[]): string {
  const kinds = [...new Set(pieces)].sort((a, b) => PIECE_VALUE[b] - PIECE_VALUE[a]);
  const parts = kinds.map((k) => {
    const n = pieces.filter((p) => p === k).length;
    return `${NUMBER[n] ?? n} ${PIECE_NAME[k]}${n === 1 ? '' : 's'}`;
  });
  return parts.length < 2 ? (parts[0] ?? '') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "win a queen for a bishop", "win a rook", "force checkmate". */
export function prize(o: Outcome): string {
  if (o.mate) return 'force checkmate';
  // Winning by promotion takes no piece.
  if (o.won.length === 0) return 'get a new queen';
  return `win ${pieceList(o.won)}${o.gave.length ? ` for ${pieceList(o.gave)}` : ''}`;
}

export function winnerMoves(fen: string, pv: string[], plies: number): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (let i = 0; i < Math.min(plies, pv.length); i++) {
    const mv = tryMoveUci(chess, pv[i]);
    if (!mv) break;
    if (i % 2 === 0) out.push(mv.san);
  }
  return out;
}

/** "Bxf7+, then Ne5+, then Nxd7. You win a queen and a pawn for a bishop." */
export function tellWin(fen: string, pv: string[], who: 'you' | 'they' = 'you'): string {
  const o = outcomeOf(fen, pv);
  if (!o) return '';
  const moves = winnerMoves(fen, pv, o.plies).join(', then ');
  if (o.mate) return `${moves}: checkmate.`;
  return `${moves}. ${who === 'you' ? 'You' : 'They'} ${prize(o)}.`;
}

// ───────── patterns ─────────

export type PatternId = 'mate' | 'sacrifice' | 'fork' | 'pin' | 'skewer' | 'discovered' | 'defender' | 'loose' | 'combo';

export const PATTERNS: Record<PatternId, { name: string; ask: string; themes: string[] }> = {
  mate: { name: 'Checkmate', ask: 'Can I check their king, and where could it run?', themes: ['mateIn2', 'mateIn1', 'backRankMate', 'mateIn3'] },
  sacrifice: { name: 'Give a piece to win more', ask: 'What if I take that anyway? Where does their king or queen end up?', themes: ['sacrifice', 'attraction', 'deflection'] },
  fork: { name: 'Attack two things at once', ask: 'Can one move attack two pieces?', themes: ['fork'] },
  pin: { name: 'Stuck in front of something bigger', ask: 'Which of their pieces can’t move without losing what is behind it?', themes: ['pin'] },
  skewer: { name: 'Chase one, take the one behind', ask: 'Are two of their pieces on one line?', themes: ['skewer'] },
  discovered: { name: 'Move one, attack with another', ask: 'What opens up behind my piece when it moves?', themes: ['discoveredAttack'] },
  defender: { name: 'Remove the guard', ask: 'What is guarding that piece, and can I take the guard?', themes: ['capturingDefender', 'deflection'] },
  loose: { name: 'Take what is loose', ask: 'Which of their pieces has nothing guarding it?', themes: ['hangingPiece'] },
  combo: { name: 'Win something in two or three moves', ask: 'After their only good reply, what can I take?', themes: ['trappedPiece', 'intermezzo', 'deflection'] },
};

const MOTIF_PATTERN: Partial<Record<TacticMotif, PatternId>> = {
  Fork: 'fork',
  Pin: 'pin',
  Skewer: 'skewer',
  'Discovered Attack': 'discovered',
  'Removing the Defender': 'defender',
};

export function patternOf(fen: string, pv: string[], o: Outcome): PatternId {
  if (o.mate) return 'mate';
  if (o.sacrifice) return 'sacrifice';
  if (o.moves === 1) return 'loose';
  const chess = new Chess(fen);
  for (let i = 0; i < o.plies; i++) {
    const motif = i % 2 === 0 ? detectMoveMotif(chess.fen(), pv[i])?.motif : undefined;
    const pattern = motif && MOTIF_PATTERN[motif];
    if (pattern) return pattern;
    if (!tryMoveUci(chess, pv[i])) break;
  }
  return 'combo';
}
