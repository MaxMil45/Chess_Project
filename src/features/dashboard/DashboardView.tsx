import React, { useEffect, useMemo, useState } from 'react';
import {
  Swords,
  Flag,
  BookOpen,
  Crosshair,
  FileSearch,
  Flame,
  Cpu,
  ArrowRight,
  Calendar,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { computeCurrentStreak, db, getTodayDateKey } from '../../db/database';
import { SITUATION_DRILLS } from '../../data/situations';
import { PAWN_RACE_PUZZLES } from '../../data/pawnRaces';
import { STARTER_REPERTOIRES } from '../../data/openings';
import { useAppStore } from '../../store/useAppStore';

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
}

interface DashboardViewProps {
  onJumpToSituation: (drillId: string) => void;
  onJumpToPawnRace: (puzzleId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onJumpToSituation,
  onJumpToPawnRace,
}) => {
  const { setActiveTab, engineReady } = useAppStore();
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
  });

  useEffect(() => {
    (async () => {
      const [prog, nemesis, activityRows, streakDays] = await Promise.all([
        db.drillProgress.toArray(),
        db.nemesisCards.toArray(),
        db.activityLog.toArray(),
        computeCurrentStreak(),
      ]);

      const sit = prog.filter((p) => p.module === 'situations');
      const prSolvedIds = new Set(
        prog.filter((p) => p.module === 'pawn-races' && p.solves > 0).map((p) => p.drillId)
      );
      const sitMasteredIds = new Set(
        sit.filter((s) => s.completedTiers.length >= 2).map((s) => s.drillId)
      );
      const op = prog.filter((p) => p.module === 'openings' && p.solves > 0);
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
      });
    })();
  }, []);

  const totalOpenings = useMemo(
    () => STARTER_REPERTOIRES.reduce((a, r) => a + r.lines.length, 0),
    []
  );

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-6 lg:p-10">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Hero Header */}
        <div className="rounded-2xl bg-gradient-to-br from-[#23221e] to-[#1b1a17] border border-white/[0.08] p-6 lg:p-7 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#81b64c]/15 border border-[#81b64c]/30 text-[#9ad163] text-[11px] font-bold mb-3">
              <Cpu className="w-3.5 h-3.5" />
              {engineReady
                ? 'Stockfish 19 WASM Local • Zero AI • $0 Forever'
                : 'Booting Stockfish 19 WASM locally...'}
            </div>
            <h1 className="text-2xl lg:text-3xl font-extrabold text-white tracking-tight">
              KnightForge Chess Lab
            </h1>
            <p className="mt-1.5 text-sm text-zinc-400 max-w-xl leading-relaxed">
              Your personal zero-subscription chess dojo. Train visualization before moving,
              punish club opening deviations, review games locally, and crush your own recurring
              blunders.
            </p>
          </div>

          {/* Streak & Today Pill */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="px-4 py-3 rounded-xl bg-[#181714] border border-white/[0.07] text-center min-w-[92px]">
              <div className="text-xl font-black font-mono text-amber-400">
                {stats.streakDays}d
              </div>
              <div className="text-[10px] uppercase font-bold text-zinc-400">Streak</div>
            </div>
            <div className="px-4 py-3 rounded-xl bg-[#181714] border border-white/[0.07] text-center min-w-[92px]">
              <div className="text-xl font-black font-mono text-[#9ad163]">
                {stats.todayDrills}
              </div>
              <div className="text-[10px] uppercase font-bold text-zinc-400">Today</div>
            </div>
          </div>
        </div>

        {/* Guided Daily Workout + 28-Day Consistency Heatmap */}
        <div className="grid grid-cols-1 lg:grid-cols-[1.5fr_1fr] gap-4">
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#81b64c]" /> Today’s 10-Minute Training Circuit
              </h2>
              <span className="text-[10px] font-mono text-zinc-400">4 high-impact steps</span>
            </div>

            <div className="space-y-2">
              <button
                onClick={() => setActiveTab('vision')}
                className="w-full p-2.5 rounded-xl bg-[#252420] hover:bg-[#2d2b26] border border-white/[0.05] flex items-center justify-between text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-lg bg-sky-500/20 text-sky-300 text-xs font-black flex items-center justify-center">
                    1
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">Warmup: Vision Speed Gym</div>
                    <div className="text-[11px] text-zinc-400">
                      45s Rule-of-the-Square Flash or Hanging Piece Sniper
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-400" />
              </button>

              <button
                onClick={() => onJumpToPawnRace(stats.nextPawnRaceId)}
                className="w-full p-2.5 rounded-xl bg-[#252420] hover:bg-[#2d2b26] border border-white/[0.05] flex items-center justify-between text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-lg bg-emerald-500/20 text-emerald-300 text-xs font-black flex items-center justify-center">
                    2
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">
                      Calculation: {stats.nextPawnRaceTitle}
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Use Calculation Lock-In before unlocking the board
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-400" />
              </button>

              <button
                onClick={() => setActiveTab('openings')}
                className="w-full p-2.5 rounded-xl bg-[#252420] hover:bg-[#2d2b26] border border-white/[0.05] flex items-center justify-between text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-lg bg-amber-500/20 text-amber-300 text-xs font-black flex items-center justify-center">
                    3
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">
                      Opening Traps: Punish-the-Deviation Gauntlet
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      Refute an amateur sideline and prove it vs Stockfish
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-400" />
              </button>

              <button
                onClick={() =>
                  stats.nemesisDue > 0
                    ? setActiveTab('nemesis')
                    : onJumpToSituation(stats.nextSituationId)
                }
                className="w-full p-2.5 rounded-xl bg-[#252420] hover:bg-[#2d2b26] border border-white/[0.05] flex items-center justify-between text-left transition cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <span className="w-6 h-6 rounded-lg bg-rose-500/20 text-rose-300 text-xs font-black flex items-center justify-center">
                    4
                  </span>
                  <div>
                    <div className="text-xs font-bold text-white">
                      {stats.nemesisDue > 0
                        ? `Blunder Repair: Clear ${stats.nemesisDue} Due Nemesis Card${
                            stats.nemesisDue === 1 ? '' : 's'
                          }`
                        : `Sparring: ${stats.nextSituationTitle}`}
                    </div>
                    <div className="text-[11px] text-zinc-400">
                      {stats.nemesisDue > 0
                        ? 'Eliminate mistakes auto-captured from your real drills'
                        : 'Beat the next Mastery Tier on the Escalating Pressure Ladder'}
                    </div>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-zinc-400" />
              </button>
            </div>
          </div>

          {/* 28-Day Activity Heatmap */}
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[#81b64c]" /> 28-Day Consistency
                </h2>
                <span className="text-[10px] text-zinc-400">Last 4 weeks</span>
              </div>
              <div className="grid grid-cols-7 gap-2">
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
                      title={`${day.dateKey}: ${day.count} completed drill${
                        day.count === 1 ? '' : 's'
                      }`}
                      className={`aspect-square rounded-md border border-white/[0.04] ${bg}`}
                    />
                  );
                })}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11px] text-zinc-400">
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#81b64c]" />
                {stats.tiersMastered} situation tiers mastered
              </span>
              <span className="font-mono text-zinc-300">
                {stats.pawnRacesSolved}/{PAWN_RACE_PUZZLES.length} races
              </span>
            </div>
          </div>
        </div>

        {/* 6 Training Module Launch Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {[
            {
              tab: 'situations' as const,
              title: 'Situational Sparring',
              stat: `${stats.tiersMastered} / ${SITUATION_DRILLS.length * 4} tiers`,
              desc: '20 endgame & middlegame themes + Custom FENs + Practical Swindler & 30s Clutch.',
              icon: Swords,
              accent: 'text-emerald-400 bg-emerald-500/15 border-emerald-500/30',
            },
            {
              tab: 'pawn-races' as const,
              title: 'Pawn Race Lab',
              stat: `${stats.pawnRacesSolved} / ${PAWN_RACE_PUZZLES.length} + ∞`,
              desc: 'Calculation Lock-In, Rule of the Square SVG overlays, & infinite verified generator.',
              icon: Flag,
              accent: 'text-sky-400 bg-sky-500/15 border-sky-500/30',
            },
            {
              tab: 'openings' as const,
              title: 'Openings & Traps',
              stat: `${stats.openingsSolved} / ${totalOpenings} lines`,
              desc: '8 White/Black repertoires, PGN importer, SM-2 scheduling, & Deviation Gauntlet.',
              icon: BookOpen,
              accent: 'text-amber-400 bg-amber-500/15 border-amber-500/30',
            },
            {
              tab: 'vision' as const,
              title: 'Vision Speed Gym',
              stat: '3 Blitz Drills',
              desc: 'Rule-of-the-Square Flash, Hanging Piece Sniper, and Blind Coordinate Sprint.',
              icon: Crosshair,
              accent: 'text-violet-400 bg-violet-500/15 border-violet-500/30',
            },
            {
              tab: 'review' as const,
              title: 'Free Game Review',
              stat: 'Unlimited • $0',
              desc: 'Scan any Chess.com/Lichess PGN with Stockfish 19 + interactive What-If MultiPV sandbox.',
              icon: FileSearch,
              accent: 'text-[#9ad163] bg-[#81b64c]/15 border-[#81b64c]/30',
            },
            {
              tab: 'nemesis' as const,
              title: 'Nemesis Deck',
              stat: `${stats.nemesisDue} due / ${stats.nemesisTotal}`,
              desc: 'Auto-captured spaced repetition deck of every ≥12% blunder across all modes.',
              icon: Flame,
              accent: 'text-rose-400 bg-rose-500/15 border-rose-500/30',
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.tab}
                onClick={() => setActiveTab(card.tab)}
                className="text-left p-4 rounded-2xl bg-[#1f1e1a] hover:bg-[#262520] border border-white/[0.07] hover:border-white/20 transition group cursor-pointer"
              >
                <div className="flex items-center justify-between mb-3">
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center ${card.accent}`}
                  >
                    <Icon className="w-4.5 h-4.5" />
                  </div>
                  <span className="text-[11px] font-mono text-zinc-400">{card.stat}</span>
                </div>
                <h3 className="text-sm font-bold text-white group-hover:text-[#9ad163] transition">
                  {card.title}
                </h3>
                <p className="mt-1 text-xs text-zinc-400 leading-relaxed">{card.desc}</p>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
