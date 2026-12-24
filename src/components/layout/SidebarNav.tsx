import React from 'react';
import {
  LayoutDashboard,
  Zap,
  BookOpen,
  FileSearch,
  BarChart3,
  Settings,
  Cpu,
  Gamepad2,
  Joystick,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ArcadeView, GameReviewView, OpeningsHub, PlaygroundView, SettingsView, StatsView, TrainingHub } from '../../views';
import type { ActiveTab } from '../../types/chess';

const NAV_ITEMS: {
  id: ActiveTab;
  label: string;
  mobileLabel?: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'dashboard', label: 'Today', icon: LayoutDashboard },
  { id: 'openings', label: 'Openings', icon: BookOpen },
  { id: 'train', label: 'Train', icon: Zap },
  { id: 'playground', label: 'Play', icon: Gamepad2 },
  { id: 'arcade', label: 'Arcade', icon: Joystick },
  { id: 'review', label: 'Review', icon: FileSearch },
  { id: 'stats', label: 'Stats', icon: BarChart3 },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const TAB_VIEW: Partial<Record<ActiveTab, { preload: () => Promise<unknown> }>> = {
  train: TrainingHub,
  openings: OpeningsHub,
  review: GameReviewView,
  stats: StatsView,
  settings: SettingsView,
  playground: PlaygroundView,
  arcade: ArcadeView,
};

const preloadTab = (tab: ActiveTab) => void TAB_VIEW[tab]?.preload().catch(() => {});

export const SidebarNav: React.FC = () => {
  const { activeTab, activeSection, setActiveTab, engineReady, engineError, nemesisDueCount } = useAppStore();
  const trainEngineSection = activeTab === 'train' && (
    ['middlegame', 'situations', 'pawn-races', 'nemesis'].includes(activeSection?.split(':')[0] ?? '') ||
    ['motifs', 'mistakes'].includes(activeSection?.split(':')[1] ?? '')
  );
  const engineNeeded =
    ['openings', 'review', 'playground'].includes(activeTab) || trainEngineSection;

  return (
    <aside className="w-full h-[calc(3.85rem+env(safe-area-inset-bottom))] md:h-full md:w-[82px] shrink-0 bg-[#1e1d1a] border-t md:border-t-0 md:border-r border-white/[0.07] flex flex-row md:flex-col items-center px-1 md:px-0 pt-1 md:py-3 pb-[max(0.25rem,env(safe-area-inset-bottom))] md:pb-3 select-none z-20">
      {/* Brand Mark */}
      <button
        onClick={() => setActiveTab('dashboard')}
        aria-label="KnightForge Home"
        className="hidden md:flex mb-5 flex-col items-center gap-1 group cursor-pointer"
        title="KnightForge"
      >
        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#81b64c] to-[#5d8b31] flex items-center justify-center shadow-lg shadow-[#81b64c]/20 group-hover:scale-105 transition">
          <span className="text-2xl leading-none text-[#161512] font-black">♞</span>
        </div>
        <span className="text-[10px] font-extrabold tracking-tight text-zinc-300">
          FORGE
        </span>
      </button>

      {/* Nav Items — 8 items fit on one mobile screen with zero horizontal scrolling */}
      <nav
        aria-label="Main navigation"
        className="flex-1 min-w-0 grid grid-cols-8 md:flex md:flex-col gap-0.5 md:gap-1.5 w-full px-0 md:px-1.5"
      >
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
              className={`relative min-w-0 flex flex-col items-center justify-center gap-0.5 md:gap-1 py-1.5 md:py-2.5 px-0.5 md:px-1 rounded-xl transition cursor-pointer ${
                active
                  ? 'bg-[#2c2a26] text-white'
                  : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/[0.04]'
              }`}
            >
              {active && (
                <>
                  <span className="absolute top-0 left-3 right-3 md:hidden h-0.5 rounded-b-full bg-[#81b64c]" />
                  <span className="absolute left-0 top-2.5 bottom-2.5 hidden md:block w-1 rounded-r-full bg-[#81b64c]" />
                </>
              )}
              <div className="relative">
                <Icon className={`w-5 h-5 ${active ? 'text-[#81b64c]' : ''}`} />
                {item.id === 'train' && nemesisDueCount > 0 && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-3.5 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                    {nemesisDueCount > 99 ? '99+' : nemesisDueCount}
                  </span>
                )}
              </div>
              <span className="text-[9px] sm:text-[10px] md:text-[11px] font-semibold tracking-tight truncate max-w-full">
                <span className="md:hidden">{item.mobileLabel ?? item.label}</span>
                <span className="hidden md:inline">{item.label}</span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Stockfish Local Engine Indicator */}
      <div
        className="hidden md:flex mt-auto pt-3 flex-col items-center gap-1 text-[9px] font-mono text-zinc-400"
        title={
          engineError
            ? `Stockfish engine error: ${engineError}`
            : engineReady
            ? 'Stockfish 19 WASM ready in a local Web Worker'
            : activeTab === 'train' && !trainEngineSection
              ? 'Stockfish starts when you open Situations, Pawn Races, Motifs or My Mistakes'
            : engineNeeded
              ? 'Starting the local Stockfish engine...'
              : 'Stockfish loads when you open an analysis or training view'
        }
      >
        <div className="relative flex items-center justify-center w-8 h-8 rounded-lg bg-[#262522] border border-white/[0.06]">
          <Cpu
            className={`w-4 h-4 ${
              engineError
                ? 'text-rose-400'
                : engineReady
                ? 'text-[#81b64c]'
                : engineNeeded
                ? 'text-amber-400 animate-pulse'
                : 'text-zinc-500'
            }`}
          />
          <span
            className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
              engineError ? 'bg-rose-500' : engineReady ? 'bg-[#81b64c]' : engineNeeded ? 'bg-amber-400' : 'bg-zinc-500'
            }`}
          />
        </div>
        <span>{engineError ? 'ERR' : 'SF 19'}</span>
      </div>
    </aside>
  );
};
