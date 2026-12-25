import React, { useEffect, useState } from 'react';
import { saveVerdict, type GameId, type Verdict } from './arcadeStore';
import { Chess, type Square } from 'chess.js';
import { getClassificationMeta } from '../../engine/moveClassifier';
import type { Color } from '../../types/chess';
import { formatClock } from '../../utils/chessHelpers';
import type { FlipState } from './ladder';
import type { Note } from './match';
import type { Badge } from './momentRun';

export const btn =
  'px-3 py-2 rounded-lg bg-[#2a2925] hover:bg-[#35332e] border border-white/[0.08] text-zinc-100 text-xs font-bold cursor-pointer transition disabled:opacity-40 disabled:cursor-default flex items-center justify-center gap-1.5';
export const primary =
  'px-3 py-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer transition disabled:opacity-40 disabled:cursor-default flex items-center justify-center gap-1.5';

/** Board on the left (top on a phone), everything else beside it. */
/** `fit` shrinks the board on short phones so the buttons under it stay above the bottom bar. */
export const GameLayout: React.FC<{ board: React.ReactNode; children: React.ReactNode; fit?: boolean }> = ({ board, children, fit }) => (
  <div className="h-full overflow-y-auto bg-[#161512] p-3 sm:p-4 lg:p-8">
    <div className="max-w-5xl mx-auto flex flex-col lg:flex-row gap-4 lg:gap-6">
      <div
        className={`w-full ${fit ? 'max-w-[min(56dvh,560px,max(15rem,calc(100dvh_-_21rem)))]' : 'max-w-[min(56dvh,560px)]'} lg:max-w-[min(76dvh,620px)] mx-auto lg:mx-0`}
      >
        {board}
      </div>
      <div className="w-full lg:flex-1 min-w-0 max-w-[560px] mx-auto space-y-3">{children}</div>
    </div>
  </div>
);

const TONE = {
  info: 'bg-[#21201d] border-white/[0.08] text-zinc-200',
  good: 'bg-[#81b64c]/15 border-[#81b64c]/40 text-[#c4e6a0]',
  bad: 'bg-rose-500/10 border-rose-500/30 text-rose-200',
} as const;

/** Keeps its height, so the buttons below never jump. */
export const NoteBox: React.FC<{ note: Note }> = ({ note }) => (
  <p aria-live="polite" className={`rounded-xl border px-3.5 py-3 text-sm min-h-[4.25rem] flex items-center ${TONE[note.tone]}`}>
    {note.text}
  </p>
);

export const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
  <div className="flex-1 rounded-lg bg-[#21201d] border border-white/[0.06] px-3 py-2">
    <div className="text-lg font-extrabold text-white tabular-nums">{value}</div>
    <div className="text-[11px] text-zinc-400 leading-tight">{label}</div>
  </div>
);

const OPTIONS: [Verdict, string][] = [
  ['no', 'Not for me'],
  ['maybe', 'Maybe'],
  ['yes', 'Want more'],
];

export const VerdictPicker: React.FC<{ id: GameId }> = ({ id }) => {
  const [value, setValue] = useState<Verdict | null>(null);
  return (
    <div role="group" aria-label="Would you play this again?" className="rounded-xl bg-[#21201d] border border-white/[0.07] p-3 space-y-2">
      <div className="text-xs font-bold text-zinc-300">Would you play this again?</div>
      <div className="flex gap-1.5">
        {OPTIONS.map(([v, label]) => (
          <button
            key={v}
            aria-pressed={value === v}
            onClick={() => {
              setValue(v);
              saveVerdict(id, v);
            }}
            className={`${value === v ? primary : btn} flex-1`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};

export const FlipCover: React.FC = () => (
  // A cover turns instead of the board: the board measures itself, and edge-on it would have no width.
  <div
    aria-hidden="true"
    className="kf-flip-cover pointer-events-none absolute inset-0 z-30 rounded-md bg-[#81b64c] text-[#161512] flex items-center justify-center text-4xl font-black"
  >
    Flip!
  </div>
);

const RED = '#ef4444';
const GREEN = '#81b64c';

export const squares = (danger: string[], help: string[]) => [
  ...danger.map((square) => ({ square, color: RED })),
  ...help.map((square) => ({ square, color: GREEN })),
];

/** The medal on the moved piece. Gone once that piece is. */
export function boardBadge(badge: Badge | null, fen: string, player: Color) {
  if (!badge || new Chess(fen).get(badge.square as Square)?.color !== player) return null;
  const { symbol, color } = getClassificationMeta(badge.classification);
  return { square: badge.square, symbol, color };
}

/** Says how good the last move was. Keeps its place while there is nothing to say. */
export const MoveBadge: React.FC<{ badge: Badge | null }> = ({ badge }) => {
  const meta = getClassificationMeta(badge?.classification);
  return (
    <p aria-live="polite" className="min-h-9 px-3 py-2 rounded-lg text-xs font-bold" style={{ background: badge ? meta.bg : 'transparent' }}>
      {badge ? (
        <>
          <span className="text-zinc-200">Your move {badge.san}: </span>
          <span style={{ color: meta.color }}>
            {meta.label} {meta.symbol}
          </span>
        </>
      ) : null}
    </p>
  );
};

/** What just happened, for a player looking at the board from the other side. */
export const FlipHelp: React.FC<{ flip: FlipState }> = ({ flip }) => (
  <div className="rounded-lg bg-[#21201d] border border-white/[0.07] px-3 py-2 text-xs text-zinc-300">
    <span className="font-bold text-zinc-100">What just happened: </span>
    {flip.before ? `your opponent played ${flip.before}, then ` : ''}you played {flip.san}. You are looking at it from your opponent’s side.
  </div>
);

/** Counts down by itself while `since` is set. */
export const Clock: React.FC<{ left: number; since: number | null }> = ({ left, since }) => {
  const [, tick] = useState(0);
  useEffect(() => {
    if (since === null) return;
    const t = window.setInterval(() => tick((n) => n + 1), 100);
    return () => window.clearInterval(t);
  }, [since]);
  const now = since === null ? left : Math.max(0, left - (Date.now() - since) / 1000);
  return (
    <span
      role="timer"
      className={`px-2 py-0.5 rounded-md text-base font-black tabular-nums ${
        now <= 10 ? 'bg-rose-500 text-white' : since === null ? 'bg-[#2a2925] text-zinc-400' : 'bg-zinc-100 text-[#161512]'
      }`}
    >
      {now < 10 ? now.toFixed(1) : formatClock(now)}
    </span>
  );
};
