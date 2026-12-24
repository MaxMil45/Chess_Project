import React, { useCallback, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { SidebarNav } from './components/layout/SidebarNav';
import { useAppStore } from './store/useAppStore';
import { db } from './db/database';
import { SessionHome } from './features/session/SessionHome';
import { MoreView } from './features/more/MoreView';
import { preloadWhenIdle } from './utils/loadable';
import { ArcadeView, GameReviewView, OpeningsHub, OverviewView, PlaygroundView, SettingsView, StatsView, TAB_VIEWS, TrainingHub } from './views';
import type { ImportedGame } from './features/review/chesscom';
import type { MistakeTag } from './types/chess';
import { isValidTab, parseLocation, replaceRoute, type AppRoute } from './utils/navigation';

const ENGINE_TABS = new Set(['openings', 'review', 'playground']);

/** Room code from an invite link (?room=CODE), read once at startup. */
const INITIAL_ROOM = new URLSearchParams(window.location.search).get('room');

export const App: React.FC = () => {
  const {
    activeTab,
    activeSection,
    setActiveTab,
    syncFromHistory,
    engineReady,
    engineError,
    setEngineReady,
    setEngineError,
    setNemesisDueCount,
  } = useAppStore();
  const [pendingRoom, setPendingRoom] = useState<string | null>(() => INITIAL_ROOM);
  const [jumpSituationId, setJumpSituationId] = useState<string | null>(null);
  const [jumpPawnRaceId, setJumpPawnRaceId] = useState<string | null>(null);
  const [jumpCourse, setJumpCourse] = useState<{ name: string; nonce: number } | null>(null);
  const [jumpNemesis, setJumpNemesis] = useState<{ tag: MistakeTag | null; nonce: number } | null>(null);
  const [jumpReviewPane, setJumpReviewPane] = useState<{ pane: 'game' | 'progress'; nonce: number } | null>(null);
  const [jumpReviewGame, setJumpReviewGame] = useState<{ game: ImportedGame; nonce: number } | null>(null);

  // Stable, because child effects depend on it.
  const handleEngineReady = useCallback(() => setEngineReady(true), [setEngineReady]);

  const refreshNemesisCount = useCallback(async () => {
    try {
      setNemesisDueCount(await db.nemesisCards.where('dueAt').belowOrEqual(Date.now()).count());
    } catch (err) {
      console.error('Could not count the mistakes that are due:', err);
    }
  }, [setNemesisDueCount]);

  // Mistakes come due while the app stays open, so count again on every tab change and on returning to it.
  useEffect(() => {
    void refreshNemesisCount();
  }, [refreshNemesisCount, activeTab]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshNemesisCount();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refreshNemesisCount]);

  // Once the first screen is up, fetch the other tabs so opening one never waits for the network.
  // An engine that is still downloading goes first.
  const engineLoading = ENGINE_TABS.has(activeTab) && !engineReady && !engineError;
  useEffect(() => (engineLoading ? undefined : preloadWhenIdle(TAB_VIEWS)), [engineLoading]);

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
    if (activeTab !== 'review') setJumpReviewGame(null);
  }, [activeTab]);

  useEffect(() => {
    if (engineReady || !ENGINE_TABS.has(activeTab)) return;
    import('./engine/stockfishController')
      .then((m) => m.stockfishEngine.init())
      .then(() => setEngineReady(true))
      .catch((err) => {
        console.error('Failed to boot local Stockfish 19 WASM:', err);
        setEngineError(err instanceof Error ? err.message : 'Stockfish engine failed to start.');
      });
  }, [activeTab, engineReady, setEngineReady, setEngineError]);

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
    setActiveTab('openings', null);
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
            {activeTab === 'dashboard' && <SessionHome />}
            {activeTab === 'more' && <MoreView />}
            {activeTab === 'overview' && (
              <OverviewView
                onJumpToSituation={handleJumpToSituation}
                onJumpToPawnRace={handleJumpToPawnRace}
                onJumpToProgress={handleJumpToProgress}
                onJumpToNemesis={handleJumpToNemesis}
                onJumpToCourse={handleJumpToCourse}
                onReviewGame={handleReviewGame}
              />
            )}
            {activeTab === 'train' && (
              <TrainingHub
                initialSituationId={jumpSituationId}
                initialPawnRaceId={jumpPawnRaceId}
                initialNemesis={jumpNemesis}
                onNemesisUpdated={refreshNemesisCount}
                onEngineReady={handleEngineReady}
                onJumpToSituation={handleJumpToSituation}
              />
            )}
            {activeTab === 'openings' && (
              <OpeningsHub
                onNemesisUpdated={refreshNemesisCount}
                initialCourse={jumpCourse}
                onReviewGame={handleReviewGame}
              />
            )}
            {activeTab === 'playground' && (
              <PlaygroundView
                initialRoom={pendingRoom}
                onConsumeInitialRoom={() => setPendingRoom(null)}
                onPracticeOpening={() => setActiveTab('openings', null)}
                onReviewGame={handleReviewGame}
              />
            )}
            {activeTab === 'arcade' && <ArcadeView />}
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
            {activeTab === 'settings' && (
              <SettingsView onDataChanged={refreshNemesisCount} />
            )}
        </ErrorBoundary>
      </main>
    </div>
  );
};

export default App;
