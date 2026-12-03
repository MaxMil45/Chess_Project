import React, { useCallback, useEffect, useState } from 'react';
import { SidebarNav } from './components/layout/SidebarNav';
import { useAppStore } from './store/useAppStore';
import { stockfishEngine } from './engine/stockfishController';
import { db } from './db/database';
import { DashboardView } from './features/dashboard/DashboardView';
import { SituationsView } from './features/situations/SituationsView';
import { PawnRacesView } from './features/pawn-races/PawnRacesView';
import { OpeningsView } from './features/openings/OpeningsView';
import { VisionGymView } from './features/vision/VisionGymView';
import { GameReviewView } from './features/review/GameReviewView';
import { NemesisView } from './features/nemesis/NemesisView';
import { SettingsView } from './features/settings/SettingsView';

export const App: React.FC = () => {
  const { activeTab, setActiveTab, setEngineReady, setNemesisDueCount } = useAppStore();
  const [jumpSituationId, setJumpSituationId] = useState<string | null>(null);
  const [jumpPawnRaceId, setJumpPawnRaceId] = useState<string | null>(null);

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
  }, [setEngineReady, refreshNemesisCount]);

  const handleJumpToSituation = (drillId: string) => {
    setJumpSituationId(drillId);
    setActiveTab('situations');
  };

  const handleJumpToPawnRace = (puzzleId: string) => {
    setJumpPawnRaceId(puzzleId);
    setActiveTab('pawn-races');
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#161512] text-[#e8e6e1]">
      <SidebarNav />
      <main className="flex-1 min-w-0 h-full overflow-hidden">
        {activeTab === 'dashboard' && (
          <DashboardView
            onJumpToSituation={handleJumpToSituation}
            onJumpToPawnRace={handleJumpToPawnRace}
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
          <OpeningsView onNemesisUpdated={refreshNemesisCount} />
        )}
        {activeTab === 'vision' && <VisionGymView />}
        {activeTab === 'review' && (
          <GameReviewView
            onNemesisUpdated={refreshNemesisCount}
            onJumpToSituation={handleJumpToSituation}
          />
        )}
        {activeTab === 'nemesis' && (
          <NemesisView onNemesisUpdated={refreshNemesisCount} />
        )}
        {activeTab === 'settings' && (
          <SettingsView onDataChanged={refreshNemesisCount} />
        )}
      </main>
    </div>
  );
};

export default App;
