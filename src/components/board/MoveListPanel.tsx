import React, { useEffect, useRef } from 'react';
import type { AnalyzedMove } from '../../types/chess';
import { getClassificationMeta } from '../../engine/moveClassifier';

interface MoveListPanelProps {
  moves: AnalyzedMove[];
  activePly: number; // 0 = start pos, 1 = after moves[0], etc.
  onSelectPly: (ply: number) => void;
}

export const MoveListPanel: React.FC<MoveListPanelProps> = ({
  moves,
  activePly,
  onSelectPly,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [moves.length]);

  const pairs: { moveNumber: number; white?: AnalyzedMove; black?: AnalyzedMove }[] = [];
  for (let i = 0; i < moves.length; i += 2) {
    pairs.push({
      moveNumber: Math.floor(i / 2) + 1,
      white: moves[i],
      black: moves[i + 1],
    });
  }

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-y-auto px-2 py-1.5 font-mono text-xs bg-[#1c1b18]"
    >
      {pairs.length === 0 ? (
        <div className="h-full flex items-center justify-center text-zinc-500 font-sans text-xs italic">
          Make a move on the board to begin...
        </div>
      ) : (
        <div className="space-y-0.5">
          {pairs.map((pair) => (
            <div
              key={pair.moveNumber}
              className="grid grid-cols-[32px_1fr_1fr] items-center rounded hover:bg-white/[0.03]"
            >
              <span className="text-zinc-500 text-[11px] pl-1.5 select-none">
                {pair.moveNumber}.
              </span>

              {[pair.white, pair.black].map((mv, idx) => {
                if (!mv) return <div key={idx} />;
                const isSelected = activePly === mv.ply;
                const meta = getClassificationMeta(mv.classification);
                return (
                  <button
                    key={mv.ply}
                    onClick={() => onSelectPly(mv.ply)}
                    className={`flex items-center justify-between px-2 py-1 rounded text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-[#81b64c]/25 text-white ring-1 ring-[#81b64c]/60'
                        : 'text-zinc-200 hover:bg-white/[0.06]'
                    }`}
                  >
                    <span className="font-semibold">{mv.san}</span>
                    {meta.symbol && (
                      <span
                        className="text-[10px] font-bold px-1 rounded"
                        style={{ color: meta.color, backgroundColor: meta.bg }}
                        title={
                          mv.bestMoveSan && mv.classification && ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(mv.classification)
                            ? `${meta.label} (-${Math.round(mv.winProbDrop ?? 0)}% win) • Best: ${mv.bestMoveSan}`
                            : meta.label
                        }
                      >
                        {meta.symbol}
                      </span>
                    )}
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
