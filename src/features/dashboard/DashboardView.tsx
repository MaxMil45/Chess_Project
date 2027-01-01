import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Flag,
  Crosshair,
  FileSearch,
  BookmarkCheck,
  BookOpen,
  Target,
  ArrowRight,
  Calendar,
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
import { CONTENT_COUNTS, PAWN_RACE_CATALOG, SITUATION_CATALOG } from '../../data/catalog';
import { useAppStore, type AccountSite, type DefaultAccount } from '../../store/useAppStore';
import { checkAccount, firstGamesMessage, isFirstVisit, siteName, type FirstGamesResult } from './firstGames';
import type { PlanItem } from '../review/progress';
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
import { buildTodaySteps, localDayNumber, type StepKey } from './todayPlan';

interface DashboardStats {
  situationsSolved: number;
  tiersMastered: number;
  pawnRacesSolved: number;
  openingsSolved: number;
  nemesisDue: number;
  nemesisTotal: number;
  dueTomorrow: number;
  streakDays: number;
  todayDrills: number;
  nextPawnRaceId: string;
  nextPawnRaceTitle: string;
  nextSituationId: string;
  nextSituationTitle: string;
  heatmap: { dateKey: string; count: number }[];
  openingLines: number;
  basicsSolved: number;
  tacticsSolved: number;
  middlegameSolved: number;
  plan: PlanItem | null;
  reviewedCount: number;
}

/**
 * The last numbers shown here, so a returning visitor sees Home at once instead of after the database
 * has been read. They are replaced by the real ones a moment later. Never a source of truth.
 */
const SNAPSHOT_KEY = 'kf-home-snapshot';

function readSnapshot(): DashboardStats | null {
  try {
    const raw = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? 'null') as { day: string; stats: DashboardStats } | null;
    if (!raw || !Array.isArray(raw.stats?.heatmap)) return null;
    return raw.day === getTodayDateKey() ? raw.stats : { ...raw.stats, todayDrills: 0 };
  } catch {
    return null;
  }
}

function writeSnapshot(stats: DashboardStats): void {
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({ day: getTodayDateKey(), stats }));
  } catch {
    /* storage blocked: Home just waits for the database next time */
  }
}

