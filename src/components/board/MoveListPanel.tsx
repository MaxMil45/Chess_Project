import React, { useEffect, useRef } from 'react';
import type { AnalyzedMove } from '../../types/chess';
import { getClassificationMeta } from '../../engine/moveClassifier';

interface MoveListPanelProps {
  moves: AnalyzedMove[];
  activePly: number; // 0 = start pos, 1 = after moves[0], etc.
  onSelectPly: (ply: number) => void;
}

const BADGE_IN_LIST = new Set([
  'brilliant',
  'great',
  'best',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
  'book',
]);

export const MoveListPanel: React.FC<MoveListPanelProps> = ({
  moves,
  activePly,
  onSelectPly,
}) => {
  const activeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (activeRef.current) {
      activeRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activePly]);

  const pairs: { moveNumber: number; white?: AnalyzedMove; black?: AnalyzedMove }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      moveNumber: Math.floor(i / 2) + 1,
      white: moves[i],
      black: moves[i + 1],
    });
  }

  return (
    <div className="flex-1 overflow-y-auto px-2 py-1.5 font-mono text-xs bg-[#1c1b18] min-h-0">
      {pairs.length === 0 ? (
        <div className="h-full flex items-center justify-center text-zinc-500 font-sans text-xs italic">
          Pick a game on the left to review...
        </div>
      ) : (
        <div className="space-y-0.5">
          {pairs.map((pair, rowIdx) => (
            <div
              key={pair.moveNumber}
              className={`grid grid-cols-[30px_1fr_1fr] items-center rounded ${
                rowIdx % 2 === 1 ? 'bg-white/[0.02]' : ''
              }`}
            >
              <span className="text-zinc-500 text-[11px] pl-1.5 select-none">
                {pair.moveNumber}.
              </span>

              {[pair.white, pair.black].map((mv, idx) => {
                if (!mv) return <div key={idx} />;
                const isSelected = activePly === mv.ply;
                const meta = getClassificationMeta(mv.classification);
                const showIcon = mv.classification && BADGE_IN_LIST.has(mv.classification) && meta.symbol;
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
                        className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[9px] font-black text-white shrink-0 leading-none"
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
          ))}
        </div>
      )}
    </div>
  );
};
