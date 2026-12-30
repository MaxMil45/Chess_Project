import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Flame, Target, TrendingDown, TrendingUp } from 'lucide-react';
import type { PuzzleAttempt } from '../../types/chess';
import { THEME_INFO, themeLabel, type BankPuzzle, type PuzzleBank } from '../../data/puzzleBank';
import { logDailyActivity } from '../../db/database';
import type { WrongMoveReport } from '../../analysis/engineCoach';
import { lineToSan } from '../../analysis/mistakeCoach';
import { MistakeNote } from '../../components/training/MistakeNote';
import { uciToSan } from '../../utils/chessHelpers';
import { PuzzleBoard, type PuzzleMiss, type PuzzleResult } from './PuzzleBoard';
import { explainPuzzleMiss, savePuzzleMiss } from './savePuzzleMiss';
import { freshPuzzle, freshScore } from './freshPuzzle';
import { currentRating, lastSeenAt, recordPuzzleAttempt, trainCount } from './puzzleStats';

type DifficultyOffset = -250 | 0 | 200;

interface Props {
  bank: PuzzleBank;
  reviewPuzzle?: BankPuzzle;
  attempts: PuzzleAttempt[];
  onAttempt: (row: PuzzleAttempt) => void;
  /** Restrict puzzles to one theme (set from the Theme Radar). */
  focusTheme: string | null;
  onFocusTheme: (theme: string | null) => void;
  onNemesisUpdated?: () => void;
}

