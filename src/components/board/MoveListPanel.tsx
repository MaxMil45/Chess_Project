import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { AnalyzedMove } from '../../types/chess';
import { getClassificationMeta } from '../../engine/moveClassifier';
import { keepRowInView } from '../../utils/scroll';

interface MoveListPanelProps {
  moves: AnalyzedMove[];
  activePly: number; // 0 = start pos, 1 = after moves[0], etc.
  onSelectPly: (ply: number) => void;
  className?: string;
  emptyText?: string;
  /** The player's own tries, keyed by the ply they branch from. */
  tries?: Record<number, { san: string }[]>;
  activeTry?: { ply: number; idx: number } | null;
  onSelectTry?: (ply: number, idx: number) => void;
  onRemoveTry?: (ply: number) => void;
}

const NO_TRIES: Record<number, { san: string }[]> = {};

export const MoveListPanel: React.FC<MoveListPanelProps> = ({
  moves,
  activePly,
  onSelectPly,
  className = '',
  emptyText = 'Moves will appear here...',
  tries = NO_TRIES,
  activeTry = null,
  onSelectTry,
  onRemoveTry,
}) => {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    keepRowInView(listRef.current, activeRef.current);
  }, [activePly, activeTry?.ply, activeTry?.idx]);

  const pairs: { moveNumber: number; white?: AnalyzedMove; black?: AnalyzedMove }[] = [];
  // A PGN can start mid-game, including on Black's half of the first row.
  const offset = moves[0]?.color === 'b' ? 1 : 0;
  const firstNumber = Number(moves[0]?.fenBefore.split(' ')[5]) || 1;
  for (let i = -offset; i < moves.length; i += 2) {
    pairs.push({
      moveNumber: firstNumber + pairs.length,
      white: moves[i],
      black: moves[i + 1],
    });
  }

  /** Tries shown under a row: those that branch from either of its moves, or after the last move. */
  const triesUnder = (rowIdx: number) =>
    Object.keys(tries)
      .map(Number)
      .filter((ply) => tries[ply].length > 0 && Math.min(Math.floor((ply + offset) / 2), pairs.length - 1) === rowIdx)
      .sort((a, b) => a - b);

  return (
    <div ref={listRef} className={`flex-1 overflow-y-auto px-2 py-1.5 font-mono text-xs bg-[#1c1b18] min-h-0 ${className}`}>
      {pairs.length === 0 ? (
        <div className="h-full min-h-[60px] flex items-center justify-center text-zinc-500 font-sans text-xs italic">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-0.5">
          {pairs.map((pair, rowIdx) => (
            <React.Fragment key={pair.moveNumber}>
            <div
              className={`grid grid-cols-[30px_1fr_1fr] items-center rounded ${
                rowIdx % 2 === 1 ? 'bg-white/[0.02]' : ''
              }`}
            >
              <span className="text-zinc-500 text-xs pl-1.5 select-none">
                {pair.moveNumber}.
              </span>

              {[pair.white, pair.black].map((mv, idx) => {
                if (!mv) return <div key={`empty-${idx}`} />;
                const isSelected = !activeTry && activePly === mv.ply;
                const meta = getClassificationMeta(mv.classification);
                const showIcon = meta.symbol;
                const isErr =
                  mv.classification &&
                  ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(mv.classification);
                return (
                  <button
                    key={mv.ply}
                    ref={isSelected ? activeRef : null}
                    onClick={() => onSelectPly(mv.ply)}
                    title={
                      mv.bestMoveSan && isErr
                        ? `${meta.label} (-${Math.round(mv.winProbDrop ?? 0)}% win) • Best: ${mv.bestMoveSan}`
                        : meta.label || undefined
                    }
                    className={`flex items-center gap-1.5 px-2 py-1 rounded text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#3c3a35] text-white ring-1 ring-white/25'
                        : 'text-zinc-200 hover:bg-white/[0.06]'
                    }`}
                  >
                    {showIcon ? (
                      <span
                        className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[11px] font-black text-white shrink-0 leading-none"
                        style={{ backgroundColor: meta.color }}
                      >
                        {meta.symbol}
                      </span>
                    ) : (
                      <span className="w-4 shrink-0" />
                    )}
                    <span
                      className="font-semibold truncate"
                      style={
                        !isSelected &&
                        mv.classification &&
                        ['brilliant', 'great', 'miss', 'blunder', 'mistake'].includes(mv.classification)
                          ? { color: meta.color }
                          : undefined
                      }
                    >
                      {mv.san}
                    </span>
                  </button>
                );
              })}
            </div>
            {triesUnder(rowIdx).map((ply) => (
              <div
                key={`try-${ply}`}
                role="group"
                aria-label="Your line"
                className="ml-[30px] mr-1 my-0.5 flex items-start gap-1 rounded border-l-2 border-sky-400/60 bg-sky-400/[0.07] pl-1.5"
              >
                <div className="flex-1 min-w-0 flex flex-wrap items-center">
                  {tries[ply].map((mv, i) => {
                    const at = offset + ply + i;
                    const on = activeTry?.ply === ply && activeTry.idx === i + 1;
                    const number = firstNumber + Math.floor(at / 2);
                    return (
                      <button
                        key={i}
                        ref={on ? activeRef : null}
                        onClick={() => onSelectTry?.(ply, i + 1)}
                        className={`px-1 py-1 rounded cursor-pointer ${
                          on ? 'bg-[#3c3a35] text-white ring-1 ring-white/25' : 'text-sky-200 hover:bg-white/[0.06]'
                        }`}
                      >
                        {at % 2 === 0 ? `${number}. ` : i === 0 ? `${number}... ` : ''}
                        {mv.san}
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => onRemoveTry?.(ply)}
                  aria-label="Remove your line"
                  title="Remove your line"
                  className="p-1.5 text-zinc-400 hover:text-white cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};
