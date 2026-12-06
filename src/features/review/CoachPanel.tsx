import React from 'react';
import { Flame, Lightbulb, Target } from 'lucide-react';
import type { AnalyzedMove, Color, MistakeTag } from '../../types/chess';
import { getClassificationMeta } from '../../engine/moveClassifier';
import { PHASES, TAG_LABEL, TAG_TIP, type GameSummary, turningPoint } from './gameStats';

interface Props {
  moves: AnalyzedMove[];
  userColor: Color;
  summary: GameSummary;
  opening: { name: string | null; leftBookPly: number | null } | null;
  puzzleCount: number;
  notice: string;
  onJump: (ply: number) => void;
  onMakePuzzles: () => void;
  onPractice: () => void;
}

export const CoachPanel: React.FC<Props> = ({
  moves,
  userColor,
  summary,
  opening,
  puzzleCount,
  notice,
  onJump,
  onMakePuzzles,
  onPractice,
}) => {
  const turning = turningPoint(moves, userColor);
  const topTags = (Object.entries(summary.tags) as [MistakeTag, number][])
    .filter(([t]) => t !== 'positional')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);
  const leftBook = opening?.leftBookPly ? moves[opening.leftBookPly - 1] : null;

  return (
    <div className="flex-1 overflow-y-auto p-3 space-y-3 bg-[#1c1b18]">
      {turning && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-2.5 text-[11px] text-rose-100 leading-snug">
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-rose-300 mb-1">
            <Target className="w-3.5 h-3.5" /> Turning point
          </div>
          {turning}
        </div>
      )}

      {opening && (opening.name || leftBook) && (
        <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5 text-[11px] text-zinc-300 leading-snug">
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1">Opening</div>
          {opening.name && <div className="text-zinc-100 font-semibold">{opening.name}</div>}
          {leftBook ? (
            <div>
              {leftBook.color === userColor ? 'You' : 'Your opponent'} left known theory at move{' '}
              {Math.ceil(leftBook.ply / 2)} with <strong className="text-white">{leftBook.san}</strong>.
            </div>
          ) : (
            <div>The whole game stayed inside book moves.</div>
          )}
        </div>
      )}

      <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5 space-y-1.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">By phase (your moves)</div>
        {PHASES.map((p) => {
          const s = summary.phases[p];
          if (s.moves === 0) return null;
          return (
            <div key={p} className="flex items-center justify-between text-[11px]">
              <span className="capitalize text-zinc-300">
                {p}
                {summary.weakestPhase === p && s.errors > 0 && (
                  <span className="ml-1.5 px-1 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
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
          <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-zinc-400">
            <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> What to work on
          </div>
          {topTags.map(([t, n]) => (
            <div key={t} className="text-[11px] leading-snug">
              <span className="text-zinc-100 font-semibold">
                {TAG_LABEL[t]} ×{n}
              </span>
              <span className="text-zinc-400"> — {TAG_TIP[t]}</span>
            </div>
          ))}
        </div>
      )}

      {summary.keyMoments.length > 0 ? (
        <div className="space-y-1.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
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
                    {Math.ceil(m.ply / 2)}
                    {m.color === 'w' ? '.' : '...'} {m.san}
                  </span>
                  <span className="text-[10px] font-bold px-1 rounded" style={{ color: meta.color, backgroundColor: meta.bg }}>
                    {meta.label}
                  </span>
                  <span className="ml-auto text-[10px] text-zinc-500 font-mono">
                    -{Math.round(m.winProbDrop ?? 0)}%
                  </span>
                </div>
                {m.reason && <p className="mt-1 text-[11px] text-zinc-400 leading-snug">{m.reason}</p>}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-2.5 text-[11px] text-emerald-200">
          No significant mistakes on your side. Very clean game.
        </div>
      )}

      <div className="space-y-2 pt-1">
        <button
          onClick={onMakePuzzles}
          disabled={puzzleCount === 0}
          className="w-full py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 disabled:opacity-40 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Flame className="w-4 h-4 text-rose-400" />
          {puzzleCount > 0
            ? `Turn ${puzzleCount} mistake${puzzleCount === 1 ? '' : 's'} into puzzles`
            : 'No mistakes to practise'}
        </button>
        {notice && (
          <div className="text-[11px] text-emerald-300 leading-snug">
            {notice}{' '}
            <button onClick={onPractice} className="underline text-sky-300 cursor-pointer">
              Practise now
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
