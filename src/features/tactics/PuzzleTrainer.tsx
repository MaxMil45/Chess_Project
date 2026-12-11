import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Flame, Target, TrendingDown, TrendingUp } from 'lucide-react';
import type { PuzzleAttempt } from '../../types/chess';
import { THEME_INFO, themeLabel, type BankPuzzle, type PuzzleBank } from '../../data/puzzleBank';
import { logDailyActivity } from '../../db/database';
import { PuzzleBoard, type PuzzleResult } from './PuzzleBoard';
import { currentRating, recordPuzzleAttempt, trainCount } from './puzzleStats';

interface Props {
  bank: PuzzleBank;
  attempts: PuzzleAttempt[];
  onAttempt: (row: PuzzleAttempt) => void;
  /** Restrict puzzles to one theme (set from the Theme Radar). */
  focusTheme: string | null;
  onFocusTheme: (theme: string | null) => void;
}

/** Rated puzzle training: puzzles near your rating, rating moves after every puzzle. */
export const PuzzleTrainer: React.FC<Props> = ({ bank, attempts, onAttempt, focusTheme, onFocusTheme }) => {
  const attemptsRef = useRef(attempts);
  attemptsRef.current = attempts;
  const seen = useRef(new Set<string>());

  const [puzzle, setPuzzle] = useState<BankPuzzle | null>(null);
  const [complete, setComplete] = useState<{ solved: boolean } | null>(null);
  const [delta, setDelta] = useState<number | null>(null);
  const [session, setSession] = useState({ solved: 0, total: 0, streak: 0, best: 0 });

  const rating = currentRating(attempts);
  const games = trainCount(attempts);

  const pickNext = useCallback(() => {
    const themes = focusTheme ? [focusTheme] : undefined;
    // A little variety around your rating keeps puzzles from feeling samey.
    const jitter = Math.round((Math.random() - 0.4) * 120);
    const target = currentRating(attemptsRef.current) + jitter;
    const next = bank.pick({ target, spread: 110, themes, exclude: seen.current });
    if (next) seen.current.add(next.id);
    setPuzzle(next);
    setComplete(null);
    setDelta(null);
  }, [bank, focusTheme]);

  useEffect(() => {
    pickNext();
  }, [pickNext]);

  const handleResult = async (r: PuzzleResult) => {
    if (!puzzle) return;
    const before = currentRating(attemptsRef.current);
    const row = await recordPuzzleAttempt(puzzle, r.solved, r.ms, 'train', attemptsRef.current);
    setDelta(row.ratingAfter - before);
    onAttempt(row);
    setSession((s) => {
      const streak = r.solved ? s.streak + 1 : 0;
      return { solved: s.solved + (r.solved ? 1 : 0), total: s.total + 1, streak, best: Math.max(s.best, streak) };
    });
    if (r.solved) void logDailyActivity(1);
  };

  const themeIds = useMemo(
    () => [...bank.countByTheme.keys()].sort((a, b) => themeLabel(a).localeCompare(themeLabel(b))),
    [bank]
  );

  return (
    <div className="h-full flex overflow-hidden">
      <div className="flex-1 flex items-center justify-center p-4 bg-[#161512] min-w-0">
        {puzzle ? (
          <PuzzleBoard
            key={puzzle.id}
            puzzle={puzzle}
            onResult={(r) => void handleResult(r)}
            onComplete={setComplete}
          />
        ) : (
          <div className="text-sm text-zinc-400">No puzzles available for that filter.</div>
        )}
      </div>

      <div className="w-[330px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col p-4 gap-3.5 overflow-y-auto">
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5">
          <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Your puzzle rating</div>
          <div className="flex items-end gap-2 mt-0.5">
            <span className="text-4xl font-black font-mono text-white">{rating}</span>
            {delta !== null && delta !== 0 && (
              <span
                className={`mb-1 text-sm font-bold font-mono flex items-center gap-0.5 ${
                  delta > 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {delta > 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                {delta > 0 ? `+${delta}` : delta}
              </span>
            )}
          </div>
          <div className="text-[11px] text-zinc-500 mt-1">
            {games < 25
              ? `Still calibrating (${games}/25 puzzles) — it moves fast at first.`
              : `${games.toLocaleString()} rated puzzles solved or missed.`}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { label: 'Solved', value: `${session.solved}/${session.total}` },
            { label: 'Streak', value: session.streak },
            { label: 'Best streak', value: session.best },
          ].map((s) => (
            <div key={s.label} className="rounded-xl bg-[#24231f] border border-white/[0.05] py-2">
              <div className="text-base font-black font-mono text-white">{s.value}</div>
              <div className="text-[9px] uppercase font-bold tracking-wider text-zinc-500">{s.label}</div>
            </div>
          ))}
        </div>

        {puzzle && (
          <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5" /> Puzzle rated {puzzle.rating}
              </span>
              {complete === null && <span className="text-[10px] text-zinc-500">Theme hidden until solved</span>}
            </div>
            {complete === null ? (
              <p className="text-xs text-zinc-400 leading-relaxed">
                Find the best move. Wrong moves cost rating; hints are free but the solution counts as a miss.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {puzzle.themes
                    .filter((t) => t !== 'endgame' || puzzle.themes.length === 1)
                    .map((t) => (
                      <span key={t} className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[10px] font-bold">
                        {themeLabel(t)}
                      </span>
                    ))}
                </div>
                <p className="text-xs text-zinc-300 leading-relaxed">{THEME_INFO[puzzle.primary]?.tip}</p>
              </div>
            )}
          </div>
        )}

        {complete && (
          <button
            onClick={pickNext}
            autoFocus
            className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            Next puzzle <ArrowRight className="w-4 h-4" />
          </button>
        )}

        <div className="mt-auto space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-rose-400" /> Train a theme
            </span>
            {focusTheme && (
              <button onClick={() => onFocusTheme(null)} className="text-[10px] text-[#9ad163] hover:underline cursor-pointer">
                Any theme
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1 max-h-[148px] overflow-y-auto pr-0.5">
            {themeIds.map((t) => (
              <button
                key={t}
                onClick={() => onFocusTheme(focusTheme === t ? null : t)}
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold cursor-pointer ${
                  focusTheme === t
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                    : 'bg-[#262522] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {themeLabel(t)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
