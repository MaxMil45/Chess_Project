import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SidebarNav } from './components/layout/SidebarNav';
import { useAppStore } from './store/useAppStore';
import { stockfishEngine } from './engine/stockfishController';
import { db } from './db/database';
import { DashboardView } from './features/dashboard/DashboardView';
import type { MistakeTag } from './types/chess';

const SituationsView = lazy(() =>
  import('./features/situations/SituationsView').then((m) => ({ default: m.SituationsView }))
);
const TacticsView = lazy(() =>
  import('./features/tactics/TacticsView').then((m) => ({ default: m.TacticsView }))
);
const PawnRacesView = lazy(() =>
  import('./features/pawn-races/PawnRacesView').then((m) => ({ default: m.PawnRacesView }))
);
const OpeningsHub = lazy(() =>
  import('./features/openings/OpeningsHub').then((m) => ({ default: m.OpeningsHub }))
);
const VisionGymView = lazy(() =>
  import('./features/vision/VisionGymView').then((m) => ({ default: m.VisionGymView }))
);
const GameReviewView = lazy(() =>
  import('./features/review/GameReviewView').then((m) => ({ default: m.GameReviewView }))
);
const StatsView = lazy(() =>
  import('./features/stats/StatsView').then((m) => ({ default: m.StatsView }))
);
const NemesisView = lazy(() =>
  import('./features/nemesis/NemesisView').then((m) => ({ default: m.NemesisView }))
);
const SettingsView = lazy(() =>
  import('./features/settings/SettingsView').then((m) => ({ default: m.SettingsView }))
);

const ViewFallback: React.FC = () => (
  <div className="h-full w-full flex items-center justify-center">
    <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
  </div>
);

export const App: React.FC = () => {
  const { activeTab, setActiveTab, setEngineReady, setNemesisDueCount } = useAppStore();
  const [jumpSituationId, setJumpSituationId] = useState<string | null>(null);
  const [jumpPawnRaceId, setJumpPawnRaceId] = useState<string | null>(null);
  const [jumpOpening, setJumpOpening] = useState<{ repId: string; lineId: string } | null>(null);
  const [jumpCourse, setJumpCourse] = useState<{ name: string; nonce: number } | null>(null);
  const [jumpNemesis, setJumpNemesis] = useState<{ tag: MistakeTag | null; nonce: number } | null>(null);
  const [jumpReviewPane, setJumpReviewPane] = useState<{ pane: 'game' | 'progress'; nonce: number } | null>(null);

  const refreshNemesisCount = useCallback(async () => {
    const now = Date.now();
    const due = await db.nemesisCards.where('dueAt').belowOrEqual(now).count();
    setNemesisDueCount(due);
  }, [setNemesisDueCount]);

  useEffect(() => {
    stockfishEngine
      .init()
      .then(() => setEngineReady(true))
      .catch((err) => {
        console.error('Failed to boot local Stockfish 19 WASM:', err);
      });
    refreshNemesisCount();

    const prefetch = () => {
      void import('./features/situations/SituationsView');
      void import('./features/tactics/TacticsView');
      void import('./features/pawn-races/PawnRacesView');
      void import('./features/openings/OpeningsHub');
      void import('./features/vision/VisionGymView');
      void import('./features/review/GameReviewView');
      void import('./features/stats/StatsView');
      void import('./features/nemesis/NemesisView');
      void import('./features/settings/SettingsView');
    };
    const hasIdle = typeof window.requestIdleCallback === 'function';
    const idleId = hasIdle
      ? window.requestIdleCallback(prefetch, { timeout: 3000 })
      : window.setTimeout(prefetch, 1500);
    return () => {
      if (hasIdle) window.cancelIdleCallback(idleId);
      else window.clearTimeout(idleId);
    };
  }, [setEngineReady, refreshNemesisCount]);

  const handleJumpToSituation = (drillId: string) => {
    setJumpSituationId(drillId);
    setActiveTab('situations');
  };

  const handleJumpToPawnRace = (puzzleId: string) => {
    setJumpPawnRaceId(puzzleId);
    setActiveTab('pawn-races');
  };

  const handleJumpToNemesis = (tag?: MistakeTag) => {
    setJumpNemesis({ tag: tag ?? null, nonce: Date.now() });
    setActiveTab('nemesis');
  };

  const handleJumpToCourse = (courseName: string) => {
    setJumpCourse({ name: courseName, nonce: Date.now() });
    setActiveTab('openings');
  };

  const handleJumpToProgress = () => {
    setJumpReviewPane({ pane: 'progress', nonce: Date.now() });
    setActiveTab('review');
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#161512] text-[#e8e6e1]">
      <SidebarNav />
      <main className="flex-1 min-w-0 h-full overflow-hidden">
        <ErrorBoundary key={activeTab} label={activeTab}>
          <Suspense fallback={<ViewFallback />}>
            {activeTab === 'dashboard' && (
              <DashboardView
                onJumpToSituation={handleJumpToSituation}
                onJumpToPawnRace={handleJumpToPawnRace}
                onJumpToProgress={handleJumpToProgress}
                onJumpToNemesis={handleJumpToNemesis}
                onJumpToCourse={handleJumpToCourse}
              />
            )}
            {activeTab === 'tactics' && <TacticsView onNemesisUpdated={refreshNemesisCount} />}
            {activeTab === 'situations' && (
              <SituationsView
                initialDrillId={jumpSituationId}
                onNemesisUpdated={refreshNemesisCount}
              />
            )}
            {activeTab === 'pawn-races' && (
              <PawnRacesView
                initialPuzzleId={jumpPawnRaceId}
                onNemesisUpdated={refreshNemesisCount}
              />
            )}
            {activeTab === 'openings' && (
              <OpeningsHub
                onNemesisUpdated={refreshNemesisCount}
                initialLine={jumpOpening}
                initialCourse={jumpCourse}
                onTrainLine={(repId, lineId) => setJumpOpening({ repId, lineId })}
              />
            )}
            {activeTab === 'vision' && <VisionGymView />}
            {activeTab === 'review' && (
              <GameReviewView
                onNemesisUpdated={refreshNemesisCount}
                onJumpToSituation={handleJumpToSituation}
                initialPane={jumpReviewPane}
                onJumpToNemesis={handleJumpToNemesis}
                onJumpToCourse={handleJumpToCourse}
              />
            )}
            {activeTab === 'stats' && <StatsView />}
            {activeTab === 'nemesis' && (
              <NemesisView
                onNemesisUpdated={refreshNemesisCount}
                initialFilter={jumpNemesis}
                onJumpToSituation={handleJumpToSituation}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsView onDataChanged={refreshNemesisCount} />
            )}
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
};

export default App;
