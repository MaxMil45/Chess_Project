import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Flag,
  Crosshair,
  FileSearch,
  Flame,
  ArrowRight,
  Calendar,
  Sparkles,
  GraduationCap,
  Swords,
  Zap,
  TrendingUp,
  TrendingDown,
  RefreshCw,
  UserCheck,
  Loader2,
  BarChart3,
  AlertTriangle,
  Trophy,
  Compass,
  type LucideIcon,
} from 'lucide-react';
import { computeCurrentStreak, db, getTodayDateKey } from '../../db/database';
import { replyDueSummary, setPendingReplyLaunch, type DueSummary } from '../openings/replyStore';
import { SITUATION_DRILLS } from '../../data/situations';
import { PAWN_RACE_PUZZLES } from '../../data/pawnRaces';
import { TACTIC_PUZZLES } from '../../data/tactics';
import { MIDDLEGAME_LESSONS } from '../../data/middlegameLessons';
import { useAppStore, type AccountSite } from '../../store/useAppStore';
import { buildPlan, type PlanItem } from '../review/progress';
import type { ImportedGame } from '../review/chesscom';
import {
  fetchAccountProgression,
  formatRelativeTime,
  getCachedProgression,
  isValidAccount,
  type ProgressionUpdate,
} from './accountProgress';
import type { MistakeTag } from '../../types/chess';
import { BackupReminder } from './BackupReminder';

interface DashboardStats {
  situationsSolved: number;
  tiersMastered: number;
  pawnRacesSolved: number;
  openingsSolved: number;
  nemesisDue: number;
  nemesisTotal: number;
  streakDays: number;
  todayDrills: number;
  nextPawnRaceId: string;
  nextPawnRaceTitle: string;
  nextSituationId: string;
  nextSituationTitle: string;
  heatmap: { dateKey: string; count: number }[];
  openingLines: number;
  tacticsSolved: number;
  middlegameSolved: number;
  plan: PlanItem | null;
  reviewedCount: number;
}