export interface DashboardViewProps {
  onJumpToSituation: (drillId: string) => void;
  onJumpToPawnRace: (puzzleId: string) => void;
  onJumpToProgress: () => void;
  onJumpToNemesis: (tag?: MistakeTag) => void;
  onJumpToCourse: (courseName: string) => void;
  onReviewGame: (game: ImportedGame | 'sample') => void;
  /** Today's session. When there is one it leads, and the usual next steps follow as a list. */
  session?: React.ReactNode;
  practice?: React.ReactNode;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onJumpToSituation,
  onJumpToPawnRace,
  onJumpToProgress,
  onJumpToNemesis,
  onJumpToCourse,
  onReviewGame,
  session,
  practice,
}) => {
  const { setActiveTab, defaultAccount, setDefaultAccount } = useAppStore();
  const [editingAccount, setEditingAccount] = useState(false);
  const [draftSite, setDraftSite] = useState<AccountSite>(() => defaultAccount?.site ?? 'chesscom');
  const [draftUser, setDraftUser] = useState(() => defaultAccount?.username ?? '');
  const [accountError, setAccountError] = useState('');
  const [checking, setChecking] = useState(false);
  const [firstResult, setFirstResult] = useState<{ result: FirstGamesResult; account: DefaultAccount } | null>(null);
  const [progression, setProgression] = useState<ProgressionUpdate | null>(() =>
    defaultAccount ? getCachedProgression(defaultAccount) : null
  );
  const [progLoading, setProgLoading] = useState(false);
  const [progError, setProgError] = useState('');
  const [replyDue, setReplyDue] = useState<DueSummary>({ total: 0, top: null });
  const [analysedIds, setAnalysedIds] = useState<Set<string>>(() => new Set());
  const abortRef = useRef<AbortController | null>(null);
  const [snapshot] = useState(readSnapshot);
  const [loaded, setLoaded] = useState(snapshot !== null);
  const [stats, setStats] = useState<DashboardStats>(() => snapshot ?? {
    situationsSolved: 0,
    tiersMastered: 0,
    pawnRacesSolved: 0,
    openingsSolved: 0,
    nemesisDue: 0,
    nemesisTotal: 0,
    dueTomorrow: 0,
    streakDays: 0,
    todayDrills: 0,
    nextPawnRaceId: PAWN_RACE_CATALOG[0].id,
    nextPawnRaceTitle: PAWN_RACE_CATALOG[0].title,
    nextSituationId: SITUATION_CATALOG[0].id,
    nextSituationTitle: SITUATION_CATALOG[0].title,
    heatmap: [],
    openingLines: 0,
    basicsSolved: 0,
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
      const endOfTomorrow = new Date();
      endOfTomorrow.setDate(endOfTomorrow.getDate() + 1);
      endOfTomorrow.setHours(23, 59, 59, 999);
      const dueTomorrow = await db.nemesisCards.where('dueAt').between(now, endOfTomorrow.getTime(), false, true).count();

      const sit = prog.filter((p) => p.module === 'situations');
      const prSolvedIds = new Set(
        prog.filter((p) => p.module === 'pawn-races' && p.solves > 0).map((p) => p.drillId)
      );
      const sitMasteredIds = new Set(
        sit.filter((s) => s.completedTiers.length >= 2).map((s) => s.drillId)
      );
      const op = prog.filter((p) => p.module === 'openings' && p.solves > 0);
      const bas = prog.filter((p) => p.module === 'basics' && p.solves > 0);
      const tac = prog.filter((p) => p.module === 'tactics' && p.solves > 0);
      const mid = prog.filter((p) => p.module === 'middlegame' && p.solves > 0);
      const nextPr =
        PAWN_RACE_CATALOG.find((p) => !prSolvedIds.has(p.id)) || PAWN_RACE_CATALOG[0];
      const nextSit =
        SITUATION_CATALOG.find((s) => !sitMasteredIds.has(s.id)) || SITUATION_CATALOG[0];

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
      // The plan only exists once games were reviewed, so a new visitor never downloads it.
      const plan = recentReviewed.length > 0 ? (await import('../review/progress')).buildPlan(recentReviewed)[0] ?? null : null;

      const next: DashboardStats = {
        situationsSolved: sit.filter((s) => s.solves > 0).length,
        tiersMastered: sit.reduce((acc, s) => acc + s.completedTiers.length, 0),
        pawnRacesSolved: prSolvedIds.size,
        openingsSolved: op.length,
        nemesisDue,
        nemesisTotal,
        dueTomorrow,
        streakDays,
        todayDrills: actMap.get(todayKey) ?? 0,
        nextPawnRaceId: nextPr.id,
        nextPawnRaceTitle: nextPr.title,
        nextSituationId: nextSit.id,
        nextSituationTitle: nextSit.title,
        heatmap,
        openingLines: op.length,
        basicsSolved: bas.length,
        tacticsSolved: tac.length,
        middlegameSolved: mid.length,
        plan,
        reviewedCount,
      };
      setStats(next);
      writeSnapshot(next);
      setAnalysedIds(new Set(reviewedIds as string[]));
      setLoaded(true);
    })().catch((err) => {
      console.error('Could not read saved progress:', err);
      setLoaded(true);
    });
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
      if (abortRef.current !== ac || ac.signal.aborted) return;
      setProgression(data);
    } catch (e) {
      if ((e as Error).name === 'AbortError' || abortRef.current !== ac) return;
      setProgError((e as Error).message || 'Could not reach chess server right now.');
    } finally {
      if (abortRef.current === ac) setProgLoading(false);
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

  /** First visit: keep the name only once it is known to have games, or when the player asks to. */
  const findMyGames = async (site: AccountSite = draftSite) => {
    const candidate = { site, username: draftUser.trim() };
    setDraftSite(site);
    if (!isValidAccount(candidate)) {
      setAccountError(`Enter a valid ${siteName(site)} username.`);
      return;
    }
    setAccountError('');
    setFirstResult(null);
    setChecking(true);
    try {
      const result = await checkAccount(candidate);
      if (result.kind === 'ok' || result.kind === 'few') setDefaultAccount(candidate);
      else setFirstResult({ result, account: candidate });
    } catch {
      /* stopped */
    } finally {
      setChecking(false);
    }
  };

  const latestUnreviewedLoss = progression
    ? (progression.newGames.length > 0 ? progression.newGames : progression.recentGames).find(
        (g) => g.result === 'loss' && !analysedIds.has(g.id)
      )
    : undefined;

  const steps = buildTodaySteps({
    loss: latestUnreviewedLoss && {
      opponent: latestUnreviewedLoss.userColor === 'w' ? latestUnreviewedLoss.black : latestUnreviewedLoss.white,
      opening: latestUnreviewedLoss.opening,
    },
    mistakesDue: stats.nemesisDue,
    openingsDue: replyDue.top ? replyDue.total : 0,
    openingDeck: replyDue.top?.deck.name,
    plan: stats.plan,
    basicsDone: stats.basicsSolved,
    basicsTotal: CONTENT_COUNTS.basics,
    nextRace: stats.nextPawnRaceTitle,
    nextSituation: stats.nextSituationTitle,
    dayNumber: localDayNumber(),
  });
  const [heroStep, ...otherSteps] = steps.slice(0, 4);

  const ICON: Record<StepKey, LucideIcon> = {
    'latest-loss': FileSearch,
    mistakes: BookmarkCheck,
    'openings-due': GraduationCap,
    plan: Target,
    basics: GraduationCap,
    tactics: Zap,
    race: Flag,
    situation: Swords,
    middlegame: Compass,
    learn: BookOpen,
    vision: Crosshair,
  };

  const startStep = (key: StepKey) => {
    switch (key) {
      case 'latest-loss':
        if (latestUnreviewedLoss) onReviewGame(latestUnreviewedLoss);
        return;
      case 'mistakes':
        return onJumpToNemesis();
      case 'openings-due':
        if (replyDue.top) setPendingReplyLaunch({ deck: replyDue.top.deck, mode: 'review' });
        return setActiveTab('openings');
      case 'plan': {
        const primary = stats.plan?.actions[0];
        if (primary?.kind === 'course') onJumpToCourse(primary.courseName);
        else if (primary?.kind === 'puzzles' && stats.nemesisTotal > 0) {
          onJumpToNemesis(primary.tags?.length === 1 ? primary.tags[0] : undefined);
        } else if (primary?.kind === 'tab') setActiveTab(primary.tab);
        else onJumpToProgress();
        return;
      }
      case 'race':
        return onJumpToPawnRace(stats.nextPawnRaceId);
      case 'situation':
        return onJumpToSituation(stats.nextSituationId);
      case 'learn':
        return setActiveTab('openings');
      default:
        return setActiveTab(key);
    }
  };

  const firstVisit =
    loaded &&
    isFirstVisit({
      hasAccount: !!defaultAccount,
      mistakes: stats.nemesisTotal,
      reviewed: stats.reviewedCount,
      openingsDue: replyDue.total,
      activeDays: stats.heatmap.filter((d) => d.count > 0).length,
      solved: stats.basicsSolved + stats.tiersMastered + stats.pawnRacesSolved + stats.openingLines + stats.tacticsSolved + stats.middlegameSolved,
    });

  const progressRows = [
    { label: 'Beginner guide', value: stats.basicsSolved, total: CONTENT_COUNTS.basics, color: 'bg-emerald-500' },
    { label: 'Middlegame lessons', value: stats.middlegameSolved, total: CONTENT_COUNTS.middlegame, color: 'bg-[#81b64c]' },
    { label: 'Tactics & mates solved', value: stats.tacticsSolved, total: CONTENT_COUNTS.tactics, color: 'bg-amber-400' },
    { label: 'Situation tiers', value: stats.tiersMastered, total: SITUATION_CATALOG.length * 4, color: 'bg-emerald-400' },
    { label: 'Pawn races solved', value: stats.pawnRacesSolved, total: PAWN_RACE_CATALOG.length, color: 'bg-sky-400' },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-3.5 sm:p-6 lg:p-10">
      <div className="max-w-4xl mx-auto space-y-6 sm:space-y-8">
        <BackupReminder hasData={stats.reviewedCount > 0 || stats.nemesisTotal > 0} />
        {practice}
        {firstVisit ? (
          <section aria-labelledby="start-title" className="space-y-3">
            <div className="rounded-2xl p-4 sm:p-6 bg-[#81b64c]/[0.12] border border-[#81b64c]/50 space-y-3">
              <div>
                <h1 id="start-title" className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight text-balance">
                  Train on the mistakes from your own games
                </h1>
                <p className="mt-1.5 text-sm text-zinc-200">
                  Enter your Chess.com or Lichess username. Your recent games become a 10-minute session, made from the moves you missed. Only public games are read, and you never log in.
                </p>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void findMyGames();
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <div className="flex rounded-lg bg-[#161512] p-0.5 border border-white/[0.08]">
                  {(['chesscom', 'lichess'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={draftSite === s}
                      onClick={() => setDraftSite(s)}
                      className={`px-3 py-2 rounded-md text-sm font-bold cursor-pointer transition ${
                        draftSite === s ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {siteName(s)}
                    </button>
                  ))}
                </div>
                <input
                  value={draftUser}
                  onChange={(e) => setDraftUser(e.target.value)}
                  aria-label={`Your ${siteName(draftSite)} username`}
                  placeholder={`Your ${siteName(draftSite)} username`}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="username"
                  className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[200px] rounded-xl bg-[#161512] border border-white/10 px-3 py-2.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
                />
                <button
                  type="submit"
                  disabled={checking}
                  className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-60 text-[#161512] text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                >
                  {checking ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <ArrowRight className="w-4 h-4" aria-hidden="true" />}
                  {checking ? 'Looking for your games…' : 'Find my games'}
                </button>
              </form>
              <button
                type="button"
                onClick={() => onReviewGame('sample')}
                className="text-sm font-bold text-[#a3d160] hover:underline cursor-pointer py-1"
              >
                Try a sample review
              </button>
              <div aria-live="polite">
                {accountError && <p className="text-sm text-rose-300">{accountError}</p>}
                {firstResult && (
                  <div className="rounded-xl bg-[#161512] border border-amber-300/25 px-3.5 py-3 space-y-2.5">
                    <p className="text-sm text-amber-100 flex gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>{firstGamesMessage(firstResult.result, firstResult.account)}</span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {firstResult.result.kind === 'not-found' && (
                        <button
                          type="button"
                          onClick={() => void findMyGames(firstResult.account.site === 'lichess' ? 'chesscom' : 'lichess')}
                          className="px-3 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold cursor-pointer"
                        >
                          Look on {firstResult.account.site === 'lichess' ? 'Chess.com' : 'Lichess'} instead
                        </button>
                      )}
                      {(firstResult.result.kind === 'offline' || firstResult.result.kind === 'error') && (
                        <button
                          type="button"
                          onClick={() => void findMyGames(firstResult.account.site)}
                          className="px-3 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-[#81b64c]" aria-hidden="true" /> Try again
                        </button>
                      )}
                      {firstResult.result.kind === 'none' && (
                        <button
                          type="button"
                          onClick={() => setDefaultAccount(firstResult.account)}
                          className="px-3 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold cursor-pointer"
                        >
                          Keep this name for when I have played
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
            <h2 className="text-sm font-bold text-zinc-300 pt-2">No account, or want something else first?</h2>
            <div className="grid gap-2.5 md:grid-cols-3">
              {(
                [
                  { tab: 'basics', icon: GraduationCap, title: 'I’m new to chess', text: 'Learn how each piece moves by moving it. The first lesson takes about two minutes.' },
                  { tab: 'tactics', icon: Zap, title: 'I know the rules', text: 'Solve puzzles that adjust to your level as you go.' },
                  { tab: 'review', icon: FileSearch, title: 'I just lost a game', text: 'Load it from Chess.com, Lichess or a PGN and see where it turned.' },
                ] as const
              ).map(({ tab, icon: Icon, title, text }) => (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  className="text-left rounded-2xl p-4 sm:p-5 flex md:flex-col gap-4 cursor-pointer transition border bg-[#1e1d1a] hover:bg-[#262522] border-white/[0.08]"
                >
                  <Icon className="w-7 h-7 text-[#9ad163] shrink-0" aria-hidden="true" />
                  <span>
                    <span className="block text-base font-extrabold text-white">{title}</span>
                    <span className="block text-[13px] text-zinc-300 leading-relaxed mt-1">{text}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : (
          <>
            <div className="flex items-end justify-between gap-3">
              <div>
                <h1 className="text-2xl font-extrabold text-white tracking-tight">Today</h1>
                <p className="mt-1 text-[13px] text-zinc-300">
                  {stats.todayDrills > 0
                    ? `${stats.todayDrills} exercise${stats.todayDrills === 1 ? '' : 's'} done today.`
                    : stats.streakDays > 0
                    ? `One exercise today makes it ${stats.streakDays + 1} days in a row.`
                    : 'One exercise is enough to start a streak.'}
                  {stats.dueTomorrow > 0 &&
                    ` ${stats.dueTomorrow} mistake${stats.dueTomorrow === 1 ? ' comes' : 's come'} back by tomorrow.`}
                </p>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-2xl leading-none font-black font-mono text-amber-300">{stats.streakDays}</div>
                <div className="text-xs text-zinc-400 mt-1">day streak</div>
              </div>
            </div>

            {session}

            <section aria-label="What to do next" className={loaded ? '' : 'invisible'}>
              {!session && (() => {
                const Icon = ICON[heroStep.key];
                return (
                  <button
                    onClick={() => startStep(heroStep.key)}
                    className="w-full text-left rounded-2xl p-4 sm:p-6 bg-[#81b64c]/[0.12] hover:bg-[#81b64c]/[0.17] border border-[#81b64c]/50 flex flex-col sm:flex-row sm:items-center gap-4 cursor-pointer transition"
                  >
                    <Icon className="hidden sm:block w-10 h-10 text-[#9ad163] shrink-0" aria-hidden="true" />
                    <span className="flex-1 min-w-0">
                      <span className="block text-lg sm:text-xl font-extrabold text-white text-balance">{heroStep.title}</span>
                      <span className="block text-sm text-zinc-200 leading-relaxed mt-1">{heroStep.why}</span>
                    </span>
                    <span className="shrink-0 px-5 py-3 rounded-xl bg-[#81b64c] text-[#161512] text-sm font-extrabold flex items-center justify-center gap-2">
                      Start, about {heroStep.minutes} min <ArrowRight className="w-4 h-4" aria-hidden="true" />
                    </span>
                  </button>
                );
              })()}
              <h2 className={`text-sm font-bold text-zinc-300 mb-1 ${session ? '' : 'mt-5'}`}>{session ? 'Or practise something else' : 'After that'}</h2>
              <ul className="divide-y divide-white/[0.07]">
                {(session ? steps.slice(0, 4) : otherSteps).map((st) => {
                  const Icon = ICON[st.key];
                  return (
                    <li key={st.key}>
                      <button
                        onClick={() => startStep(st.key)}
                        className="w-full py-3 flex items-center gap-3.5 text-left cursor-pointer group"
                      >
                        <Icon className="w-5 h-5 text-zinc-300 group-hover:text-[#9ad163] shrink-0" aria-hidden="true" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-white group-hover:text-[#9ad163]">{st.title}</span>
                          <span className="block text-[13px] text-zinc-400 leading-snug">{st.why}</span>
                        </span>
                        <span className="text-xs text-zinc-400 shrink-0">{st.minutes} min</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}

        {/* Personal Account Progression Hub */}
        {firstVisit ? null : !defaultAccount || editingAccount ? (
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 sm:p-5 space-y-3">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-[#81b64c]" />
                  {defaultAccount ? 'Change your chess account' : 'Play on Chess.com or Lichess? (optional)'}
                </h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Add your username to get a daily session made from your own games, and to review losses in one tap. Only public games are read, and you never log in.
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
                className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[200px] rounded-xl bg-[#161512] border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
              />
              <button
                type="submit"
                className="w-full sm:w-auto px-4 py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-extrabold cursor-pointer"
              >
                Add username
              </button>
            </form>
            {accountError && <p className="text-xs text-rose-400">{accountError}</p>}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 sm:p-5 space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <UserCheck className="w-4 h-4 text-[#81b64c]" />
                  <h2 className="text-sm font-extrabold text-white">@{defaultAccount.username}</h2>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-white/[0.06] text-zinc-300">
                    {defaultAccount.site === 'lichess' ? 'Lichess' : 'Chess.com'}
                  </span>
                  {progression && (
                    <span className="text-xs text-zinc-400">{progression.sinceLabel}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void loadProgression(true)}
                  disabled={progLoading}
                  title="Check for new games & ratings"
                  className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] disabled:opacity-50 text-zinc-200 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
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
                  className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] text-zinc-400 hover:text-zinc-200 text-xs font-semibold cursor-pointer"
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
                      return (
                        <div
                          key={r.key}
                          className="rounded-xl bg-[#161512] border border-white/[0.06] p-3 flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-400">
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
                              <span className="text-[11px] text-zinc-500 font-mono">peak {r.best}</span>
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
                    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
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
                      <div className="text-xs text-zinc-300 flex items-center gap-1.5 pt-0.5">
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
                        className="text-left rounded-lg bg-amber-500/10 border border-amber-500/25 px-2.5 py-2 text-xs text-amber-200 hover:bg-amber-500/15 transition cursor-pointer flex items-center gap-2"
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="flex-1 leading-snug">
                          {progression.troubleOpening.losses} recent losses in <b>{progression.troubleOpening.name}</b>. Study it
                        </span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1 mt-auto">
                      <button
                        onClick={() => setActiveTab('stats')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] text-zinc-200 text-xs font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5 text-[#81b64c]" /> Full stats
                      </button>
                      <button
                        onClick={() => setActiveTab('review')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#312f2b] text-zinc-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                      >
                        <FileSearch className="w-3.5 h-3.5 text-zinc-400" /> Scout someone else
                      </button>
                    </div>
                  </div>

                  {/* Quick-review list of newest games */}
                  <div className="rounded-xl bg-[#161512] border border-white/[0.06] p-3.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      <span>{progression.newGames.length > 0 ? 'New games to review' : 'Latest games'}</span>
                      <span className="text-zinc-500"></span>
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
                              <div className="text-[11px] text-zinc-500 truncate">
                                {g.opening ? `${g.opening} · ` : ''}
                                {g.timeClass} · {formatRelativeTime(g.endTime)}
                              </div>
                            </div>
                            <button
                              onClick={() => onReviewGame(g)}
                              className={`shrink-0 px-2.5 py-1 rounded-md text-[11px] font-extrabold cursor-pointer transition ${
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

        {!firstVisit && (
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 sm:p-5 grid md:grid-cols-2 gap-6">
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
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-zinc-300">{r.label}</span>
                    <span className="font-mono text-zinc-400">{r.value} / {r.total}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#2b2a26] overflow-hidden">
                    <div
                      className={`h-full ${r.color}`}
                      style={{ width: `${Math.min(100, (r.value / Math.max(1, r.total)) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
