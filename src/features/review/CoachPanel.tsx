import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
import React from 'react';
import { ArrowRight, BookmarkCheck, BookmarkPlus, Clock, Lightbulb, Target } from 'lucide-react';
import type { AnalyzedMove, Color, MistakeTag } from '../../types/chess';
import type { OpeningSummary } from './analyzeGame';
import { getClassificationMeta } from '../../engine/moveClassifier';
import { PHASES, TAG_LABEL, TAG_TIP, type GameSummary, turningMove, turningPoint } from './gameStats';
import { practiceFor, type PracticeLink } from './nextPractice';
import { clockSummary, type TimeControl } from './thinkTime';

interface Props {
  moves: AnalyzedMove[];
  userColor: Color;
  summary: GameSummary;
  opening: OpeningSummary | null;
  puzzleCount: number;
  /** Mistakes saved for practice when this review finished. */
  savedCount: number;
  timeControl: TimeControl | null;
  notice: string;
  onJump: (ply: number) => void;
  onMakePuzzles?: () => void;
  onPractice: () => void;
  onOpenPractice: (link: PracticeLink) => void;
  onPractiseOpening: (ucis: string[]) => void;
}

export const CoachPanel: React.FC<Props> = ({
  moves,
  userColor,
  summary,
  opening,
  puzzleCount,
  savedCount,
  timeControl,
  notice,
  onJump,
  onMakePuzzles,
  onPractice,
  onOpenPractice,
  onPractiseOpening,
}) => {
  const turning = turningPoint(moves, userColor);
  const turningReason = turningMove(moves, userColor)?.reason;
  const links = practiceFor(moves, userColor);
  const clock = clockSummary(moves, userColor, timeControl);
  const topTags = (Object.entries(summary.tags) as [MistakeTag, number][])
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const exit = opening?.exit ?? null;
  const leftBook = exit ? moves[exit.ply - 1] : null;

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#1c1b18]">
      {turning && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-2.5 text-xs text-rose-100 leading-snug">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-rose-300 mb-1">
            <Target className="w-3.5 h-3.5" /> Turning point
          </div>
          {turning}
          {turningReason && ` ${turningReason}`}
        </div>
      )}

      {clock && (
        <p className="text-xs text-zinc-300 leading-snug flex gap-1.5">
          <Clock className="w-3.5 h-3.5 text-zinc-400 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{clock}</span>
        </p>
      )}

      {opening && (opening.name || leftBook) && (
        <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5 text-xs text-zinc-300 leading-snug">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1">Opening</div>
          {opening.name && <div className="text-zinc-100 font-semibold">{opening.name}</div>}
          {exit && leftBook && exit.bookSans.length === 0 ? (
            <div>
              You both followed the book until it ended at move {reviewMoveNumber(leftBook)}.
            </div>
          ) : exit && leftBook ? (
            <div>
              {leftBook.color === userColor ? 'You' : 'Your opponent'} left known theory at move{' '}
              {reviewMoveNumber(leftBook)} with <strong className="text-white">{leftBook.san}</strong>. The book plays {exit.bookSans.join(' or ')}.
              {exit.practiseUcis && (
                <button
                  onClick={() => onPractiseOpening(exit.practiseUcis!)}
                  className="mt-2 w-full py-2 rounded-lg bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Target className="w-3.5 h-3.5" /> Practise from this position
                </button>
              )}
            </div>
          ) : (
            <div>The whole game stayed inside book moves.</div>
          )}
        </div>
      )}

      <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5 space-y-1.5">
        <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">By phase (your moves)</div>
        {PHASES.map((p) => {
          const s = summary.phases[p];
          if (s.moves === 0) return null;
          return (
            <div key={p} className="flex items-center justify-between text-xs">
              <span className="capitalize text-zinc-300">
                {p}
                {summary.weakestPhase === p && s.errors > 0 && (
                  <span className="ml-1.5 px-1 rounded bg-amber-500/20 text-amber-300 text-[11px] font-bold">
                    WORK ON
                  </span>
                )}
              </span>
              <span className="font-mono text-zinc-400">
                {s.accuracy !== null ? `${s.accuracy}%` : '—'} • {s.errors} error{s.errors === 1 ? '' : 's'}
              </span>
            </div>
          );
        })}
      </div>

      {topTags.length > 0 && (
        <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5 space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> What to work on
          </div>
          {topTags.map(([t, n]) => (
            <div key={t} className="text-xs leading-snug">
              <span className="text-zinc-100 font-semibold">
                {TAG_LABEL[t]} ×{n}
              </span>
              <span className="text-zinc-400"> — {TAG_TIP[t]}</span>
            </div>
          ))}
        </div>
      )}

      {links.length > 0 && (
        <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1">Practise what went wrong</h3>
          {links.map((l) => (
            <button
              key={l.label}
              onClick={() => onOpenPractice(l)}
              className="w-full text-left py-1.5 flex items-center gap-3 cursor-pointer group"
            >
              <span className="flex-1 min-w-0">
                <span className="block text-xs font-bold text-white group-hover:text-[#9ad163]">{l.label}</span>
                <span className="block text-xs text-zinc-400">{l.why}</span>
              </span>
              <ArrowRight className="w-4 h-4 text-[#81b64c] shrink-0" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {summary.keyMoments.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Key moments (click to view)
          </div>
          {summary.keyMoments.map((m) => {
            const meta = getClassificationMeta(m.classification);
            return (
              <button
                key={m.ply}
                onClick={() => onJump(m.ply)}
                className="w-full text-left p-2 rounded-lg bg-[#21201d] hover:bg-[#2a2925] border border-white/[0.05] cursor-pointer"
              >
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-white">
                    {reviewMoveNumber(m)}
                    {m.color === 'w' ? '.' : '...'} {m.san}
                  </span>
                  <span className="text-[11px] font-bold px-1 rounded" style={{ color: meta.color, backgroundColor: meta.bg }}>
                    {meta.label}
                  </span>
                  <span className="ml-auto text-[11px] text-zinc-500 font-mono">
                    -{Math.round(m.winProbDrop ?? 0)}%
                  </span>
                </div>
                {m.reason && <p className="mt-1 text-xs text-zinc-400 leading-snug">{m.reason}</p>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-2.5 text-xs text-emerald-200">
          No significant mistakes on your side. Very clean game.
        </div>
      )}

      {onMakePuzzles && <div className="space-y-2 pt-1">
        {savedCount > 0 && (
          <p className="text-xs text-zinc-300 flex items-center gap-1.5">
            <BookmarkCheck className="w-4 h-4 text-[#9ad163] shrink-0" aria-hidden="true" />
            {savedCount === 1 ? '1 position was' : `${savedCount} positions were`} added to My Mistakes for later.
          </p>
        )}
        <button
          onClick={onMakePuzzles}
          disabled={puzzleCount === 0}
          className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <BookmarkPlus className="w-4 h-4 text-[#81b64c]" />
          {puzzleCount > 0
            ? `Save ${puzzleCount} mistake${puzzleCount === 1 ? '' : 's'} to My Mistakes`
            : 'No mistakes to practise'}
        </button>
        {notice && (
          <div className="text-xs text-emerald-300 leading-snug">
            {notice}{' '}
            <button onClick={onPractice} className="underline text-sky-300 cursor-pointer">
              Practise now
            </button>
          </div>
        )}
      </div>}
    </div>
  );
};
