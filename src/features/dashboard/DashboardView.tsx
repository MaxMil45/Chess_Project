import React, { useEffect, useState } from 'react';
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
  type LucideIcon,
} from 'lucide-react';
import { computeCurrentStreak, db, getTodayDateKey } from '../../db/database';
import { SITUATION_DRILLS } from '../../data/situations';
import { PAWN_RACE_PUZZLES } from '../../data/pawnRaces';
import { TACTIC_PUZZLES } from '../../data/tactics';
import { useAppStore } from '../../store/useAppStore';
import { buildPlan, type PlanItem } from '../review/progress';
import type { MistakeTag } from '../../types/chess';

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
  plan: PlanItem | null;
  reviewedCount: number;
}

interface DashboardViewProps {
  onJumpToSituation: (drillId: string) => void;
  onJumpToPawnRace: (puzzleId: string) => void;
  onJumpToProgress: () => void;
  onJumpToNemesis: (tag?: MistakeTag) => void;
  onJumpToCourse: (courseName: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onJumpToSituation,
  onJumpToPawnRace,
  onJumpToProgress,
  onJumpToNemesis,
  onJumpToCourse,
}) => {
  const { setActiveTab } = useAppStore();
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
    plan: null,
    reviewedCount: 0,
  });

  useEffect(() => {
    (async () => {
      const [prog, nemesis, activityRows, streakDays, reviewed] = await Promise.all([
        db.drillProgress.toArray(),
        db.nemesisCards.toArray(),
        db.activityLog.toArray(),
        computeCurrentStreak(),
        db.reviewedGames.toArray(),
      ]);

      const sit = prog.filter((p) => p.module === 'situations');
      const prSolvedIds = new Set(
        prog.filter((p) => p.module === 'pawn-races' && p.solves > 0).map((p) => p.drillId)
      );
      const sitMasteredIds = new Set(
        sit.filter((s) => s.completedTiers.length >= 2).map((s) => s.drillId)
      );
      const op = prog.filter((p) => p.module === 'openings' && p.solves > 0);
      const tac = prog.filter((p) => p.module === 'tactics' && p.solves > 0);
      const now = Date.now();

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
        nemesisDue: nemesis.filter((n) => n.dueAt <= now).length,
        nemesisTotal: nemesis.length,
        streakDays,
        todayDrills: actMap.get(todayKey) ?? 0,
        nextPawnRaceId: nextPr.id,
        nextPawnRaceTitle: nextPr.title,
        nextSituationId: nextSit.id,
        nextSituationTitle: nextSit.title,
        heatmap,
        openingLines: op.length,
        tacticsSolved: tac.length,
        plan: buildPlan(reviewed)[0] ?? null,
        reviewedCount: reviewed.length,
      });
    })();
  }, []);

  interface Step {
    key: string;
    icon: LucideIcon;
    tone: string;
    title: string;
    desc: string;
    go: () => void;
  }

  const steps: Step[] = [];
  if (stats.nemesisDue > 0)
    steps.push({
      key: 'nemesis',
      icon: Flame,
      tone: 'bg-rose-500/20 text-rose-300',
      title: `Repair ${stats.nemesisDue} due mistake${stats.nemesisDue === 1 ? '' : 's'}`,
      desc: 'Positions where you went wrong before, back for another try.',
      go: () => setActiveTab('nemesis'),
    });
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
    { label: 'Tactics & mates solved', value: stats.tacticsSolved, total: TACTIC_PUZZLES.length, color: 'bg-amber-400' },
    { label: 'Situation tiers', value: stats.tiersMastered, total: SITUATION_DRILLS.length * 4, color: 'bg-emerald-400' },
    { label: 'Pawn races solved', value: stats.pawnRacesSolved, total: PAWN_RACE_PUZZLES.length, color: 'bg-sky-400' },
    { label: 'Opening lines drilled', value: stats.openingLines, total: Math.max(stats.openingLines, 1), color: 'bg-violet-400', open: true },
  ];

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-6 lg:p-10">
      <div className="max-w-5xl mx-auto space-y-5">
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
            {stats.reviewedCount === 0 && (
              <button
                onClick={() => setActiveTab('review')}
                className="w-full text-left text-[11px] text-zinc-400 hover:text-zinc-200 pt-1 cursor-pointer"
              >
                Tip: import your Chess.com games in <span className="text-[#9ad163] font-semibold">Review</span> and this
                plan will be built from the mistakes you actually make.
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
