import React from 'react';
import { ArrowRight, BookmarkCheck, Clock, Eye, RotateCcw } from 'lucide-react';
import type { AnalyzedMove, Color } from '../../types/chess';
import { nextTimeTip } from '../../analysis/mistakeCoach';
import { turningMove, turningPoint } from './gameStats';
import { practiceFor, type PracticeLink } from './nextPractice';
import { clockSummary, type TimeControl } from './thinkTime';
import type { TurnGuessResult } from './turnGuess';

interface Props {
  moves: AnalyzedMove[];
  userColor: Color;
  timeControl: TimeControl | null;
  accuracy: number | null;
  opponentAccuracy: number | null;
  mistakeCount: number;
  savedCount: number;
  turnGuess?: TurnGuessResult | null;
  onRetry: () => void;
  onStepThrough: () => void;
  onPractice: (link: PracticeLink) => void;
}

/** What a finished review tells you first: where the game turned, what to learn, what to do next. */
export const GameRecap: React.FC<Props> = ({
  moves,
  userColor,
  timeControl,
  accuracy,
  opponentAccuracy,
  mistakeCount,
  savedCount,
  turnGuess = null,
  onRetry,
  onStepThrough,
  onPractice,
}) => {
  const turning = turningMove(moves, userColor);
  const links = practiceFor(moves, userColor);
  const clock = clockSummary(moves, userColor, timeControl);

  return (
    <section aria-label="Game recap" className="p-4 bg-[#22211d] border-b border-white/[0.07] space-y-3.5">
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-base font-extrabold text-white">
            {turning ? `The game turned on move ${Math.ceil(turning.ply / 2)}` : 'A clean game'}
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
        {turning && turnGuess && (
          <p
            role="status"
            className={`text-xs font-bold mt-1 ${
              turnGuess.kind === 'exact'
                ? 'text-[#9ad163]'
                : turnGuess.kind === 'close'
                ? 'text-amber-300'
                : 'text-zinc-300'
            }`}
          >
            {turnGuess.text}
          </p>
        )}
        <p className="text-sm text-zinc-200 leading-relaxed mt-1.5">
          {turningPoint(moves, userColor) ??
            (mistakeCount > 0
              ? 'No single move decided it, but a few cost you ground.'
              : 'None of your moves cost much. Step through it to see what worked.')}
          {turning?.reason && ` ${turning.reason}`}
        </p>
      </div>

      {turning && turning.tags?.length !== 0 && (
        <p className="text-sm text-amber-100 leading-relaxed flex gap-2 rounded-xl bg-amber-300/[0.07] border border-amber-300/15 px-3 py-2.5">
          <Eye className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <b>Next time:</b> {nextTimeTip(turning.tags, turning.phase)}
          </span>
        </p>
      )}

      {clock && (
        <p className="text-sm text-zinc-300 leading-relaxed flex gap-2">
          <Clock className="w-4 h-4 text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{clock}</span>
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {mistakeCount > 0 && (
          <button
            onClick={onRetry}
            className="flex-1 min-w-[10rem] py-2.5 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" /> Fix {mistakeCount === 1 ? 'your mistake' : `your ${mistakeCount} mistakes`}
          </button>
        )}
        <button
          onClick={onStepThrough}
          className="flex-1 min-w-[10rem] py-2.5 px-3 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-sm font-bold cursor-pointer"
        >
          Step through the game
        </button>
      </div>
      {savedCount > 0 && (
        <p className="text-xs text-zinc-300 flex items-center gap-1.5">
          <BookmarkCheck className="w-4 h-4 text-[#9ad163] shrink-0" aria-hidden="true" />
          {savedCount === 1 ? '1 position was' : `${savedCount} positions were`} added to My Mistakes for later.
        </p>
      )}

      {links.length > 0 && (
        <div>
          <h3 className="text-xs font-bold text-zinc-300 mb-1">Practise what went wrong</h3>
          {links.map((l) => (
            <button
              key={l.label}
              onClick={() => onPractice(l)}
              className="w-full text-left py-2 flex items-center gap-3 border-t border-white/[0.06] first-of-type:border-t-0 cursor-pointer group"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold text-white group-hover:text-[#9ad163]">{l.label}</span>
                <span className="block text-xs text-zinc-400">{l.why}</span>
              </span>
              <ArrowRight className="w-4 h-4 text-[#81b64c] shrink-0" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
    </section>
  );
};
