import React from 'react';
import {
  LayoutDashboard,
  Swords,
  Zap,
  Flag,
  BookOpen,
  Crosshair,
  FileSearch,
  BarChart3,
  Flame,
  Settings,
  Cpu,
  Gamepad2,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { ActiveTab } from '../../types/chess';

const NAV_ITEMS: {
  id: ActiveTab;
  label: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'openings', label: 'Openings', icon: BookOpen },
  { id: 'playground', label: 'Playground', icon: Gamepad2 },
  { id: 'tactics', label: 'Tactics', icon: Zap },
  { id: 'situations', label: 'Situations', icon: Swords },
  { id: 'pawn-races', label: 'Pawn Races', icon: Flag },
  { id: 'vision', label: 'Vision', icon: Crosshair },
  { id: 'review', label: 'Review', icon: FileSearch },
  { id: 'stats', label: 'Stats', icon: BarChart3 },
  { id: 'nemesis', label: 'Nemesis', icon: Flame },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function preloadTab(tab: ActiveTab): void {
  switch (tab) {
    case 'situations': void import('../../features/situations/SituationsView'); break;
    case 'tactics': void import('../../features/tactics/TacticsHub'); break;
    case 'pawn-races': void import('../../features/pawn-races/PawnRacesView'); break;
    case 'openings': void import('../../features/openings/OpeningsHub'); break;
    case 'vision': void import('../../features/vision/VisionGymView'); break;
    case 'review': void import('../../features/review/GameReviewView'); break;
    case 'stats': void import('../../features/stats/StatsView'); break;
    case 'nemesis': void import('../../features/nemesis/NemesisView'); break;
    case 'settings': void import('../../features/settings/SettingsView'); break;
    case 'playground': void import('../../features/playground/PlaygroundView'); break;
  }
}

export const SidebarNav: React.FC = () => {
  const { activeTab, setActiveTab, engineReady, nemesisDueCount } = useAppStore();
  const engineNeeded = ['situations', 'pawn-races', 'openings', 'review', 'nemesis', 'playground'].includes(activeTab);

  return (
    <aside className="w-full h-[calc(4rem+env(safe-area-inset-bottom))] md:h-full md:w-[82px] shrink-0 bg-[#1e1d1a] border-t md:border-t-0 md:border-r border-white/[0.07] flex flex-row md:flex-col items-center px-2 md:px-0 py-1 md:py-3 pb-[env(safe-area-inset-bottom)] md:pb-3 select-none">
      {/* Brand Mark */}
      <button
        onClick={() => setActiveTab('dashboard')}
        className="hidden md:flex mb-5 flex-col items-center gap-1 group cursor-pointer"
        title="KnightForge — Local Zero-AI Chess Dojo"
      >
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#81b64c] to-[#5d8b31] flex items-center justify-center shadow-lg shadow-[#81b64c]/20 group-hover:scale-105 transition">
          <span className="text-2xl leading-none text-[#161512] font-black">♞</span>
        </div>
        <span className="text-[10px] font-extrabold tracking-tight text-zinc-300">
          FORGE
        </span>
      </button>

      {/* Nav Items */}
      <nav aria-label="Main navigation" className="flex-1 min-w-0 flex flex-row md:flex-col gap-1 md:gap-1.5 w-full px-0 md:px-1.5 overflow-x-auto md:overflow-visible">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              onMouseEnter={() => preloadTab(item.id)}
              onFocus={() => preloadTab(item.id)}
              aria-current={active ? 'page' : undefined}
              title={item.label}
              className={`relative shrink-0 min-w-[58px] md:min-w-0 flex flex-col items-center justify-center gap-0.5 md:gap-1 py-1.5 md:py-2.5 px-1 rounded-xl transition cursor-pointer ${
                active
                  ? 'bg-[#2c2a26] text-white'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              {active && (
                <span className="absolute left-0 top-2.5 bottom-2.5 hidden md:block w-1 rounded-r-full bg-[#81b64c]" />
              )}
              <div className="relative">
                <Icon className={`w-5 h-5 ${active ? 'text-[#81b64c]' : ''}`} />
                {item.id === 'nemesis' && nemesisDueCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {nemesisDueCount > 99 ? '99+' : nemesisDueCount}
                  </span>
                )}
              </div>
              <span className="text-[9px] md:text-[10px] font-semibold tracking-tight whitespace-nowrap">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Stockfish Local Engine Indicator */}
      <div
        className="hidden md:flex mt-auto pt-3 flex-col items-center gap-1 text-[9px] font-mono text-zinc-400"
        title={
          engineReady
            ? 'Stockfish 19 WASM ready in a local Web Worker'
            : activeTab === 'tactics'
              ? 'Stockfish starts when you open Motifs & Survival'
            : engineNeeded
              ? 'Starting the local Stockfish engine...'
              : 'Stockfish loads when you open an analysis or training view'
        }
      >
        <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-[#262522] border border-white/[0.06]">
          <Cpu className={`w-4 h-4 ${engineReady ? 'text-[#81b64c]' : engineNeeded ? 'text-amber-400 animate-pulse' : 'text-zinc-500'}`} />
          <span
            className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
              engineReady ? 'bg-[#81b64c]' : engineNeeded ? 'bg-amber-400' : 'bg-zinc-500'
            }`}
          />
        </div>
        <span>SF 19</span>
      </div>
    </aside>
  );
};
