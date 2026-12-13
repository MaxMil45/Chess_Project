import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Crosshair, Flame, Puzzle, Radar, Zap } from 'lucide-react';
import type { PuzzleAttempt } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { loadPuzzleBank, type PuzzleBank } from '../../data/puzzleBank';
import { stockfishEngine } from '../../engine/stockfishController';
import { PuzzleTrainer } from './PuzzleTrainer';
import { PuzzleRush } from './PuzzleRush';
import { ThemeRadar } from './ThemeRadar';
import { loadPuzzleAttempts } from './puzzleStats';

const TacticsView = lazy(() => import('./TacticsView').then((m) => ({ default: m.TacticsView })));
const NemesisView = lazy(() => import('../nemesis/NemesisView').then((m) => ({ default: m.NemesisView })));

type Section = 'puzzles' | 'rush' | 'radar' | 'motifs' | 'mistakes';

const TACTICS_SECTIONS = new Set<Section>(['puzzles', 'rush', 'radar', 'motifs', 'mistakes']);
const extractTacticsSection = (s: string | null): Section => {
  if (!s) return 'puzzles';
  const sub = s.startsWith('tactics:') ? s.slice('tactics:'.length) : s;
  if (sub === 'nemesis') return 'mistakes';
  return TACTICS_SECTIONS.has(sub as Section) ? (sub as Section) : 'puzzles';
};

interface Props {
  onNemesisUpdated: () => void;
  onEngineReady: () => void;
  initialNemesis: { tag: import('../../types/chess').MistakeTag | null; nonce: number } | null;
  onJumpToSituation: (drillId: string) => void;
}

/** Tactics hub: rated puzzles, Puzzle Rush, the theme radar, and the hand-made motif lessons. */
export const TacticsHub: React.FC<Props> = ({ onNemesisUpdated, onEngineReady, initialNemesis, onJumpToSituation }) => {
  const { activeSection, setActiveSection } = useAppStore();
  const initialSection: Section = extractTacticsSection(activeSection);
  const [section, setSection] = useState<Section>(initialSection);
  const [visited, setVisited] = useState<Set<Section>>(new Set([initialSection]));
  const [bank, setBank] = useState<PuzzleBank | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempts, setAttempts] = useState<PuzzleAttempt[]>([]);
  const [focusTheme, setFocusTheme] = useState<string | null>(() => {
    const t = localStorage.getItem('kf-puzzle-focus');
    if (t) localStorage.removeItem('kf-puzzle-focus');
    return t;
  });

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadPuzzleBank(), loadPuzzleAttempts()])
      .then(([b, a]) => {
        if (cancelled) return;
        setBank(b);
        setAttempts(a);
      })
      .catch((err) => {
        console.error(err);
        if (!cancelled) setLoadError('Could not load the puzzle bank.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const go = useCallback(
    (s: Section, recordHistory = true) => {
      setSection(s);
      setVisited((v) => (v.has(s) ? v : new Set(v).add(s)));
      if (recordHistory) setActiveSection(s === 'puzzles' ? null : `tactics:${s}`);
      if (s === 'motifs' || s === 'mistakes') {
        void stockfishEngine.init().then(onEngineReady).catch((error) => {
          console.error('Failed to boot local Stockfish 19 WASM:', error);
        });
      }
    },
    [onEngineReady, setActiveSection]
  );

  // Sync when Browser Back/Forward changes the sub-section hash.
  useEffect(() => {
    const next: Section = extractTacticsSection(activeSection);
    if (next !== section) {
      go(next, false);
    }
  }, [activeSection, section, go]);

  const addAttempt = useCallback((row: PuzzleAttempt) => setAttempts((a) => [...a, row]), []);

  const drillTheme = useCallback(
    (theme: string) => {
      setFocusTheme(theme);
      go('puzzles');
    },
    [go]
  );

  const tab = (id: Section, label: string, Icon: React.FC<{ className?: string }>) => (
    <button
      onClick={() => go(id)}
      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
        section === id ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
      }`}
    >
      <Icon className="w-4 h-4 text-amber-400" /> {label}
    </button>
  );

  const needsBank = section !== 'motifs' && section !== 'mistakes';
  const spinner = (
    <div className="h-full flex items-center justify-center">
      <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
    </div>
  );

  return (
    <div className="h-full flex flex-col min-h-0">
      <div className="shrink-0 flex items-center gap-1 px-2 sm:px-3 py-2 bg-[#1b1a17] border-b border-white/[0.07] overflow-x-auto">
        {tab('puzzles', 'Puzzles', Puzzle)}
        {tab('rush', 'Rush', Flame)}
        {tab('radar', 'Theme radar', Radar)}
        {tab('motifs', 'Motifs', Zap)}
        {tab('mistakes', 'My mistakes', Flame)}
        <span className="ml-auto hidden md:flex items-center gap-1.5 text-[10px] text-zinc-500">
          <Crosshair className="w-3 h-3" /> {bank ? `${bank.count.toLocaleString()} Lichess puzzles` : 'Loading puzzles…'}
        </span>
      </div>

      <div className="flex-1 min-h-0">
        {needsBank && loadError && (
          <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>
        )}
        {needsBank && !loadError && !bank && spinner}

        {bank && visited.has('puzzles') && (
          <div className={section === 'puzzles' ? 'h-full' : 'hidden'}>
            <PuzzleTrainer
              bank={bank}
              attempts={attempts}
              onAttempt={addAttempt}
              focusTheme={focusTheme}
              onFocusTheme={setFocusTheme}
            />
          </div>
        )}
        {bank && section === 'rush' && (
          <PuzzleRush bank={bank} attempts={attempts} onAttempt={addAttempt} onDrillTheme={drillTheme} />
        )}
        {bank && section === 'radar' && <ThemeRadar bank={bank} attempts={attempts} onDrillTheme={drillTheme} />}
        {(section === 'motifs' || section === 'mistakes') && (
          <Suspense fallback={spinner}>
            {section === 'motifs' ? (
              <TacticsView onNemesisUpdated={onNemesisUpdated} />
            ) : (
              <NemesisView onNemesisUpdated={onNemesisUpdated} initialFilter={initialNemesis} onJumpToSituation={onJumpToSituation} />
            )}
          </Suspense>
        )}
      </div>
    </div>
  );
};
