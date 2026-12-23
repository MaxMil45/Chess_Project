import { create } from 'zustand';
import { Chess } from 'chess.js';
import type { Risk } from '../analysis/consequences';
import { tryMoveUci } from '../utils/chessHelpers';

/** The wrong move being explained right now, and which of its risks the player is reading. */
interface Topic {
  key: string;
  before: string;
  after: string;
  lastMove: [string, string];
  risks: Risk[];
  /** Text of the risk to draw; null once switched off. */
  selected: string | null;
  /** The player asked for it, so it may also replace the position they are trying again from. */
  picked: boolean;
}

interface BoardMarksState {
  topic: Topic | null;
  /** Which side of the wrong move the board on screen shows; null if it shows something else. */
  board: 'before' | 'after' | null;
  open: (fen: string, uci: string, risks: Risk[]) => void;
  close: (fen: string, uci: string) => void;
  pick: (text: string | null) => void;
  /** Gives the board back to the player. */
  release: () => void;
  setBoard: (board: BoardMarksState['board']) => void;
}

const keyOf = (fen: string, uci: string) => `${fen} ${uci}`;
/** Piece placement and side to move: enough to tell positions apart here. */
const place = (fen: string) => fen.split(' ').slice(0, 2).join(' ');

export function boardSide(topic: Topic | null, fen: string): 'before' | 'after' | null {
  if (!topic) return null;
  const p = place(fen);
  return p === place(topic.after) ? 'after' : p === place(topic.before) ? 'before' : null;
}

/** What a board showing `fen` should draw. `preview` means it must show the position after the wrong move instead. */
export function marksOn(topic: Topic | null, fen: string) {
  const side = boardSide(topic, fen);
  if (!topic || !side || (side === 'before' && !topic.picked)) return null;
  const risk = topic.risks.find((r) => r.text === topic.selected);
  if (!risk) return null;
  return { risk, fen: topic.after, lastMove: topic.lastMove, picked: topic.picked, preview: side === 'before' };
}

/** The board already marks the move just played, so an arrow for it would only add clutter. */
export const withoutPlayed = <T extends { from: string; to: string }>(arrows: T[], played: [string, string] | null) =>
  played ? arrows.filter((a) => a.from !== played[0] || a.to !== played[1]) : arrows;

export const useBoardMarks = create<BoardMarksState>((set) => ({
  topic: null,
  board: null,
  open: (fen, uci, risks) =>
    set(({ topic }) => {
      const key = keyOf(fen, uci);
      // The engine may add detail while the player reads: keep their choice if it is still there.
      if (topic?.key === key && (topic.selected === null || risks.some((r) => topic.picked && r.text === topic.selected))) {
        return { topic: { ...topic, risks } };
      }
      const chess = new Chess(fen);
      const move = tryMoveUci(chess, uci);
      if (!move) return { topic: null };
      return {
        topic: {
          key,
          before: fen,
          after: chess.fen(),
          lastMove: [move.from, move.to],
          risks,
          selected: risks[0]?.text ?? null,
          picked: false,
        },
      };
    }),
  close: (fen, uci) => set((s) => (s.topic?.key === keyOf(fen, uci) ? { topic: null } : s)),
  pick: (text) => set((s) => (s.topic ? { topic: { ...s.topic, selected: text, picked: text !== null } } : s)),
  release: () => set((s) => (s.topic?.picked ? { topic: { ...s.topic, picked: false } } : s)),
  setBoard: (board) => set((s) => (s.board === board ? s : { board })),
}));
