import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SidebarNav } from './components/layout/SidebarNav';
import { useAppStore } from './store/useAppStore';
import { stockfishEngine } from './engine/stockfishController';
import { db } from './db/database';
import { DashboardView } from './features/dashboard/DashboardView';
import type { ImportedGame } from './features/review/chesscom';
import type { MistakeTag } from './types/chess';
import { isValidTab, parseLocation, replaceRoute, type AppRoute } from './utils/navigation';

const ENGINE_TABS = new Set(['situations', 'pawn-races', 'openings', 'review', 'nemesis', 'playground']);

/** Room code from an invite link (?room=CODE), read once at startup. */
const INITIAL_ROOM = new URLSearchParams(window.location.search).get('room');

const SituationsView = lazy(() =>
  import('./features/situations/SituationsView').then((m) => ({ default: m.SituationsView }))
);
const TacticsHub = lazy(() =>
  import('./features/tactics/TacticsHub').then((m) => ({ default: m.TacticsHub }))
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
const PlaygroundView = lazy(() =>
  import('./features/playground/PlaygroundView').then((m) => ({ default: m.PlaygroundView }))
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
  const { activeTab, activeSection, setActiveTab, syncFromHistory, engineReady, setEngineReady, setNemesisDueCount } =
    useAppStore();
  const [jumpSituationId, setJumpSituationId] = useState<string | null>(null);
  const [jumpPawnRaceId, setJumpPawnRaceId] = useState<string | null>(null);
  const [jumpOpening, setJumpOpening] = useState<{ repId: string; lineId: string } | null>(null);
  const [jumpCourse, setJumpCourse] = useState<{ name: string; nonce: number } | null>(null);
  const [jumpNemesis, setJumpNemesis] = useState<{ tag: MistakeTag | null; nonce: number } | null>(null);
  const [jumpReviewPane, setJumpReviewPane] = useState<{ pane: 'game' | 'progress'; nonce: number } | null>(null);
  const [jumpReviewGame, setJumpReviewGame] = useState<{ game: ImportedGame; nonce: number } | null>(null);

  const refreshNemesisCount = useCallback(async () => {
    const now = Date.now();
    const due = await db.nemesisCards.where('dueAt').belowOrEqual(now).count();
    setNemesisDueCount(due);
  }, [setNemesisDueCount]);

  useEffect(() => {
    refreshNemesisCount();
  }, [refreshNemesisCount]);

  // Anchor the initial route in browser history and restore sections on Back/Forward.
  useEffect(() => {
    replaceRoute(activeTab, activeSection);
    const onPopState = (e: PopStateEvent) => {
      const state = e.state as Partial<AppRoute> | null;
      if (state && isValidTab(state.tab)) {
        syncFromHistory(state.tab, typeof state.section === 'string' ? state.section : null);
      } else {
        const parsed = parseLocation();
        syncFromHistory(parsed.tab, parsed.section);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
    // Intentionally run once on mount to anchor the landing history entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncFromHistory]);

  useEffect(() => {
    if (engineReady || !ENGINE_TABS.has(activeTab)) return;
    stockfishEngine
      .init()
      .then(() => setEngineReady(true))
      .catch((err) => {
        console.error('Failed to boot local Stockfish 19 WASM:', err);
      });
  }, [activeTab, engineReady, setEngineReady]);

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
    setActiveTab('openings', 'courses');
  };

  const handleJumpToProgress = () => {
    setJumpReviewPane({ pane: 'progress', nonce: Date.now() });
    setActiveTab('review', 'progress');
  };

  const handleReviewGame = (game: ImportedGame) => {
    setJumpReviewGame({ game, nonce: Date.now() });
    setActiveTab('review');
  };

  return (
    <div className="h-dvh w-screen overflow-hidden flex flex-col-reverse md:flex-row bg-[#161512] text-[#e8e6e1]">
      <SidebarNav />
      <main className="flex-1 min-w-0 min-h-0 h-full overflow-hidden">
        <ErrorBoundary key={activeTab} label={activeTab}>
          <Suspense fallback={<ViewFallback />}>
            {activeTab === 'dashboard' && (
              <DashboardView
                onJumpToSituation={handleJumpToSituation}
                onJumpToPawnRace={handleJumpToPawnRace}
                onJumpToProgress={handleJumpToProgress}
                onJumpToNemesis={handleJumpToNemesis}
                onJumpToCourse={handleJumpToCourse}
                onReviewGame={handleReviewGame}
              />
            )}
            {activeTab === 'tactics' && (
              <TacticsHub
                onNemesisUpdated={refreshNemesisCount}
                onEngineReady={() => setEngineReady(true)}
              />
            )}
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
            {activeTab === 'playground' && <PlaygroundView initialRoom={INITIAL_ROOM} />}
            {activeTab === 'review' && (
              <GameReviewView
                onNemesisUpdated={refreshNemesisCount}
                onJumpToSituation={handleJumpToSituation}
                initialPane={jumpReviewPane}
                initialGame={jumpReviewGame}
                onJumpToNemesis={handleJumpToNemesis}
                onJumpToCourse={handleJumpToCourse}
              />
            )}
            {activeTab === 'stats' && <StatsView onJumpToCourse={handleJumpToCourse} />}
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
