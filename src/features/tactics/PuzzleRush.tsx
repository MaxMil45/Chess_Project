import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Flame, Heart, Play, RotateCcw, Trophy } from 'lucide-react';
import type { PuzzleAttempt } from '../../types/chess';
import { themeLabel, type BankPuzzle, type PuzzleBank } from '../../data/puzzleBank';
import { logDailyActivity } from '../../db/database';
import { PuzzleBoard, type PuzzleResult } from './PuzzleBoard';
import { explainPuzzleMiss, savePuzzleMiss } from './savePuzzleMiss';
import { bestRush, currentRating, lastSeenAt, recordPuzzleAttempt, saveRushRun, type RushMode } from './puzzleStats';

interface Props {
  bank: PuzzleBank;
  attempts: PuzzleAttempt[];
  onAttempt: (row: PuzzleAttempt) => void;
  onDrillTheme: (theme: string) => void;
  onNemesisUpdated?: () => void;
}

const MODES: { id: RushMode; label: string; blurb: string; seconds: number | null }[] = [
  { id: '3min', label: 'Rush 3', blurb: '3 minutes, 3 strikes', seconds: 180 },
  { id: '5min', label: 'Rush 5', blurb: '5 minutes, 3 strikes', seconds: 300 },
  { id: 'survival', label: 'Survival', blurb: 'No clock, 3 strikes', seconds: null },
];

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`;

/** Puzzle Rush: solve as many as you can; they get harder as you go. Three wrong moves end the run. */
export const PuzzleRush: React.FC<Props> = ({ bank, attempts, onAttempt, onDrillTheme, onNemesisUpdated }) => {
  const attemptsRef = useRef(attempts);
  attemptsRef.current = attempts;

  const [phase, setPhase] = useState<'setup' | 'running' | 'over'>('setup');
  const [mode, setMode] = useState<RushMode>('3min');
  const [puzzle, setPuzzle] = useState<BankPuzzle | null>(null);
  const [score, setScore] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [summary, setSummary] = useState<{ best: number; isBest: boolean } | null>(null);
  const [missed, setMissed] = useState<Record<string, number>>({});
  const [bests, setBests] = useState(() => ({
    '3min': bestRush('3min'),
    '5min': bestRush('5min'),
    survival: bestRush('survival'),
  }));

  const scoreRef = useRef(0);
  const strikesRef = useRef(0);
  const startRating = useRef(1000);
  const seen = useRef(new Set<string>());
  const deadline = useRef<number | null>(null);
  const timers = useRef<number[]>([]);
  const overRef = useRef(true);
  /** The run in progress, identified by its start time. */
  const runRef = useRef<{ mode: RushMode; at: number } | null>(null);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

  // Leaving mid-run (another tab, or closing the page) still counts what was solved.
  useEffect(() => {
    const keep = () => {
      if (!overRef.current && runRef.current && scoreRef.current > 0) saveRushRun({ ...runRef.current, score: scoreRef.current });
    };
    window.addEventListener('pagehide', keep);
    return () => {
      window.removeEventListener('pagehide', keep);
      keep();
      overRef.current = true;
    };
  }, []);

  const pickNext = useCallback(() => {
    // Climb gently from a bit below your rating: +55 per solved puzzle.
    const target = Math.min(2600, startRating.current + 55 * scoreRef.current);
    const next = bank.pick({ target, spread: 90, exclude: seen.current, lastSeen: lastSeenAt(attemptsRef.current) });
    if (next) seen.current.add(next.id);
    setPuzzle(next);
  }, [bank]);

  const endRun = useCallback(() => {
    if (overRef.current || !runRef.current) return;
    overRef.current = true;
    clearTimers();
    const res = saveRushRun({ ...runRef.current, score: scoreRef.current });
    setSummary(res);
    setBests((b) => ({ ...b, [mode]: res.best }));
    setPhase('over');
  }, [mode]);

  const start = (m: RushMode) => {
    clearTimers();
    overRef.current = false;
    runRef.current = { mode: m, at: Date.now() };
    scoreRef.current = 0;
    strikesRef.current = 0;
    seen.current = new Set();
    startRating.current = Math.max(500, currentRating(attemptsRef.current) - 350);
    const secs = MODES.find((x) => x.id === m)?.seconds ?? null;
    deadline.current = secs ? Date.now() + secs * 1000 : null;
    setMode(m);
    setScore(0);
    setStrikes(0);
    setMissed({});
    setSummary(null);
    setTimeLeft(secs ?? 0);
    setPhase('running');
    pickNext();
  };

  // Clock
  useEffect(() => {
    if (phase !== 'running' || deadline.current === null) return;
    const id = window.setInterval(() => {
      const left = Math.max(0, (deadline.current! - Date.now()) / 1000);
      setTimeLeft(left);
      if (left <= 0) endRun();
    }, 200);
    return () => window.clearInterval(id);
  }, [phase, endRun]);

  const handleResult = async (r: PuzzleResult) => {
    if (!puzzle || overRef.current) return;
    // Update score/strikes synchronously before awaiting IndexedDB so rapid advances/timeouts never lose a solve.
    if (r.solved) {
      scoreRef.current += 1;
      setScore(scoreRef.current);
      void logDailyActivity(1);
    } else {
      strikesRef.current += 1;
      setStrikes(strikesRef.current);
      setMissed((m) => ({ ...m, [puzzle.primary]: (m[puzzle.primary] ?? 0) + 1 }));
    }
    const { miss } = r;
    if (miss) {
      void explainPuzzleMiss(miss)
        .then((report) => savePuzzleMiss(puzzle, miss, report))
        .then(() => onNemesisUpdated?.())
        .catch((err) => console.error('Could not save the missed puzzle:', err));
    }
    const row = await recordPuzzleAttempt(puzzle, r.solved, r.ms, 'rush', attemptsRef.current);
    onAttempt(row);
  };

  const handleComplete = (r: { solved: boolean }) => {
    if (overRef.current) return;
    const delay = r.solved ? 220 : 1300;
    timers.current.push(
      window.setTimeout(() => {
        if (overRef.current) return;
        if (strikesRef.current >= 3) endRun();
        else pickNext();
      }, delay)
    );
  };

  const frozen = phase !== 'running' || (deadline.current !== null && timeLeft <= 0);

  if (phase === 'setup') {
    return (
      <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-10">
        <div className="max-w-2xl mx-auto space-y-5">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <Flame className="w-5 h-5 text-rose-400" /> Puzzle Rush
            </h2>
            <p className="text-sm text-zinc-400 mt-1">
              Solve as many puzzles as you can. They start easier than your rating and get harder with every solve. Three
              wrong moves and the run is over. It builds the instant pattern recognition that wins blitz games.
            </p>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => start(m.id)}
                className="text-left rounded-2xl bg-[#1e1d1a] border border-white/[0.07] hover:border-[#81b64c]/60 hover:bg-[#23221e] p-4 transition cursor-pointer space-y-2"
              >
                <div className="flex items-center gap-2 text-white font-extrabold text-base">
                  {m.seconds ? <Clock className="w-4 h-4 text-amber-400" /> : <Heart className="w-4 h-4 text-rose-400" />}
                  {m.label}
                </div>
                <div className="text-xs text-zinc-400">{m.blurb}</div>
                <div className="flex items-center gap-1.5 text-xs text-zinc-300 pt-1">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" /> Best:{' '}
                  <strong className="font-mono text-amber-300">{bests[m.id]}</strong>
                </div>
                <div className="pt-1 inline-flex items-center gap-1 text-xs font-extrabold text-[#9ad163]">
                  <Play className="w-3.5 h-3.5 fill-current" /> Start
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  const missedList = Object.entries(missed).sort((a, b) => b[1] - a[1]);
  const secs = MODES.find((x) => x.id === mode)?.seconds ?? null;

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
      {/* Compact mobile live HUD so score, hearts, and timer stay visible above the board */}
      <div className="lg:hidden shrink-0 flex items-center justify-between gap-2 px-3 py-2 bg-[#1e1d1a] border-b border-white/[0.07]">
        <div className="flex items-center gap-3">
          <span className="font-mono font-black text-xl text-[#9ad163]">{score}</span>
          <div className="flex items-center gap-1">
            {[0, 1, 2].map((i) => (
              <Heart
                key={i}
                className={`w-4 h-4 ${i < 3 - strikes ? 'text-rose-500 fill-rose-500' : 'text-zinc-700'}`}
              />
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {secs !== null && phase === 'running' && (
            <span className={`font-mono font-black text-base flex items-center gap-1 ${timeLeft <= 15 ? 'text-rose-300' : 'text-white'}`}>
              <Clock className="w-3.5 h-3.5 text-zinc-400" />
              {fmt(timeLeft)}
            </span>
          )}
          {phase === 'running' && (
            <button
              onClick={endRun}
              className="px-2.5 py-1 rounded-lg bg-[#24231f] hover:bg-[#2c2a26] text-zinc-300 text-xs font-bold cursor-pointer"
            >
              End
            </button>
          )}
        </div>
      </div>

      <div className="shrink-0 lg:flex-1 flex items-center justify-center p-2.5 sm:p-4 bg-[#161512] min-w-0">
        {puzzle && (
          <PuzzleBoard
            key={puzzle.id}
            puzzle={puzzle}
            strict
            frozen={frozen}
            onResult={(r) => void handleResult(r)}
            onComplete={handleComplete}
          />
        )}
      </div>

      <div className="w-full lg:w-[330px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col p-3.5 sm:p-4 gap-3.5 lg:overflow-y-auto">
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-4 text-center space-y-1">
          <div className="text-[11px] uppercase font-bold tracking-wider text-zinc-400">
            {MODES.find((m) => m.id === mode)?.label}
          </div>
          <div className="text-5xl font-black font-mono text-[#9ad163]">{score}</div>
          <div className="flex items-center justify-center gap-1.5 pt-1">
            {[0, 1, 2].map((i) => (
              <Heart
                key={i}
                className={`w-5 h-5 ${i < 3 - strikes ? 'text-rose-500 fill-rose-500' : 'text-zinc-700'}`}
              />
            ))}
          </div>
        </div>

        {secs !== null && phase === 'running' && (
          <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-zinc-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Time left
              </span>
              <span className={`font-mono font-black text-lg ${timeLeft <= 15 ? 'text-rose-300' : 'text-white'}`}>
                {fmt(timeLeft)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[#161512] overflow-hidden">
              <div
                className={`h-full transition-all ${timeLeft <= 15 ? 'bg-rose-500' : 'bg-[#81b64c]'}`}
                style={{ width: `${(timeLeft / secs) * 100}%` }}
              />
            </div>
          </div>
        )}

        {phase === 'running' && (
          <>
            <p className="text-xs text-zinc-500 leading-relaxed">
              Puzzle rated <strong className="text-zinc-300 font-mono">{puzzle?.rating}</strong>. Move fast: a wrong move costs a
              strike and shows the answer.
            </p>
            <button
              onClick={endRun}
              className="mt-auto w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-400 text-xs font-semibold cursor-pointer"
            >
              End run
            </button>
          </>
        )}

        {phase === 'over' && summary && (
          <div className="space-y-3">
            <div
              className={`rounded-xl border p-3.5 text-center space-y-1 ${
                summary.isBest ? 'bg-amber-500/10 border-amber-500/40' : 'bg-[#24231f] border-white/[0.07]'
              }`}
            >
              <div className="text-xs font-extrabold text-white">
                {summary.isBest && score > 0 ? 'New personal best!' : 'Run over'}
              </div>
              <div className="text-xs text-zinc-400">
                Best in this mode: <strong className="text-amber-300 font-mono">{summary.best}</strong>
              </div>
            </div>

            {missedList.length > 0 && (
              <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3 space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">You missed</div>
                {missedList.map(([t, n]) => (
                  <div key={t} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-zinc-200">
                      {themeLabel(t)} <span className="text-zinc-500 font-mono">×{n}</span>
                    </span>
                    <button
                      onClick={() => onDrillTheme(t)}
                      className="px-2 py-0.5 rounded-md bg-[#81b64c]/15 hover:bg-[#81b64c]/30 text-[#9ad163] text-[11px] font-bold cursor-pointer"
                    >
                      Train it
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => start(mode)}
                className="flex-1 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" /> Again
              </button>
              <button
                onClick={() => setPhase('setup')}
                className="flex-1 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 font-bold text-xs cursor-pointer"
              >
                Modes
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