interface DashboardViewProps {
  onJumpToSituation: (drillId: string) => void;
  onJumpToPawnRace: (puzzleId: string) => void;
  onJumpToProgress: () => void;
  onJumpToNemesis: (tag?: MistakeTag) => void;
  onJumpToCourse: (courseName: string) => void;
  onReviewGame: (game: ImportedGame) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onJumpToSituation,
  onJumpToPawnRace,
  onJumpToProgress,
  onJumpToNemesis,
  onJumpToCourse,
  onReviewGame,
}) => {
  const { setActiveTab, defaultAccount, setDefaultAccount } = useAppStore();
  const [editingAccount, setEditingAccount] = useState(false);
  const [draftSite, setDraftSite] = useState<AccountSite>(() => defaultAccount?.site ?? 'chesscom');
  const [draftUser, setDraftUser] = useState(() => defaultAccount?.username ?? '');
  const [accountError, setAccountError] = useState('');
  const [progression, setProgression] = useState<ProgressionUpdate | null>(() =>
    defaultAccount ? getCachedProgression(defaultAccount) : null
  );
  const [progLoading, setProgLoading] = useState(false);
  const [progError, setProgError] = useState('');
  const [replyDue, setReplyDue] = useState<DueSummary>({ total: 0, top: null });
  const [analysedIds, setAnalysedIds] = useState<Set<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const [stats, setStats] = useState<DashboardStats>({
    situationsSolved: 0,
    tiersMastered: 0,
    pawnRacesSolved: 0,
    openingsSolved: 0,
    nemesisDue: 0,
    nemesisTotal: 0,
    streakDays: 0,
    todayDrills: 0,
    nextPawnRaceId: PAWN_RACE_PUZZLES[0].id,
    nextPawnRaceTitle: PAWN_RACE_PUZZLES[0].title,
    nextSituationId: SITUATION_DRILLS[0].id,
    nextSituationTitle: SITUATION_DRILLS[0].title,
    heatmap: [],
    openingLines: 0,
    tacticsSolved: 0,
    middlegameSolved: 0,
    plan: null,
    reviewedCount: 0,
  });

  useEffect(() => {
    (async () => {
      const now = Date.now();
      const [prog, nemesisDue, nemesisTotal, activityRows, recentReviewed, reviewedCount, reviewedIds] = await Promise.all([
        db.drillProgress.toArray(),
        db.nemesisCards.where('dueAt').belowOrEqual(now).count(),
        db.nemesisCards.count(),
        db.activityLog.toArray(),
        db.reviewedGames.orderBy('playedAt').reverse().limit(30).toArray(),
        db.reviewedGames.count(),
        db.reviewedGames.toCollection().primaryKeys(),
      ]);
      const streakDays = await computeCurrentStreak(activityRows);

      const sit = prog.filter((p) => p.module === 'situations');
      const prSolvedIds = new Set(
        prog.filter((p) => p.module === 'pawn-races' && p.solves > 0).map((p) => p.drillId)
      );
      const sitMasteredIds = new Set(
        sit.filter((s) => s.completedTiers.length >= 2).map((s) => s.drillId)
      );
      const op = prog.filter((p) => p.module === 'openings' && p.solves > 0);
      const tac = prog.filter((p) => p.module === 'tactics' && p.solves > 0);
      const mid = prog.filter((p) => p.module === 'middlegame' && p.solves > 0);
      const nextPr =
        PAWN_RACE_PUZZLES.find((p) => !prSolvedIds.has(p.id)) || PAWN_RACE_PUZZLES[0];
      const nextSit =
        SITUATION_DRILLS.find((s) => !sitMasteredIds.has(s.id)) || SITUATION_DRILLS[0];

      // Build last 28 days heatmap
      const actMap = new Map(activityRows.map((r) => [r.dateKey, r.drillsCompleted]));
      const heatmap: { dateKey: string; count: number }[] = [];
      for (let i = 27; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const key = getTodayDateKey(d);
        heatmap.push({ dateKey: key, count: actMap.get(key) ?? 0 });
      }

      const todayKey = getTodayDateKey();

      setStats({
        situationsSolved: sit.filter((s) => s.solves > 0).length,
        tiersMastered: sit.reduce((acc, s) => acc + s.completedTiers.length, 0),
        pawnRacesSolved: prSolvedIds.size,
        openingsSolved: op.length,
        nemesisDue,
        nemesisTotal,
        streakDays,
        todayDrills: actMap.get(todayKey) ?? 0,
        nextPawnRaceId: nextPr.id,
        nextPawnRaceTitle: nextPr.title,
        nextSituationId: nextSit.id,
        nextSituationTitle: nextSit.title,
        heatmap,
        openingLines: op.length,
        tacticsSolved: tac.length,
        middlegameSolved: mid.length,
        plan: buildPlan(recentReviewed)[0] ?? null,
        reviewedCount,
      });
      setAnalysedIds(new Set(reviewedIds as string[]));
    })();
  }, []);

  useEffect(() => {
    void replyDueSummary().then(setReplyDue);
  }, []);

  const loadProgression = useCallback(async (force = false) => {
    if (!defaultAccount) {
      setProgression(null);
      setProgError('');
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setProgLoading(true);
    setProgError('');
    try {
      const data = await fetchAccountProgression(defaultAccount, { force, signal: ac.signal });
      setProgression(data);
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setProgError((e as Error).message || 'Could not reach chess server right now.');
    } finally {
      setProgLoading(false);
    }
  }, [defaultAccount]);

  useEffect(() => {
    void loadProgression(false);
    return () => abortRef.current?.abort();
  }, [loadProgression]);

  const handleSaveDefaultAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = { site: draftSite, username: draftUser.trim() };
    if (!isValidAccount(candidate)) {
      setAccountError(`Enter a valid ${draftSite === 'lichess' ? 'Lichess' : 'Chess.com'} username.`);
      return;
    }
    setAccountError('');
    setDefaultAccount(candidate);
    setEditingAccount(false);
  };

  interface Step {
    key: string;
    icon: LucideIcon;
    tone: string;
    title: string;
    desc: string;
    go: () => void;
  }

  const steps: Step[] = [];
  const latestUnreviewedLoss = progression
    ? (progression.newGames.length > 0 ? progression.newGames : progression.recentGames).find(
        (g) => g.result === 'loss' && !analysedIds.has(g.id)
      )
    : undefined;

  if (latestUnreviewedLoss) {
    const opp = latestUnreviewedLoss.userColor === 'w' ? latestUnreviewedLoss.black : latestUnreviewedLoss.white;
    steps.push({
      key: 'latest-loss',
      icon: FileSearch,
      tone: 'bg-rose-500/20 text-rose-300',
      title: `Review your recent loss vs ${opp}`,
      desc: `${latestUnreviewedLoss.opening ? `${latestUnreviewedLoss.opening} · ` : ''}See the exact turning point with Stockfish and turn mistakes into Nemesis puzzles.`,
      go: () => onReviewGame(latestUnreviewedLoss),
    });
  }
  if (stats.nemesisDue > 0)
    steps.push({
      key: 'nemesis',
      icon: Flame,
      tone: 'bg-rose-500/20 text-rose-300',
      title: `Repair ${stats.nemesisDue} due mistake${stats.nemesisDue === 1 ? '' : 's'}`,
      desc: 'Positions where you went wrong before, back for another try.',
      go: () => setActiveTab('nemesis'),
    });
  if (replyDue.total > 0 && replyDue.top) {
    const top = replyDue.top;
    steps.push({
      key: 'opening-due',
      icon: GraduationCap,
      tone: 'bg-amber-500/20 text-amber-300',
      title: `Review ${replyDue.total} opening position${replyDue.total === 1 ? '' : 's'} due today`,
      desc: `${top.deck.name}${top.count < replyDue.total ? ` and more` : ''}: a quick drill keeps your repertoire fresh.`,
      go: () => {
        setPendingReplyLaunch({ deck: top.deck, tab: 'drill' });
        setActiveTab('openings');
      },
    });
  }
  if (stats.plan) {
    const primary = stats.plan.actions[0];
    steps.push({
      key: 'plan',
      icon: FileSearch,
      tone: 'bg-[#81b64c]/20 text-[#9ad163]',
      title: `Work on: ${stats.plan.title}`,
      desc: stats.plan.evidence,
      go: () => {
        if (primary?.kind === 'course') onJumpToCourse(primary.courseName);
        else if (primary?.kind === 'puzzles' && stats.nemesisTotal > 0) {
          onJumpToNemesis(primary.tags?.length === 1 ? primary.tags[0] : undefined);
        } else if (primary?.kind === 'tab') {
          setActiveTab(primary.tab);
        } else {
          onJumpToProgress();
        }
      },
    });
  }
  steps.push({
    key: 'middlegame',
    icon: Compass,
    tone: 'bg-emerald-500/20 text-emerald-300',
    title: 'Middlegame Academy — Spot the Plan',
    desc: 'Learn how to choose middlegame plans (open files, worst piece, pawn breaks, prophylaxis) and drill your own leaks.',
    go: () => setActiveTab('middlegame'),
  });
  steps.push({
    key: 'tactics',
    icon: Zap,
    tone: 'bg-amber-500/20 text-amber-300',
    title: 'Drill Tactics & Checkmate Motifs',
    desc: 'Sharpen forks, pins, skewers, back-rank mates, or try 3-strike Survival.',
    go: () => setActiveTab('tactics'),
  });
  steps.push({
    key: 'learn',
    icon: GraduationCap,
    tone: 'bg-amber-500/20 text-amber-300',
    title: 'Learn an opening — what to bring out',
    desc: 'Pick what your opponent played, see the best reply and why, then test yourself.',
    go: () => setActiveTab('openings'),
  });
  steps.push({
    key: 'vision',
    icon: Crosshair,
    tone: 'bg-sky-500/20 text-sky-300',
    title: 'Warm up: Vision gym',
    desc: 'A quick round of Race the Pawn or Hanging Piece Sniper.',
    go: () => setActiveTab('vision'),
  });
  steps.push({
    key: 'race',
    icon: Flag,
    tone: 'bg-emerald-500/20 text-emerald-300',
    title: `Calculate: ${stats.nextPawnRaceTitle}`,
    desc: 'Work it out in your head before the board unlocks.',
    go: () => onJumpToPawnRace(stats.nextPawnRaceId),
  });
  steps.push({
    key: 'situation',
    icon: Swords,
    tone: 'bg-violet-500/20 text-violet-300',
    title: `Spar: ${stats.nextSituationTitle}`,
    desc: 'Play it out against the engine and climb the next tier.',
    go: () => onJumpToSituation(stats.nextSituationId),
  });
  const todaySteps = steps.slice(0, 4);

  const progressRows = [
    { label: 'Middlegame lessons', value: stats.middlegameSolved, total: MIDDLEGAME_LESSONS.length, color: 'bg-[#81b64c]' },
    { label: 'Tactics & mates solved', value: stats.tacticsSolved, total: TACTIC_PUZZLES.length, color: 'bg-amber-400' },
    { label: 'Situation tiers', value: stats.tiersMastered, total: SITUATION_DRILLS.length * 4, color: 'bg-emerald-400' },
    { label: 'Pawn races solved', value: stats.pawnRacesSolved, total: PAWN_RACE_PUZZLES.length, color: 'bg-sky-400' },
    { label: 'Opening lines drilled', value: stats.openingLines, total: Math.max(stats.openingLines, 1), color: 'bg-violet-400', open: true },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-6 lg:p-10">
      <div className="max-w-5xl mx-auto space-y-5">
        <BackupReminder hasData={stats.reviewedCount > 0 || stats.nemesisTotal > 0} />
        <div className="flex items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-extrabold text-white tracking-tight">Today</h1>
            <p className="mt-1 text-sm text-zinc-400">
              {stats.todayDrills > 0
                ? `${stats.todayDrills} drill${stats.todayDrills === 1 ? '' : 's'} done today — keep going.`
                : 'Start with the first step below. A few minutes a day beats one long session.'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="px-3.5 py-2 rounded-xl bg-[#1e1d1a] border border-white/[0.07] text-center min-w-[78px]">
              <div className="text-lg font-black font-mono text-amber-400">{stats.streakDays}d</div>
              <div className="text-[10px] uppercase font-bold text-zinc-400">Streak</div>
            </div>
            <div className="px-3.5 py-2 rounded-xl bg-[#1e1d1a] border border-white/[0.07] text-center min-w-[78px]">
              <div className="text-lg font-black font-mono text-[#9ad163]">{stats.todayDrills}</div>
              <div className="text-[10px] uppercase font-bold text-zinc-400">Today</div>
            </div>
          </div>
        </div>

        {/* Personal Account Progression Hub */}
        {!defaultAccount || editingAccount ? (
          <div className="rounded-2xl bg-[#1e1d1a] border border-[#81b64c]/35 p-5 space-y-3">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#81b64c]" />
                  {defaultAccount ? 'Change your default chess account' : 'Set your default chess account'}
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Home automatically checks your account on startup and shows rating changes &amp; new games since your last visit. You can still scout other players anytime in Review or Stats.
                </p>
              </div>
              {defaultAccount && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingAccount(false);
                    setAccountError('');
                  }}
                  className="text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
              )}
            </div>
            <form onSubmit={handleSaveDefaultAccount} className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg bg-[#161512] p-0.5 border border-white/[0.08]">
                {(['chesscom', 'lichess'] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setDraftSite(s)}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
                      draftSite === s ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {s === 'chesscom' ? 'Chess.com' : 'Lichess'}
                  </button>
                ))}
              </div>
              <input
                value={draftUser}
                onChange={(e) => setDraftUser(e.target.value)}
                placeholder={draftSite === 'lichess' ? 'Your Lichess username' : 'Your Chess.com username'}
                spellCheck={false}
                className="flex-1 min-w-[200px] rounded-xl bg-[#161512] border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
              >
                Save my account
              </button>
            </form>
            {accountError && <p className="text-xs text-rose-400">{accountError}</p>}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <UserCheck className="w-4 h-4 text-[#81b64c]" />
                  <h2 className="text-sm font-extrabold text-white">@{defaultAccount.username}</h2>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-300">
                    {defaultAccount.site === 'lichess' ? 'Lichess' : 'Chess.com'}
                  </span>
                  {progression && (
                    <span className="text-[11px] text-zinc-400">{progression.sinceLabel}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void loadProgression(true)}
                  disabled={progLoading}
                  title="Check for new games & ratings"
                  className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] disabled:opacity-50 text-zinc-200 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {progLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 text-[#81b64c]" />}
                  Refresh
                </button>
                <button
                  onClick={() => {
                    setDraftSite(defaultAccount.site);
                    setDraftUser(defaultAccount.username);
                    setEditingAccount(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] text-zinc-400 hover:text-zinc-200 text-[11px] font-semibold cursor-pointer"
                >
                  Change
                </button>
              </div>
            </div>

            {progError && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-xs text-rose-300">
                {progError}
              </div>
            )}

            {progLoading && !progression && (
              <div className="flex items-center gap-2 text-xs text-zinc-400 py-2">
                <Loader2 className="w-4 h-4 animate-spin text-[#81b64c]" />
                Checking your latest ratings and games…
              </div>
            )}

            {progression && (
              <>
                {/* Rating Progression Strip */}
                {progression.ratings.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {progression.ratings.map((r) => {
                      const up = r.delta !== null && r.delta > 0;
                      const down = r.delta !== null && r.delta < 0;
                      return (
                        <div
                          key={r.key}
                          className="rounded-xl bg-[#161512] border border-white/[0.06] p-3 flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                            <span>{r.label}</span>
                            {r.delta !== null && r.delta !== 0 && (
                              <span
                                className={`font-mono px-1.5 py-0.5 rounded flex items-center gap-0.5 ${
                                  up
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-rose-500/15 text-rose-300'
                                }`}
                              >
                                {up ? <TrendingUp className="w-2.5 h-2.5" /> : <TrendingDown className="w-2.5 h-2.5" />}
                                {up ? `+${r.delta}` : r.delta}
                              </span>
                            )}
                            {r.delta === 0 && (
                              <span className="font-mono text-zinc-500">±0</span>
                            )}
                          </div>
                          <div className="flex items-baseline justify-between">
                            <span className="text-xl font-black font-mono text-white">{r.current}</span>
                            {r.best && (
                              <span className="text-[10px] text-zinc-500 font-mono">peak {r.best}</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Activity summary + New / Recent Games */}
                <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.45fr] gap-3">
                  <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-3.5 space-y-2.5 flex flex-col">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      {progression.newGames.length > 0
                        ? `${progression.newGames.length} new game${progression.newGames.length === 1 ? '' : 's'} since last visit`
                        : progression.isFirstVisit
                        ? `Last ${progression.newRecord.games} games`
                        : 'No new games since last visit'}
                    </div>

                    {progression.newRecord.games > 0 ? (
                      <>
                        <div className="flex items-baseline gap-3">
                          <span className="text-lg font-black font-mono text-white">
                            {progression.newRecord.win}W · {progression.newRecord.draw}D · {progression.newRecord.loss}L
                          </span>
                          <span className="text-xs font-mono text-[#9ad163] font-bold">
                            {Math.round(
                              ((progression.newRecord.win + progression.newRecord.draw / 2) /
                                progression.newRecord.games) *
                                100
                            )}
                            %
                          </span>
                        </div>
                        <div className="flex h-1.5 rounded-full overflow-hidden bg-[#262522]">
                          <div
                            className="bg-emerald-500"
                            style={{ width: `${(progression.newRecord.win / progression.newRecord.games) * 100}%` }}
                          />
                          <div
                            className="bg-zinc-500"
                            style={{ width: `${(progression.newRecord.draw / progression.newRecord.games) * 100}%` }}
                          />
                          <div
                            className="bg-rose-500"
                            style={{ width: `${(progression.newRecord.loss / progression.newRecord.games) * 100}%` }}
                          />
                        </div>
                      </>
                    ) : (
                      <p className="text-xs text-zinc-500">No recent standard games found yet.</p>
                    )}

                    {progression.bestWin && (
                      <div className="text-[11px] text-zinc-300 flex items-center gap-1.5 pt-0.5">
                        <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="truncate">
                          Best win: <b>{progression.bestWin.userColor === 'w' ? progression.bestWin.black : progression.bestWin.white}</b>
                          {(progression.bestWin.userColor === 'w' ? progression.bestWin.blackElo : progression.bestWin.whiteElo)
                            ? ` (${progression.bestWin.userColor === 'w' ? progression.bestWin.blackElo : progression.bestWin.whiteElo})`
                            : ''}
                        </span>
                      </div>
                    )}

                    {progression.troubleOpening && (
                      <button
                        onClick={() => onJumpToCourse(progression.troubleOpening!.name)}
                        className="text-left rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-2 text-[11px] text-amber-200 hover:bg-amber-500/15 transition cursor-pointer flex items-center gap-2"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="flex-1 leading-snug">
                          {progression.troubleOpening.losses} recent losses in <b>{progression.troubleOpening.name}</b> — study it
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1 mt-auto">
                      <button
                        onClick={() => setActiveTab('stats')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] text-zinc-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-[#81b64c]" /> Full stats
                      </button>
                      <button
                        onClick={() => setActiveTab('review')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] text-zinc-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <FileSearch className="w-3.5 h-3.5 text-zinc-400" /> Scout someone else
                      </button>
                    </div>
                  </div>

                  {/* Quick-review list of newest games */}
                  <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      <span>{progression.newGames.length > 0 ? 'New games to review' : 'Latest games'}</span>
                      <span className="text-zinc-500">1-click Stockfish review</span>
                    </div>
                    {(progression.newGames.length > 0 ? progression.newGames : progression.recentGames)
                      .slice(0, 4)
                      .map((g) => {
                        const opp = g.userColor === 'w' ? g.black : g.white;
                        const oppElo = g.userColor === 'w' ? g.blackElo : g.whiteElo;
                        const reviewed = analysedIds.has(g.id);
                        const dot =
                          g.result === 'win'
                            ? 'bg-emerald-500'
                            : g.result === 'loss'
                            ? 'bg-rose-500'
                            : 'bg-zinc-500';
                        return (
                          <div
                            key={g.id}
                            className="flex items-center gap-2.5 py-1.5 px-2 rounded-lg bg-[#1e1d1a] border border-white/[0.04]"
                          >
                            <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-bold text-zinc-100 truncate">
                                vs {opp}
                                {oppElo ? <span className="text-zinc-500 font-mono ml-1">({oppElo})</span> : null}
                              </div>
                              <div className="text-[10px] text-zinc-500 truncate">
                                {g.opening ? `${g.opening} · ` : ''}
                                {g.timeClass} · {formatRelativeTime(g.endTime)}
                              </div>
                            </div>
                            <button
                              onClick={() => onReviewGame(g)}
                              className={`shrink-0 px-2.5 py-1 rounded-md text-[10px] font-extrabold cursor-pointer transition ${
                                reviewed
                                  ? 'bg-[#262522] text-zinc-300 hover:bg-[#33312d]'
                                  : g.result === 'loss'
                                  ? 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 border border-rose-500/30'
                                  : 'bg-[#81b64c]/20 text-[#9ad163] hover:bg-[#81b64c]/30'
                              }`}
                            >
                              {reviewed ? 'Re-open' : 'Review'}
                            </button>
                          </div>
                        );
                      })}
                    {progression.recentGames.length === 0 && (
                      <p className="text-xs text-zinc-500 py-2">No recent standard games returned for this account.</p>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-4">
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-5 space-y-2.5">
            <h2 className="text-sm font-bold text-white flex items-center gap-2 mb-1">
              <Sparkles className="w-4 h-4 text-[#81b64c]" /> Your plan for today
            </h2>
            {todaySteps.map((st, i) => {
              const Icon = st.icon;
              const first = i === 0;
              return (
                <button
                  key={st.key}
                  onClick={st.go}
                  className={`w-full rounded-xl flex items-center gap-3 text-left transition cursor-pointer border ${
                    first
                      ? 'p-4 bg-[#81b64c]/[0.08] hover:bg-[#81b64c]/[0.14] border-[#81b64c]/40'
                      : 'p-3 bg-[#252420] hover:bg-[#2d2b26] border-white/[0.05]'
                  }`}
                >
                  <span className={`shrink-0 rounded-xl flex items-center justify-center ${first ? 'w-10 h-10' : 'w-8 h-8'} ${st.tone}`}>
                    <Icon className={first ? 'w-5 h-5' : 'w-4 h-4'} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block font-bold text-white truncate ${first ? 'text-sm' : 'text-xs'}`}>{st.title}</span>
                    <span className="block text-[11px] text-zinc-400 leading-snug line-clamp-2">{st.desc}</span>
                  </span>
                  {first ? (
                    <span className="shrink-0 px-3 py-1.5 rounded-lg bg-[#81b64c] text-[#161512] text-xs font-extrabold">
                      Start
                    </span>
                  ) : (
                    <ArrowRight className="w-4 h-4 text-zinc-500 shrink-0" />
                  )}
                </button>
              );
            })}
            {stats.reviewedCount === 0 && !defaultAccount && (
              <button
                onClick={() => setActiveTab('review')}
                className="w-full text-left text-[11px] text-zinc-400 hover:text-zinc-200 pt-1 cursor-pointer"
              >
                Tip: connect your account above or import any player’s games in{' '}
                <span className="text-[#9ad163] font-semibold">Review</span>.
              </button>
            )}
          </div>

          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-5 flex flex-col gap-5">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[#81b64c]" /> Last 4 weeks
                </h2>
              </div>
              <div className="grid grid-cols-7 gap-1.5">
                {stats.heatmap.map((day) => {
                  const bg =
                    day.count === 0
                      ? 'bg-[#282723]'
                      : day.count <= 2
                      ? 'bg-[#81b64c]/40'
                      : day.count <= 5
                      ? 'bg-[#81b64c]/75'
                      : 'bg-[#81b64c]';
                  return (
                    <div
                      key={day.dateKey}
                      title={`${day.dateKey}: ${day.count} completed drill${day.count === 1 ? '' : 's'}`}
                      className={`aspect-square rounded-md border border-white/[0.04] ${bg}`}
                    />
                  );
                })}
              </div>
            </div>
            <div className="space-y-3">
              {progressRows.map((r) => (
                <div key={r.label}>
                  <div className="flex items-center justify-between text-[11px] mb-1">
                    <span className="text-zinc-300">{r.label}</span>
                    <span className="font-mono text-zinc-400">{r.open ? r.value : `${r.value} / ${r.total}`}</span>
                  </div>
                  {!r.open && (
                    <div className="h-1.5 rounded-full bg-[#2b2a26] overflow-hidden">
                      <div
                        className={`h-full ${r.color}`}
                        style={{ width: `${Math.min(100, (r.value / Math.max(1, r.total)) * 100)}%` }}
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
