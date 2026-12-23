import React, { useEffect } from 'react';
import { Compass, Crosshair, Flag, GraduationCap, Swords, Zap } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import { loadable } from '../../utils/loadable';
import { TacticsHub } from '../../views';
import type { MistakeTag } from '../../types/chess';

const BeginnerGuideView = loadable(() => import('../basics/BeginnerGuideView').then((m) => m.BeginnerGuideView));
const MiddlegameView = loadable(() => import('../middlegame/MiddlegameView').then((m) => m.MiddlegameView));
const SituationsView = loadable(() => import('../situations/SituationsView').then((m) => m.SituationsView));
const PawnRacesView = loadable(() => import('../pawn-races/PawnRacesView').then((m) => m.PawnRacesView));
const VisionGymView = loadable(() => import('../vision/VisionGymView').then((m) => m.VisionGymView));

export type TrainSection = 'basics' | 'tactics' | 'middlegame' | 'situations' | 'pawn-races' | 'vision' | 'nemesis';

const VALID_TRAIN_SECTIONS = new Set<TrainSection>([
  'basics',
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

/** Unified Training Hub combining Tactics, Situations, Pawn Races, Vision and My Mistakes into one top-level tab. */
export const TrainingHub: React.FC<Props> = ({
  initialSituationId,
  initialPawnRaceId,
  initialNemesis,
  onNemesisUpdated,
  onEngineReady,
  onJumpToSituation,
}) => {
  const { activeSection, setActiveSection, engineReady, setEngineError } = useAppStore();
  const current = parseTrainSection(activeSection);

  useEffect(() => {
    if (engineReady || !ENGINE_SECTIONS.has(current)) return;
    stockfishEngine
      .init()
      .then(onEngineReady)
      .catch((err) => {
        console.error('Failed to boot local Stockfish 19 WASM:', err);
        setEngineError(err instanceof Error ? err.message : 'Stockfish engine failed to start.');
      });
  }, [current, engineReady, onEngineReady, setEngineError]);

  const tabs: { id: TrainSection; label: string; Icon: React.FC<{ className?: string }> }[] = [
    { id: 'basics', label: 'Basics', Icon: GraduationCap },
    { id: 'tactics', label: 'Tactics', Icon: Zap },
    { id: 'middlegame', label: 'Middlegame', Icon: Compass },
    { id: 'situations', label: 'Situations', Icon: Swords },
    { id: 'pawn-races', label: 'Pawn Races', Icon: Flag },
    { id: 'vision', label: 'Vision', Icon: Crosshair },
  ];

  return (
    <div className="h-full flex flex-col min-h-0">
      <div
        role="tablist"
        aria-label="Training modes"
        className="shrink-0 grid grid-cols-6 sm:gap-1 px-1 sm:px-3 py-1 sm:py-2 bg-[#1b1a17] border-b border-white/[0.07]"
      >
        {tabs.map(({ id, label, Icon }) => {
          const active = current === id;
          return (
            <button
              key={id}
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSection(id === 'tactics' ? null : id)}
              className={`min-w-0 whitespace-nowrap py-1.5 sm:px-3.5 rounded-lg text-[10px] tracking-tight sm:tracking-normal sm:text-xs font-bold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer transition ${
                active
                  ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Icon className={`w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0 ${active ? 'text-[#81b64c]' : ''}`} />
              <span className="sm:truncate">{label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0">
          {current === 'basics' && <BeginnerGuideView />}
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
      </div>
    </div>
  );
};
