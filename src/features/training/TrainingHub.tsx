import React, { lazy, Suspense, useEffect } from 'react';
import { Compass, Crosshair, Flag, Swords, Zap } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import type { MistakeTag } from '../../types/chess';

const TacticsHub = lazy(() => import('../tactics/TacticsHub').then((m) => ({ default: m.TacticsHub })));
const MiddlegameView = lazy(() =>
  import('../middlegame/MiddlegameView').then((m) => ({ default: m.MiddlegameView }))
);
const SituationsView = lazy(() => import('../situations/SituationsView').then((m) => ({ default: m.SituationsView })));
const PawnRacesView = lazy(() => import('../pawn-races/PawnRacesView').then((m) => ({ default: m.PawnRacesView })));
const VisionGymView = lazy(() => import('../vision/VisionGymView').then((m) => ({ default: m.VisionGymView })));

export type TrainSection = 'tactics' | 'middlegame' | 'situations' | 'pawn-races' | 'vision' | 'nemesis';

const VALID_TRAIN_SECTIONS = new Set<TrainSection>([
  'tactics',
  'middlegame',
  'situations',
  'pawn-races',
  'vision',
  'nemesis',
]);
const ENGINE_SECTIONS = new Set<TrainSection>(['middlegame', 'situations', 'pawn-races']);

function parseTrainSection(activeSection: string | null): TrainSection {
  const primary = activeSection?.split(':')[0] ?? 'tactics';
  if (primary === 'nemesis') return 'tactics';
  return VALID_TRAIN_SECTIONS.has(primary as TrainSection) ? (primary as TrainSection) : 'tactics';
}

interface Props {
  initialSituationId: string | null;
  initialPawnRaceId: string | null;
  initialNemesis: { tag: MistakeTag | null; nonce: number } | null;
  onNemesisUpdated: () => void;
  onEngineReady: () => void;
  onJumpToSituation: (drillId: string) => void;
}

const ViewSpinner: React.FC = () => (
  <div className="h-full w-full flex items-center justify-center">
    <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
  </div>
);

/** Unified Training Hub combining Tactics, Situations, Pawn Races, Vision, and Nemesis into one top-level tab. */
export const TrainingHub: React.FC<Props> = ({
  initialSituationId,
  initialPawnRaceId,
  initialNemesis,
  onNemesisUpdated,
  onEngineReady,
  onJumpToSituation,
}) => {
  const { activeSection, setActiveSection, engineReady } = useAppStore();
  const current = parseTrainSection(activeSection);

  useEffect(() => {
    if (engineReady || !ENGINE_SECTIONS.has(current)) return;
    stockfishEngine
      .init()
      .then(onEngineReady)
      .catch((err) => {
        console.error('Failed to boot local Stockfish 19 WASM:', err);
      });
  }, [current, engineReady, onEngineReady]);

  const tabs: { id: TrainSection; label: string; Icon: React.FC<{ className?: string }> }[] = [
    { id: 'tactics', label: 'Tactics', Icon: Zap },
    { id: 'middlegame', label: 'Middlegame', Icon: Compass },
    { id: 'situations', label: 'Situations', Icon: Swords },
    { id: 'pawn-races', label: 'Pawn Races', Icon: Flag },
    { id: 'vision', label: 'Vision', Icon: Crosshair },
  ];

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 grid grid-cols-5 gap-1 px-2 sm:px-3 py-2 bg-[#1b1a17] border-b border-white/[0.07]">
        {tabs.map(({ id, label, Icon }) => {
          const active = current === id;
          return (
            <button
              key={id}
              onClick={() => setActiveSection(id === 'tactics' ? null : id)}
              className={`px-2 py-2 sm:px-3.5 sm:py-1.5 rounded-lg text-[10px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition min-w-0 ${
                active
                  ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#81b64c]' : ''}`} />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0">
        <Suspense fallback={<ViewSpinner />}>
          {current === 'tactics' && (
            <TacticsHub
              onNemesisUpdated={onNemesisUpdated}
              onEngineReady={onEngineReady}
              initialNemesis={initialNemesis}
              onJumpToSituation={onJumpToSituation}
            />
          )}
          {current === 'middlegame' && (
            <MiddlegameView
              onNemesisUpdated={onNemesisUpdated}
              onJumpToSituation={onJumpToSituation}
            />
          )}
          {current === 'situations' && (
            <SituationsView initialDrillId={initialSituationId} onNemesisUpdated={onNemesisUpdated} />
          )}
          {current === 'pawn-races' && (
            <PawnRacesView initialPuzzleId={initialPawnRaceId} onNemesisUpdated={onNemesisUpdated} />
          )}
          {current === 'vision' && <VisionGymView />}
        </Suspense>
      </div>
    </div>
  );
};