/** Rated puzzle training: puzzles near your rating, rating moves after every puzzle. */
export const PuzzleTrainer: React.FC<Props> = ({
  bank,
  reviewPuzzle,
  attempts,
  onAttempt,
  focusTheme,
  onFocusTheme,
  onNemesisUpdated,
}) => {
  const attemptsRef = useRef(attempts);
  attemptsRef.current = attempts;
  const seen = useRef(new Set<string>());

  const [puzzle, setPuzzle] = useState<BankPuzzle | null>(null);
  const [complete, setComplete] = useState<{ solved: boolean } | null>(null);
  const [delta, setDelta] = useState<number | null>(null);
  const [difficultyOffset, setDifficultyOffset] = useState<DifficultyOffset>(0);
  const [saved, setSaved] = useState(false);
  const [note, setNote] = useState<{ miss: PuzzleMiss; report: WrongMoveReport | null; loading: boolean } | null>(null);
  const noteToken = useRef(0);
  const lastReport = useRef<Promise<WrongMoveReport | null> | null>(null);
  const [session, setSession] = useState({ solved: 0, total: 0, streak: 0, best: 0 });

  const currentId = useRef<string | null>(null);
  currentId.current = puzzle?.id ?? null;

  const rating = currentRating(attempts);
  const games = trainCount(attempts);

  const [isFollowUp, setIsFollowUp] = useState(false);
  const fresh = useMemo(() => freshScore(bank, attempts), [bank, attempts]);
  const followUp = useMemo(() => {
    if (!complete || !puzzle) return undefined;
    return freshPuzzle(bank, puzzle, new Set([...seen.current, ...attempts.map(a => a.puzzleId)]));
  }, [bank, puzzle, complete, attempts]);

  const showPuzzle = useCallback((next: BankPuzzle | null, follow = false) => {
    setIsFollowUp(follow);
    if (next) seen.current.add(next.id);
    setPuzzle(next);
    setComplete(null);
    setDelta(null);
    setSaved(false);
    setNote(null);
    noteToken.current += 1;
  }, []);

  const pickNext = useCallback(() => {
    const themes = focusTheme ? [focusTheme] : undefined;
    // A little variety around your rating keeps puzzles from feeling samey.
    const jitter = Math.round((Math.random() - 0.4) * 120);
    const target = Math.max(500, currentRating(attemptsRef.current) + difficultyOffset + jitter);
    const next = bank.pick({
      target,
      spread: 110,
      themes,
      exclude: seen.current,
      lastSeen: lastSeenAt(attemptsRef.current),
    });
    showPuzzle(next);
  }, [bank, focusTheme, difficultyOffset, showPuzzle]);

  useEffect(() => {
    pickNext();
  }, [pickNext]);

  useEffect(() => {
    if (reviewPuzzle) showPuzzle(reviewPuzzle, true);
  }, [reviewPuzzle, showPuzzle]);

  const handleResult = async (r: PuzzleResult) => {
    if (!puzzle) return;
    // The wrong move and its result arrive together; let the explanation start first.
    await Promise.resolve();
    const before = currentRating(attemptsRef.current);
    const row = await recordPuzzleAttempt(puzzle, r.solved, r.ms, 'train', attemptsRef.current,
      isFollowUp ? r.solved && !r.hinted : undefined);
    setDelta(row.ratingAfter - before);
    onAttempt(row);
    setSession((s) => {
      const streak = r.solved ? s.streak + 1 : 0;
      return { solved: s.solved + (r.solved ? 1 : 0), total: s.total + 1, streak, best: Math.max(s.best, streak) };
    });
    if (r.solved) {
      void logDailyActivity(1);
      return;
    }
    const miss = r.miss;
    if (!miss) return;
    if (!miss.playedUci) {
      noteToken.current += 1;
      setNote({ miss, report: null, loading: false });
    }
    try {
      const report = miss.playedUci ? await lastReport.current : null;
      await savePuzzleMiss(puzzle, miss, report);
      if (currentId.current === puzzle.id) setSaved(true);
      onNemesisUpdated?.();
    } catch (err) {
      console.error('Could not save the missed puzzle:', err);
    }
  };

  /** Explains each wrong try. The first miss is also saved, so the puzzle comes back later. */
  const handleWrong = (miss: PuzzleMiss) => {
    if (!puzzle) return;
    const token = ++noteToken.current;
    setNote({ miss, report: null, loading: true });
    const pending = explainPuzzleMiss(miss);
    lastReport.current = pending;
    void pending.then((report) => {
      if (token === noteToken.current) setNote({ miss, report, loading: false });
    });
  };

  const themeIds = useMemo(
    () => [...bank.countByTheme.keys()].sort((a, b) => themeLabel(a).localeCompare(themeLabel(b))),
    [bank]
  );

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
      {/* Compact mobile rating & streak bar */}
      <div className="lg:hidden shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-[#1e1d1a] border-b border-white/[0.07]">
        <div className="flex items-center gap-3 text-xs">
          <div className="flex items-baseline gap-1">
            <span className="text-[11px] uppercase font-bold text-zinc-400">Rating</span>
            <span className="font-mono font-black text-base text-white">{rating}</span>
            {delta !== null && delta !== 0 && (
              <span className={`font-mono font-bold text-xs ${delta > 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {delta > 0 ? `+${delta}` : delta}
              </span>
            )}
          </div>
          <span className="text-zinc-500">·</span>
          <span className="text-xs text-zinc-300 font-mono">
            {session.solved}/{session.total}
          </span>
          <span className="text-xs text-amber-300 font-mono font-bold">
            🔥 {session.streak}
          </span>
        </div>
        {complete && (
          <button
            onClick={pickNext}
            className="px-3 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-xs flex items-center gap-1 cursor-pointer shrink-0"
          >
            Next <ArrowRight className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      <div className="shrink-0 lg:flex-1 flex items-center justify-center p-2.5 sm:p-4 bg-[#161512] min-w-0">
        {puzzle ? (
          <PuzzleBoard
            key={puzzle.id}
            puzzle={puzzle}
            onResult={(r) => void handleResult(r)}
            onWrong={handleWrong}
            onComplete={setComplete}
          />
        ) : (
          <div className="text-sm text-zinc-400">No puzzles available for that filter.</div>
        )}
      </div>

      <div className="w-full lg:w-[330px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col p-3.5 sm:p-4 gap-3.5 lg:overflow-y-auto">
        {fresh.total > 0 && (
          <details className="text-xs text-zinc-300">
            <summary className="cursor-pointer">
              New positions solved without hints on the first try: {fresh.solved}/{fresh.total}
            </summary>
            <ul className="mt-2 space-y-1">
              {Array.from(fresh.byTheme, ([theme, score]) => (
                <li key={theme} className="flex justify-between">
                  <span>{themeLabel(theme)}</span>
                  <span className="tabular-nums">{score.solved}/{score.total}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {note && (
          <MistakeNote
            title={
              note.miss.playedUci
                ? `${uciToSan(note.miss.fen, note.miss.playedUci)} was not the move`
                : 'The solution'
            }
            why={
              note.loading
                ? 'Working out why…'
                : complete
                ? note.report?.coaching?.why ?? THEME_INFO[puzzle?.primary ?? '']?.tip
                : note.report?.refutation ?? (note.miss.playedUci ? 'There is something stronger here.' : 'Follow the arrow and see how it works.')
            }
            best={complete ? lineToSan(note.miss.fen, note.miss.pv) : undefined}
            nextTime={complete ? THEME_INFO[puzzle?.primary ?? '']?.tip : undefined}
            move={
              note.miss.playedUci && !note.loading
                ? {
                    fen: note.miss.fen,
                    playedUci: note.miss.playedUci,
                    replyPv: note.report?.replyPv,
                    bestUci: complete ? note.miss.bestUci : undefined,
                  }
                : null
            }
            saved={saved}
          />
        )}
        {complete && (
          <div className="space-y-2">
            <button
              onClick={pickNext}
              autoFocus
              className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-sm flex items-center justify-center gap-1.5 cursor-pointer"
            >
              Next puzzle <ArrowRight className="w-4 h-4" />
            </button>
            {followUp && (
              <button className="w-full py-2 rounded-xl bg-zinc-800 text-sm text-white hover:bg-zinc-700"
                onClick={() => showPuzzle(followUp, true)}>
                Try the same idea in a new position
              </button>
            )}
          </div>
        )}
        <div className="hidden lg:block rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Your puzzle rating</div>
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
          <div className="text-xs text-zinc-500 mt-1">
            {games < 25
              ? `Still calibrating (${games}/25 puzzles). It moves fast at first.`
              : `${games.toLocaleString()} rated puzzles solved or missed.`}
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#161512] border border-white/[0.06]">
          {(
            [
              { val: -250 as const, label: 'Easier' },
              { val: 0 as const, label: 'Matched' },
              { val: 200 as const, label: 'Harder' },
            ]
          ).map((opt) => (
            <button
              key={opt.val}
              onClick={() => setDifficultyOffset(opt.val)}
              className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                difficultyOffset === opt.val
                  ? 'bg-[#2c2a26] text-white ring-1 ring-[#81b64c]/50'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { label: 'Solved', value: `${session.solved}/${session.total}` },
            { label: 'Streak', value: session.streak },
            { label: 'Best streak', value: session.best },
          ].map((s) => (
            <div key={s.label} className="rounded-xl bg-[#24231f] border border-white/[0.05] py-2">
              <div className="text-base font-black font-mono text-white">{s.value}</div>
              <div className="text-[11px] uppercase font-bold tracking-wider text-zinc-500">{s.label}</div>
            </div>
          ))}
        </div>

        {puzzle && (
          <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5" /> Puzzle rated {puzzle.rating}
              </span>
              {complete === null && <span className="text-[11px] text-zinc-500">Theme hidden until solved</span>}
            </div>
            {complete === null ? (
              <p className="text-xs text-zinc-400 leading-relaxed">
                Find the best move. The first hint is free. A wrong move, or being shown the move, counts as a miss, and the puzzle comes back later in My Mistakes.
              </p>
            ) : (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {puzzle.themes
                    .filter((t) => t !== 'endgame' || puzzle.themes.length === 1)
                    .map((t) => (
                      <span key={t} className="px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[11px] font-bold">
                        {themeLabel(t)}
                      </span>
                    ))}
                </div>
                {!note && <p className="text-[13px] text-zinc-300 leading-relaxed">{THEME_INFO[puzzle.primary]?.tip}</p>}
              </div>
            )}
          </div>
        )}

        <div className="mt-auto space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Flame className="w-3.5 h-3.5 text-rose-400" /> Train a theme
            </span>
            {focusTheme && (
              <button onClick={() => onFocusTheme(null)} className="text-[11px] text-[#9ad163] hover:underline cursor-pointer">
                Any theme
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1 max-h-[148px] overflow-y-auto pr-0.5">
            {themeIds.map((t) => (
              <button
                key={t}
                onClick={() => onFocusTheme(focusTheme === t ? null : t)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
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
