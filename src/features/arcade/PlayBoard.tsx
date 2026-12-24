/** The Arcade board as on a chess site: names, captured pieces and clocks around it, and arrows to look back. */
import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { useAppStore } from '../../store/useAppStore';
import type { Color } from '../../types/chess';
import { computeMaterialDiff } from '../../utils/chessHelpers';
import { lostPieces, type Trail } from './trail';
import { FlipCover } from './ui';

const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' } as const;

/** The board's own piece images, small. */
const Captured: React.FC<{ pieces: (keyof typeof PIECE)[]; color: Color }> = ({ pieces, color }) => (
  <span className="cg-wrap kf-captured" aria-hidden="true">
    {pieces.map((p, i) =>
      React.createElement('piece', {
        key: i,
        class: `${PIECE[p]} ${color === 'w' ? 'white' : 'black'}${i > 0 && pieces[i - 1] !== p ? ' kf-next-kind' : ''}`,
      })
    )}
  </span>
);

const PlayerRow: React.FC<{ name: string; color: Color; fen: string; captured: boolean; clock?: React.ReactNode }> = ({
  name,
  color,
  fen,
  captured,
  clock,
}) => {
  const enemy = color === 'w' ? 'b' : 'w';
  const taken = lostPieces(fen)[enemy];
  const { diff } = computeMaterialDiff(fen);
  const lead = color === 'w' ? diff : -diff;
  const words = Object.entries(PIECE)
    .map(([k, word]) => [taken.filter((p) => p === k).length, word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => `${n} ${word}${n === 1 ? '' : 's'}`)
    .join(', ');
  return (
    <div className="h-8 flex items-center gap-2 text-xs">
      <span className={`w-3 h-3 rounded-sm border border-white/30 shrink-0 ${color === 'w' ? 'bg-white' : 'bg-black'}`} aria-hidden="true" />
      <span className="font-bold text-zinc-100 truncate max-w-[9rem]">{name}</span>
      {captured && (
        <>
          <Captured pieces={taken} color={enemy} />
          <span className="sr-only">
            {name} captured: {words || 'nothing'}.
          </span>
        </>
      )}
      {lead > 0 && <span className="font-bold text-zinc-300 tabular-nums">+{lead}</span>}
      {clock && <span className="ml-auto shrink-0">{clock}</span>}
    </div>
  );
};

type StageProps = React.ComponentProps<typeof ChessBoardStage>;

interface Props {
  /** The player's own colour. */
  color: Color;
  flipped: boolean;
  opponent: string;
  trail: Trail;
  /** False while the board shows something outside the game, such as a replayed moment. */
  canLookBack: boolean;
  /** False for made-up positions, where nothing was really captured. */
  captured?: boolean;
  clock?: React.ReactNode;
  stage: Omit<StageProps, 'theme' | 'orientation'>;
}

export const PlayBoard: React.FC<Props> = ({ color, flipped, opponent, trail, canLookBack, captured = true, clock, stage }) => {
  const { boardTheme } = useAppStore();
  const count = trail.steps.length;
  // How far the player has looked, tied to the position it was opened from: any new move returns to the game.
  const [look, setLook] = useState<{ at: number; from: string } | null>(null);
  const live = `${stage.fen}|${count}|${flipped}`;
  const at = canLookBack && look?.from === live ? look.at : count;
  const go = (n: number) => {
    const to = Math.max(0, Math.min(count, n));
    setLook(to === count ? null : { at: to, from: live });
  };

  useEffect(() => {
    if (!canLookBack) return;
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // On the board itself the arrow keys move between squares.
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || el?.closest('input, textarea, select, [aria-roledescription="chess board"]')) return;
      if (e.key === 'ArrowLeft') go(at - 1);
      else if (e.key === 'ArrowRight') go(at + 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const back = at < count;
  const uci = back && at > 0 ? trail.steps[at - 1].uci : null;
  const shown: Omit<StageProps, 'theme' | 'orientation'> = back
    ? {
        fen: at === 0 ? trail.start : trail.steps[at - 1].fen,
        lastMove: uci ? [uci.slice(0, 2), uci.slice(2, 4)] : null,
        interactive: false,
      }
    : stage;
  const bottom: Color = flipped ? (color === 'w' ? 'b' : 'w') : color;
  const row = (c: Color) => (
    <PlayerRow name={c === color ? 'You' : opponent} color={c} fen={shown.fen} captured={captured} clock={c === color ? clock : undefined} />
  );
  const numbers = useMemo(() => label(trail), [trail]);
  const step = 'flex-1 h-9 rounded-lg bg-[#2a2925] hover:bg-[#35332e] text-zinc-100 disabled:opacity-35 disabled:cursor-default cursor-pointer flex items-center justify-center';

  return (
    <div>
      {row(bottom === 'w' ? 'b' : 'w')}
      <div className="relative">
        <ChessBoardStage {...shown} theme={boardTheme} orientation={bottom === 'w' ? 'white' : 'black'} />
        {flipped && <FlipCover />}
      </div>
      {row(bottom)}
      <div className="flex gap-1.5 items-center" role="group" aria-label="Look back through the moves">
        <button className={step} aria-label="First position" disabled={!canLookBack || at === 0} onClick={() => go(0)}>
          <ChevronsLeft className="w-4 h-4" />
        </button>
        <button className={step} aria-label="Previous move" disabled={!canLookBack || at === 0} onClick={() => go(at - 1)}>
          <ChevronLeft className="w-5 h-5" />
        </button>
        <span className={`w-28 text-center text-xs font-bold tabular-nums ${back ? 'text-amber-200' : 'text-zinc-300'}`} aria-live="polite">
          {at === 0 ? 'Start' : numbers[at - 1]}
        </span>
        <button className={step} aria-label="Next move" disabled={!back} onClick={() => go(at + 1)}>
          <ChevronRight className="w-5 h-5" />
        </button>
        <button className={step} aria-label="Back to the current position" disabled={!back} onClick={() => go(count)}>
          <ChevronsRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};

/** "14. Nf3" or "14… Nc6" for each step. */
function label(trail: Trail): string[] {
  let fen = trail.start;
  return trail.steps.map((s) => {
    const [, turn, , , , no] = fen.split(' ');
    fen = s.fen;
    return `${no}${turn === 'w' ? '.' : '…'} ${s.san}`;
  });
}
