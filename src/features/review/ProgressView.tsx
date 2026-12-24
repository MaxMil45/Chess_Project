import React, { useEffect, useMemo, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { Download, Flame, Loader2, Square, Target, TrendingUp, Compass } from 'lucide-react';
import type { DrillProgress, MistakeTag, NemesisCard, PuzzleAttempt, ReviewedGame } from '../../types/chess';
import { addReviewMistakes, db } from '../../db/database';
import { useAppStore } from '../../store/useAppStore';
import { soundFX } from '../../utils/sound';
import { stockfishEngine } from '../../engine/stockfishController';
import { ChessComError, fetchRecentGames, validUsername } from './chesscom';
import { fetchLichessGames, validLichessUsername } from './lichess';
import { analyseAndSaveAll, metaFromImported } from './library';
import { clockPattern, MIN_CLOCK_GAMES, MIN_CLOCK_PAIRS } from './clockPattern';
import { aggregatePatterns, PHASES, summarize, TAG_LABEL } from './gameStats';
import {
  buildPlan,
  collectPuzzleSources,
  computeMiddlegameDiagnostics,
  estimateRating,
  type PlanAction,
} from './progress';
import {
  evaluateTrainingImpact,
  MIN_GAMES_PER_SIDE,
  MIN_OPPORTUNITIES_PER_SIDE,
  type ImpactStatus,
  type TrainingSummary,
} from './trainingImpact';

interface Props {
  saved: ReviewedGame[];
  onBusyChange: (busy: boolean) => void;
  onNemesisUpdated: () => void;
  onOpenNemesis?: (tag?: MistakeTag) => void;
  onOpenCourse?: (courseName: string) => void;
}

const USER_KEY = 'kf-chesscom-user';
const LICHESS_USER_KEY = 'kf-lichess-user';

function readStoredUser(site: 'chesscom' | 'lichess'): string {
  try {
    return localStorage.getItem(site === 'lichess' ? LICHESS_USER_KEY : USER_KEY) || '';
  } catch {
    return '';
  }
}

function writeStoredUser(site: 'chesscom' | 'lichess', value: string): void {
  try {
    localStorage.setItem(site === 'lichess' ? LICHESS_USER_KEY : USER_KEY, value);
  } catch {
    /* ignore storage errors */
  }
}

const STATUS_META: Record<ImpactStatus, { label: string; className: string }> = {
  rarer: {
    label: 'Rarer in later games',
    className: 'bg-[#81b64c]/20 text-[#9ad163] border-[#81b64c]/40',
  },
  steady: {
    label: 'No clear change',
    className: 'bg-zinc-700/40 text-zinc-200 border-white/10',
  },
  'more-common': {
    label: 'More common in later games',
    className: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
  },
  insufficient: {
    label: 'Not enough games yet',
    className: 'bg-[#2a2925] text-zinc-400 border-white/[0.08]',
  },
};

const pluralWord = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function formatShortDate(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatTrainingSources(t: TrainingSummary): string {
  const parts: string[] = [];
  if (t.practisedCards > 0) parts.push(pluralWord(t.practisedCards, 'My Mistakes card'));
  if (t.puzzleAttempts > 0) parts.push(pluralWord(t.puzzleAttempts, 'puzzle'));
  if (t.drills > 0) parts.push(pluralWord(t.drills, 'drill'));
  return parts.join(' · ');
}

function formatRate(n: number | null): string {
  return n === null ? '—' : n.toFixed(1);
}

const Card: React.FC<{ title?: string; children: React.ReactNode; className?: string }> = ({
  title,
  children,
  className = '',
}) => (
  <div className={`rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 ${className}`}>
    {title && <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-2.5">{title}</div>}
    {children}
  </div>
);

const ClockCard: React.FC<{ games: ReviewedGame[] }> = ({ games }) => {
  const result = useMemo(() => clockPattern(games), [games]);
  const title = 'Move time and errors';
  if (result.status === 'insufficient') {
    return (
      <Card title={title}>
        <p className="text-sm font-bold text-white">Not enough games yet</p>
        <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
          {pluralWord(result.pairs, 'matched pair')} of {MIN_CLOCK_PAIRS} needed at one time control
          (across at least {MIN_CLOCK_GAMES} games on each side). That is normal until you have
          around 20–30 analysed games with clocks at the same pace.
        </p>
      </Card>
    );
  }

  const { control, median, pairs, status } = result;
  const seconds = (value: number) => `${Number(value.toFixed(2))}s`;
  const playerLabel = result.player.trim() || 'your games';
  return (
    <Card title={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-bold text-white">
          {status === 'unclear' ? 'No clear pattern' :
            status === 'quick' ? 'More errors on quick moves' : 'More errors after long thinks'}
        </p>
        <span className="text-xs text-zinc-400">{control} &middot; Median {seconds(median)}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 my-2.5">
        {(['quick', 'long'] as const).map((pace) => (
          <div key={pace} className="rounded-xl bg-[#161512] border border-white/[0.06] p-2.5">
            <div className="text-xs text-zinc-300">
              {pace === 'quick' ? `Quick ≤ ${seconds(median / 2)}` : `Long ≥ ${seconds(median * 1.5)}`}
            </div>
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className={`text-xl font-black font-mono ${status === pace ? 'text-amber-400' : 'text-white'}`}>
                {Math.round(result[pace].mistakes * 100 / pairs)}%
              </span>
              <span className="text-[11px] text-zinc-400">{pluralWord(result[pace].mistakes, 'error')} in {pairs}</span>
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-zinc-400 leading-relaxed">
        {status === 'unclear'
          ? 'Your error rates on quick moves and long thinks are close enough to be ordinary game-to-game variation — a normal result.'
          : 'This shows a link in similarly sharp positions, not a cause — harder choices can still take longer, so move time alone does not explain errors.'}
      </p>
      <details className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">
        <summary className="cursor-pointer text-zinc-300 font-semibold">How moves are matched</summary>
        Across your library, {playerLabel} at {control} had the most matched pairs. Quick moves take at most
        half your median time and long thinks take at least 1.5 times as long, counting the clock increment.
        Moves are grouped into fixed sharpness bands (the win-probability gap between the engine’s top two moves,
        starting at 5 points) and paired evenly across your games. We skip book moves, forced moves, recaptures
        and time trouble. Errors include inaccuracies, and errors bunched into a few games count as weaker
        evidence than errors spread across many games.
      </details>
    </Card>
  );
};

export const ProgressView: React.FC<Props> = ({
  saved,
  onBusyChange,
  onNemesisUpdated,
  onOpenNemesis,
  onOpenCourse,
}) => {
  const { setActiveTab, defaultAccount } = useAppStore();
  const [windowSize, setWindowSize] = useState(10);
  const [site, setSite] = useState<'chesscom' | 'lichess'>(() => defaultAccount?.site ?? 'chesscom');
  const [username, setUsername] = useState(() => {
    const initialSite = defaultAccount?.site ?? 'chesscom';
    return (defaultAccount?.site === initialSite ? defaultAccount.username : '') || readStoredUser(initialSite);
  });
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [trainingData, setTrainingData] = useState<{
    nemesisCards: NemesisCard[];
    puzzleAttempts: PuzzleAttempt[];
    drillProgress: DrillProgress[];
  }>({ nemesisCards: [], puzzleAttempts: [], drillProgress: [] });
  const tokenRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const sub = liveQuery(async () => {
      const [nemesisCards, puzzleAttempts, drillProgress] = await Promise.all([
        db.nemesisCards.toArray(),
        db.puzzleAttempts.toArray(),
        db.drillProgress.toArray(),
      ]);
      return { nemesisCards, puzzleAttempts, drillProgress };
    }).subscribe({
      next: setTrainingData,
      error: () => setTrainingData({ nemesisCards: [], puzzleAttempts: [], drillProgress: [] }),
    });
    return () => sub.unsubscribe();
  }, []);

  const games = useMemo(() => saved.slice(0, windowSize), [saved, windowSize]);
  const rating = useMemo(() => estimateRating(games), [games]);
  const patterns = useMemo(() => aggregatePatterns(games), [games]);
  const midDiag = useMemo(() => computeMiddlegameDiagnostics(games), [games]);
  const plan = useMemo(() => buildPlan(games), [games]);
  const impact = useMemo(
    () =>
      evaluateTrainingImpact({
        games: saved,
        nemesisCards: trainingData.nemesisCards,
        puzzleAttempts: trainingData.puzzleAttempts,
        drillProgress: trainingData.drillProgress,
      }),
    [saved, trainingData]
  );
  const accuracies = useMemo(
    () =>
      [...games]
        .reverse()
        .map((g) => (g.userColor === 'w' ? summarize(g.moves, 'w').accuracy.w : summarize(g.moves, 'b').accuracy.b)),
    [games]
  );
  const allPuzzles = useMemo(() => collectPuzzleSources(games).length, [games]);

  const stopBatch = () => {
    tokenRef.current += 1;
    abortRef.current?.abort();
    stockfishEngine.stop();
  };

  // Leaving this page must not leave a batch running in the background.
  useEffect(
    () => () => {
      tokenRef.current += 1;
      abortRef.current?.abort();
      stockfishEngine.stop();
    },
    []
  );

  const switchSite = (next: 'chesscom' | 'lichess') => {
    if (next === site) return;
    setSite(next);
    setMessage('');
    const savedName = (defaultAccount?.site === next ? defaultAccount.username : '') || readStoredUser(next);
    setUsername(savedName);
  };

  const analyseRecent = async () => {
    const name = username.trim();
    const valid = site === 'lichess' ? validLichessUsername(name) : validUsername(name);
    if (!valid) {
      setMessage(`Enter your ${site === 'lichess' ? 'Lichess' : 'Chess.com'} username first.`);
      return;
    }
    tokenRef.current += 1;
    const token = tokenRef.current;
    const cancelled = () => token !== tokenRef.current;
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setMessage(`Loading your recent ${site === 'lichess' ? 'Lichess' : 'Chess.com'} games…`);
    onBusyChange(true);
    setBatch({ done: 0, total: 0 });
    try {
      const fetched =
        site === 'lichess'
          ? await fetchLichessGames(name, { limit: windowSize, signal: ac.signal })
          : await fetchRecentGames(name, { limit: windowSize, signal: ac.signal });
      const recent = fetched.slice(0, windowSize);
      if (cancelled()) return;
      writeStoredUser(site, name);
      const have = new Set(saved.map((g) => g.id));
      const todo = recent.filter((g) => !have.has(g.id));
      if (todo.length === 0) {
        setMessage(recent.length ? 'All your recent games are already analysed.' : 'No recent games found.');
        return;
      }
      setBatch({ done: 0, total: todo.length });
      setMessage('');
      await analyseAndSaveAll(todo.map(metaFromImported), 12, cancelled, (done) =>
        setBatch({ done, total: todo.length })
      );
      if (!cancelled()) {
        soundFX.playSuccess();
        setMessage(`Analysed ${todo.length} new game${todo.length === 1 ? '' : 's'}.`);
      } else {
        setMessage('Stopped. Games finished so far are saved.');
      }
    } catch (e) {
      if (!cancelled()) setMessage(e instanceof ChessComError ? e.message : 'Something went wrong loading games.');
    } finally {
      setBatch(null);
      onBusyChange(false);
    }
  };

  const makePuzzles = async (tags?: MistakeTag[], openAfter = false) => {
    const sources = collectPuzzleSources(games, tags);
    // Positions already saved keep their schedule.
    const added = await addReviewMistakes(
      sources.map(({ game, move }) => {
        const opp = game.userColor === 'w' ? game.black : game.white;
        return {
        fen: move.fenBefore,
        playerColor: move.color,
        bestMoveUci: move.bestMoveUci!,
        bestMoveSan: move.bestMoveSan ?? move.bestMoveUci!,
        yourBadMoveSan: move.san,
        yourBadMoveUci: move.uci,
        bestPv: move.bestPv,
        replyPv: move.replyPv,
        winProbDrop: move.winProbDrop ?? 15,
        why: move.reason,
        tags: move.tags,
        sourceModule: 'review' as const,
        sourceTitle: `vs ${opp} • move ${Math.ceil(move.ply / 2)}`,
        };
      })
    );
    onNemesisUpdated();
    soundFX.playSuccess();
    setNotice(added > 0 ? `Added ${added} to My Mistakes.` : 'These are already in My Mistakes.');
    if (openAfter && sources.length > 0 && onOpenNemesis) {
      onOpenNemesis(tags?.length === 1 ? tags[0] : undefined);
    }
  };

  const runAction = (a: PlanAction) => {
    if (a.kind === 'tab') setActiveTab(a.tab);
    else if (a.kind === 'course') {
      if (onOpenCourse) onOpenCourse(a.courseName);
      else setActiveTab('openings');
    } else void makePuzzles(a.tags, true);
  };

  const known = accuracies.filter((a): a is number => a !== null);
  const lo = Math.max(0, Math.min(...known, 100) - 5);
  const hi = Math.min(100, Math.max(...known, 0) + 5);
  const spark = accuracies
    .map((a, i) => {
      const x = accuracies.length === 1 ? 150 : (i / (accuracies.length - 1)) * 300;
      const y = 58 - (((a ?? lo) - lo) / Math.max(1, hi - lo)) * 56;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="flex-1 min-w-0 overflow-y-auto bg-[#161512] p-3.5 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-[#81b64c]" /> Progress & training plan
            </h2>
            <p className="text-xs text-zinc-400">
              Built from your last {games.length || windowSize} analysed games. Everything runs on your computer.
            </p>
          </div>
          <div className="flex gap-1">
            {[5, 10, 20].map((n) => (
              <button
                key={n}
                onClick={() => setWindowSize(n)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer ${
                  windowSize === n ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50' : 'bg-[#252420] text-zinc-400'
                }`}
              >
                Last {n}
              </button>
            ))}
          </div>
        </div>

        {/* Analyse recent games */}
        <Card title="Analyse your recent games">
          <div className="flex gap-1.5 mb-2.5">
            {([
              { id: 'chesscom', label: 'Chess.com' },
              { id: 'lichess', label: 'Lichess' },
            ] as const).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={site === opt.id}
                disabled={!!batch}
                onClick={() => switchSite(opt.id)}
                className={`px-2.5 py-1 rounded-md text-xs font-bold cursor-pointer disabled:opacity-50 ${
                  site === opt.id
                    ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50'
                    : 'bg-[#252420] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2 flex-wrap items-center"
            onSubmit={(e) => {
              e.preventDefault();
              void analyseRecent();
            }}
          >
            <input
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                writeStoredUser(site, e.target.value);
              }}
              placeholder={site === 'lichess' ? 'Lichess username' : 'Chess.com username'}
              spellCheck={false}
              className="flex-1 min-w-[160px] rounded-lg bg-[#161512] border border-white/10 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#81b64c]"
            />
            {batch ? (
              <button
                type="button"
                onClick={stopBatch}
                className="px-3.5 py-2 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> Stop
              </button>
            ) : (
              <button
                type="submit"
                className="px-3.5 py-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Analyse my last {windowSize} games
              </button>
            )}
          </form>
          {batch && (
            <div className="mt-3 space-y-1.5">
              <div className="h-2 rounded-full bg-[#2a2925] overflow-hidden">
                <div
                  className="h-full bg-[#81b64c] transition-all"
                  style={{ width: `${batch.total ? (batch.done / batch.total) * 100 : 5}%` }}
                />
              </div>
              <div className="text-xs text-zinc-400 flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin" />
                {batch.total ? `Analysing game ${Math.min(batch.done + 1, batch.total)} of ${batch.total}…` : 'Loading games…'}
              </div>
            </div>
          )}
          {message && <p className="mt-2 text-xs text-zinc-300">{message}</p>}
        </Card>

        {games.length === 0 ? (
          <Card>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Analyse a few games and this page will estimate your rating, find your habits and build a plan.
            </p>
          </Card>
        ) : (
          <>
            {/* Rating */}
            {rating && (
              <Card title="Estimated rating">
                <div className="flex items-end gap-6 flex-wrap">
                  <div>
                    <div className="text-4xl font-black font-mono text-white">{rating.rating}</div>
                    <div className="text-xs text-zinc-400">
                      likely between {rating.low} and {rating.high}
                    </div>
                  </div>
                  <div className="flex-1 min-w-[200px] grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
                    <span className="text-zinc-400">Record</span>
                    <span className="font-mono text-zinc-200">
                      {rating.record.win}W {rating.record.draw}D {rating.record.loss}L
                    </span>
                    {rating.fromResults !== null && (
                      <>
                        <span className="text-zinc-400">From results (avg opp {rating.avgOpponent})</span>
                        <span className="font-mono text-zinc-200">{rating.fromResults}</span>
                      </>
                    )}
                    {rating.fromPlay !== null && (
                      <>
                        <span className="text-zinc-400">From move quality (ACPL {rating.acpl})</span>
                        <span className="font-mono text-zinc-200">{rating.fromPlay}</span>
                      </>
                    )}
                    {patterns.accuracy !== null && (
                      <>
                        <span className="text-zinc-400">Average accuracy</span>
                        <span className="font-mono text-zinc-200">{patterns.accuracy}%</span>
                      </>
                    )}
                  </div>
                </div>
                <p className="mt-3 text-[11px] text-zinc-500 leading-snug">
                  An estimate, not an official rating. It blends how you score against your opponents’ ratings with
                  how many centipawns your moves lose on average. More games make it steadier.
                </p>
              </Card>
            )}

            {/* Accuracy trend + phases */}
            <div className="grid md:grid-cols-2 gap-4">
              <Card title="Accuracy per game (oldest → newest)">
                <div className="h-16 rounded-lg bg-[#161512] border border-white/[0.06] overflow-hidden">
                  <svg viewBox="0 0 300 60" preserveAspectRatio="none" className="w-full h-full">
                    <polyline fill="none" stroke="#81b64c" strokeWidth="2" points={spark} />
                  </svg>
                </div>
                <div className="mt-1.5 flex justify-between text-[11px] text-zinc-500 font-mono">
                  <span>{accuracies[0] ?? '—'}%</span>
                  <span>{accuracies[accuracies.length - 1] ?? '—'}%</span>
                </div>
              </Card>
              <Card title="Where you drop points">
                <div className="space-y-1.5">
                  {PHASES.map((p) => {
                    const ph = patterns.phases[p];
                    const rate = ph.moves ? Math.round((ph.errors / ph.moves) * 100) : 0;
                    return (
                      <div key={p} className="flex items-center gap-2 text-xs">
                        <span className="w-20 capitalize text-zinc-300">{p}</span>
                        <div className="flex-1 h-2 rounded bg-[#161512] overflow-hidden">
                          <div className="h-full bg-amber-400" style={{ width: `${Math.min(100, rate * 3)}%` }} />
                        </div>
                        <span className="w-20 text-right font-mono text-zinc-300">{rate}% errors</span>
                      </div>
                    );
                  })}
                </div>
                {Object.keys(patterns.tags).length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {(Object.entries(patterns.tags) as [MistakeTag, number][])
                      .sort((a, b) => b[1] - a[1])
                      .slice(0, 5)
                      .map(([t, n]) => (
                        <span key={t} className="px-2 py-0.5 rounded-full bg-[#2a2925] text-[11px] text-zinc-300">
                          {TAG_LABEL[t]} ×{n}
                        </span>
                      ))}
                  </div>
                )}
              </Card>
            </div>

            <ClockCard games={saved} />

            {/* Middlegame diagnostic breakdown (Aimchess-style) */}
            <Card title="Middlegame breakdown — where games slip away">
              <div className="grid sm:grid-cols-3 gap-2.5 mb-3">
                <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-3">
                  <div className="text-[11px] uppercase font-bold text-zinc-400">Advantage Conversion</div>
                  <div className="text-xl font-black font-mono text-white mt-0.5">
                    {midDiag.capitalization.total > 0
                      ? `${Math.round((midDiag.capitalization.won / midDiag.capitalization.total) * 100)}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {midDiag.capitalization.total > 0
                      ? `Won ${midDiag.capitalization.won} of ${midDiag.capitalization.total} winning games`
                      : 'No winning spots yet'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-3">
                  <div className="text-[11px] uppercase font-bold text-zinc-400">Defensive Resilience</div>
                  <div className="text-xl font-black font-mono text-white mt-0.5">
                    {midDiag.resilience.total > 0
                      ? `${Math.round((midDiag.resilience.saved / midDiag.resilience.total) * 100)}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {midDiag.resilience.total > 0
                      ? `Saved ${midDiag.resilience.saved} of ${midDiag.resilience.total} tough games`
                      : 'No tough defenses yet'}
                  </div>
                </div>
                <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-3">
                  <div className="text-[11px] uppercase font-bold text-zinc-400">Win% Trajectory</div>
                  <div className="text-sm font-black font-mono text-white mt-1 flex items-center gap-1 flex-wrap">
                    {midDiag.trajectory.length > 0
                      ? midDiag.trajectory.map((t, i) => (
                          <span key={t.move} className="inline-flex items-center gap-1">
                            {i > 0 && <span className="text-zinc-600">→</span>}
                            <span
                              className={
                                t.avgWin >= 52
                                  ? 'text-[#9ad163]'
                                  : t.avgWin <= 45
                                  ? 'text-rose-400'
                                  : 'text-zinc-200'
                              }
                            >
                              {t.avgWin}%
                            </span>
                          </span>
                        ))
                      : '—'}
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    {midDiag.trajectory.map((t) => `M${t.move}`).join(' → ') || 'Move 10 → 20 → 30'}
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                    When your first major slip hits
                  </div>
                  <div className="space-y-1">
                    {midDiag.firstErrorWindows.map((w) => {
                      const maxC = Math.max(1, ...midDiag.firstErrorWindows.map((x) => x.count));
                      return (
                        <div key={w.label} className="flex items-center gap-2 text-xs">
                          <span className="w-20 text-zinc-400">{w.label}</span>
                          <div className="flex-1 h-2 rounded bg-[#161512] overflow-hidden">
                            <div
                              className={`h-full ${w.label === 'Moves 11–20' ? 'bg-rose-400' : 'bg-sky-400'}`}
                              style={{ width: `${(w.count / maxC) * 100}%` }}
                            />
                          </div>
                          <span className="w-6 text-right font-mono text-zinc-300">{w.count}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                    Top middlegame leaks ({midDiag.middlegameErrorCount} errors)
                  </div>
                  {midDiag.middlegameTags.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {midDiag.middlegameTags.map(([t, count]) => (
                        <span
                          key={t}
                          className="px-2 py-0.5 rounded-full bg-[#2a2925] border border-white/[0.06] text-[11px] text-zinc-200"
                        >
                          {TAG_LABEL[t]} ×{count}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="text-xs text-zinc-500">No middlegame errors recorded yet.</div>
                  )}
                  <button
                    onClick={() => setActiveTab('middlegame')}
                    className="mt-2.5 px-3 py-1.5 rounded-lg bg-[#81b64c]/20 hover:bg-[#81b64c]/30 border border-[#81b64c]/40 text-[#9ad163] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5" /> Train Middlegame Plans
                  </button>
                </div>
              </div>
            </Card>

            {/* Training-to-game check: before vs. after practising */}
            <Card title="After training — are those mistakes rarer?">
              {impact.areas.length === 0 ? (
                <div className="space-y-2.5">
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    Practise a saved mistake in My Mistakes, solve puzzles in Tactics, or finish a Middlegame or
                    Endgame drill. Once you import games played afterwards, this checks whether that kind of mistake
                    happens less often.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {trainingData.nemesisCards.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('nemesis')}
                        className="px-3 py-1.5 rounded-lg bg-[#81b64c]/20 hover:bg-[#81b64c]/30 border border-[#81b64c]/40 text-[#9ad163] text-xs font-bold cursor-pointer"
                      >
                        Practise My Mistakes ({trainingData.nemesisCards.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('tactics')}
                      className="px-3 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold cursor-pointer"
                    >
                      Solve Tactics
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <p className="text-[11px] text-zinc-400">
                    Looks across all {pluralWord(impact.totalAnalysedGames, 'analysed game')}, split at when you
                    started practising each area.
                  </p>
                  {impact.areas.map((area) => {
                    const meta = STATUS_META[area.status];
                    const cleanDiff =
                      area.diffPer100 === null || Math.abs(area.diffPer100) < 0.05 ? 0 : area.diffPer100;
                    const sign = cleanDiff > 0 ? '+' : '';
                    const cleanRelPct =
                      area.relativeChange === null ? null : Math.round(area.relativeChange * 100) || 0;
                    const relSign = cleanRelPct !== null && cleanRelPct > 0 ? '+' : '';
                    return (
                      <div
                        key={area.id}
                        className="rounded-xl bg-[#161512] border border-white/[0.06] p-3 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2 flex-wrap">
                          <div>
                            <div className="text-xs font-bold text-white">{area.label}</div>
                            <div className="text-[11px] text-zinc-500">
                              Practised since {formatShortDate(area.training.trainedAt)} ·{' '}
                              {formatTrainingSources(area.training)}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[11px] font-bold shrink-0 ${meta.className}`}
                          >
                            {meta.label}
                          </span>
                        </div>

                        {area.status === 'insufficient' ? (
                          <p className="text-[11px] text-zinc-400 leading-snug">
                            Before: {pluralWord(area.before.games, 'game')} ({area.before.opportunities}{' '}
                            {area.opportunityLabel}) · After: {pluralWord(area.after.games, 'game')} (
                            {area.after.opportunities} {area.opportunityLabel}). Needs at least{' '}
                            {MIN_GAMES_PER_SIDE} comparable games and {MIN_OPPORTUNITIES_PER_SIDE}{' '}
                            {area.opportunityLabel} on each side.
                          </p>
                        ) : (
                          <div className="grid sm:grid-cols-3 gap-2 text-xs">
                            <div className="rounded-lg bg-[#1e1d1a] border border-white/[0.05] px-2.5 py-2">
                              <div className="text-[10px] uppercase font-bold text-zinc-500">Before</div>
                              <div className="font-mono font-bold text-zinc-200 mt-0.5">
                                {formatRate(area.before.per100Moves)} / 100 moves
                              </div>
                              <div className="text-[11px] text-zinc-500">
                                {formatRate(area.before.perGame)}/game · {area.before.mistakes} in{' '}
                                {pluralWord(area.before.games, 'game')} ({area.before.opportunities} moves)
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#1e1d1a] border border-white/[0.05] px-2.5 py-2">
                              <div className="text-[10px] uppercase font-bold text-zinc-500">After</div>
                              <div
                                className={`font-mono font-bold mt-0.5 ${
                                  area.status === 'rarer'
                                    ? 'text-[#9ad163]'
                                    : area.status === 'more-common'
                                    ? 'text-amber-300'
                                    : 'text-zinc-200'
                                }`}
                              >
                                {formatRate(area.after.per100Moves)} / 100 moves
                              </div>
                              <div className="text-[11px] text-zinc-500">
                                {formatRate(area.after.perGame)}/game · {area.after.mistakes} in{' '}
                                {pluralWord(area.after.games, 'game')} ({area.after.opportunities} moves)
                              </div>
                            </div>
                            <div className="rounded-lg bg-[#1e1d1a] border border-white/[0.05] px-2.5 py-2">
                              <div className="text-[10px] uppercase font-bold text-zinc-500">Difference</div>
                              {area.before.mistakes === 0 && area.after.mistakes === 0 ? (
                                <div className="text-[11px] text-zinc-400 mt-1">None recorded before or after</div>
                              ) : (
                                <>
                                  <div className="font-mono font-bold text-zinc-200 mt-0.5">
                                    {sign}
                                    {cleanDiff.toFixed(1)} / 100 moves
                                  </div>
                                  {cleanRelPct !== null && (
                                    <div className="text-[11px] text-zinc-500">
                                      {relSign}
                                      {cleanRelPct}% vs. before
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <p className="text-[11px] text-zinc-500 leading-snug pt-1">
                    Rates count mistakes per 100 comparable non-book moves (endgames count only games that reached an
                    endgame; time trouble counts only games with clock data). Fewer mistakes later shows a change
                    happened — not proof that training alone caused it.
                    {impact.anyMixedTimeControls &&
                      ' Compared games mix time controls, which can also shift error rates.'}
                  </p>
                </div>
              )}
            </Card>

            {/* Training plan */}
            <Card title="Your training plan">
              {plan.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Nothing stands out yet. Analyse more games to find patterns.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {plan.map((item, idx) => (
                    <div key={item.id} className="rounded-xl bg-[#24231f] border border-white/[0.05] p-3">
                      <div className="flex items-start gap-3">
                        <span className="w-6 h-6 rounded-full bg-[#81b64c]/20 text-[#9ad163] text-xs font-black flex items-center justify-center shrink-0">
                          {idx + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-bold text-white">{item.title}</div>
                          <div className="text-xs text-amber-300/90 mt-0.5">{item.evidence}</div>
                          <p className="text-xs text-zinc-400 mt-1 leading-snug">{item.advice}</p>
                          <div className="mt-2 flex gap-2 flex-wrap">
                            {item.actions.map((a) => (
                              <button
                                key={a.label}
                                disabled={a.kind === 'puzzles' && a.count === 0}
                                onClick={() => runAction(a)}
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-40 ${
                                  a.kind === 'puzzles'
                                    ? 'bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200'
                                    : 'bg-[#2c2a26] hover:bg-[#383631] text-zinc-100'
                                }`}
                              >
                                {a.kind === 'puzzles' ? (
                                  <Flame className="w-3.5 h-3.5 text-rose-400" />
                                ) : (
                                  <Target className="w-3.5 h-3.5 text-[#81b64c]" />
                                )}
                                {a.label}
                                {a.kind === 'puzzles' && ` (${a.count})`}
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-3 pt-3 border-t border-white/[0.07] flex items-center gap-3 flex-wrap">
                <button
                  onClick={() => void makePuzzles()}
                  disabled={allPuzzles === 0}
                  className="px-3 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                >
                  <Flame className="w-4 h-4 text-rose-400" />
                  Make puzzles from all my mistakes ({allPuzzles})
                </button>
                {notice && (
                  <span className="text-xs text-emerald-300">
                    {notice}{' '}
                    <button onClick={() => setActiveTab('nemesis')} className="underline text-sky-300 cursor-pointer">
                      Practise now
                    </button>
                  </span>
                )}
              </div>
            </Card>
          </>
        )}
      </div>
    </div>
  );
};
