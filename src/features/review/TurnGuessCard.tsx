import React from 'react';
import { HelpCircle } from 'lucide-react';

interface Props {
  viewPly: number;
  totalMoves: number;
  currentSan: string | null;
  onGuess: () => void;
  onSkip: () => void;
}

/** Asked once before a recap when a game has a clear turning point. */
export const TurnGuessCard: React.FC<Props> = ({
  viewPly,
  totalMoves,
  currentSan,
  onGuess,
  onSkip,
}) => {
  const moveNumber = Math.ceil(viewPly / 2);

  return (
    <section aria-label="Where did it turn?" className="p-4 bg-[#22211d] border-b border-white/[0.07] space-y-3">
      <div>
        <h2 className="text-base font-extrabold text-white flex items-center gap-2">
          <HelpCircle className="w-4 h-4 text-[#9ad163] shrink-0" aria-hidden="true" />
          Where did it turn?
        </h2>
        <p className="text-sm text-zinc-200 leading-relaxed mt-1.5">
          Step through the game, then pick the move where it swung against you.
        </p>
        <p className="text-xs text-zinc-400 mt-1.5" aria-live="polite">
          {viewPly === 0
            ? `At the start of ${Math.ceil(totalMoves / 2)} moves — step to a move first.`
            : `Move ${moveNumber}${currentSan ? ` (${currentSan})` : ''} selected`}
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={viewPly === 0}
          onClick={onGuess}
          className="flex-1 min-w-[9rem] min-h-[40px] py-2.5 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-40 text-[#161512] text-sm font-extrabold cursor-pointer transition"
        >
          It turned here
        </button>
        <button
          type="button"
          onClick={onSkip}
          className="flex-1 min-w-[7rem] min-h-[40px] py-2.5 px-3 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-sm font-bold cursor-pointer transition"
        >
          Show me
        </button>
      </div>
    </section>
  );
};
