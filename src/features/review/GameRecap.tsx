import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
import { resultLabel } from './gameResult';
import React from 'react';
import { ListChecks, RotateCcw } from 'lucide-react';
import type { AnalyzedMove, Color, GameMeta } from '../../types/chess';
import { turningMove } from './gameStats';

interface Props {
  result?: GameMeta['result'];
  moves: AnalyzedMove[];
  userColor: Color;
  accuracy: number | null;
  opponentAccuracy: number | null;
  mistakeCount: number;
  onRetry: () => void;
  onSummary: () => void;
}

/** A finished review's conclusion, kept short so the move list stays in view. The rest is in Summary. */
export const GameRecap: React.FC<Props> = ({
  result,
  moves,
  userColor,
  accuracy,
  opponentAccuracy,
  mistakeCount,
  onRetry,
  onSummary,
}) => {
  const turning = turningMove(moves, userColor);

  return (
    <section aria-label="Game recap" className="px-3 py-2.5 bg-[#22211d] border-b border-white/[0.07] space-y-2">
      {result && <p className="text-xs font-semibold text-zinc-300">{resultLabel[result]}</p>}
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-extrabold text-white">
          {turning ? `Turned on move ${reviewMoveNumber(turning)}: ${turning.san}` : 'No single turning point'}
        </h2>
        {accuracy !== null && (
          <span className="text-xs text-zinc-400 shrink-0">
            You <b className="text-white font-mono">{accuracy}%</b>
            {opponentAccuracy !== null && (
              <>
                {' '}
                · Them <b className="text-zinc-200 font-mono">{opponentAccuracy}%</b>
              </>
            )}
          </span>
        )}
      </div>
      {turning && (
        <p className="text-xs text-zinc-300 leading-snug line-clamp-2">
          Winning chances {Math.round(turning.winProbBefore ?? 50)}% → {Math.round(turning.winProbAfter ?? 50)}%.
          {turning.reason && ` ${turning.reason}`}
        </p>
      )}
      <div className="flex gap-1.5">
        {mistakeCount > 0 && (
          <button
            onClick={onRetry}
            className="flex-1 py-2 px-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Fix {mistakeCount} mistake{mistakeCount === 1 ? '' : 's'}
          </button>
        )}
        <button
          onClick={onSummary}
          className="flex-1 py-2 px-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <ListChecks className="w-3.5 h-3.5" /> Full summary
        </button>
      </div>
    </section>
  );
};
