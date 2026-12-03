import React from 'react';
import type { EvalScore } from '../../types/chess';
import { evalToWhiteWinPercent, formatEvalScore } from '../../engine/moveClassifier';

interface EvalBarProps {
  score: EvalScore | null;
  orientation: 'white' | 'black';
  hidden?: boolean;
}

export const EvalBar: React.FC<EvalBarProps> = ({ score, orientation, hidden = false }) => {
  if (hidden) {
    return (
      <div className="w-7 h-full rounded-md bg-[#262421] border border-white/5 flex items-center justify-center">
        <span className="text-[10px] font-bold text-zinc-500 [writing-mode:vertical-rl] tracking-widest uppercase">
          HIDDEN
        </span>
      </div>
    );
  }

  const whitePct = score ? evalToWhiteWinPercent(score) : 50;
  const clampedPct = Math.max(4, Math.min(96, whitePct));
  const label = formatEvalScore(score);
  const whiteWinning = whitePct >= 50;

  // White bar height when White is at bottom vs top
  const bottomWhite = orientation === 'white';

  return (
    <div
      className="relative w-7 h-full rounded-md overflow-hidden bg-[#2b2926] ring-1 ring-white/10 select-none flex flex-col justify-between shrink-0"
      title={`Stockfish 19 Eval: ${label}`}
    >
      {bottomWhite ? (
        <>
          <div
            className="w-full bg-[#383633] transition-all duration-300 ease-out"
            style={{ height: `${100 - clampedPct}%` }}
          />
          <div
            className="w-full bg-[#ebe9e4] transition-all duration-300 ease-out"
            style={{ height: `${clampedPct}%` }}
          />
        </>
      ) : (
        <>
          <div
            className="w-full bg-[#ebe9e4] transition-all duration-300 ease-out"
            style={{ height: `${clampedPct}%` }}
          />
          <div
            className="w-full bg-[#383633] transition-all duration-300 ease-out"
            style={{ height: `${100 - clampedPct}%` }}
          />
        </>
      )}

      <span
        className={`absolute inset-x-0 text-center text-[10px] font-extrabold font-mono leading-none px-0.5 ${
          whiteWinning
            ? bottomWhite
              ? 'bottom-1.5 text-[#1b1a17]'
              : 'top-1.5 text-[#1b1a17]'
            : bottomWhite
            ? 'top-1.5 text-[#e8e6e1]'
            : 'bottom-1.5 text-[#e8e6e1]'
        }`}
      >
        {label}
      </span>
    </div>
  );
};
