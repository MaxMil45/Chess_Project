import React, { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Crosshair, Flame, Puzzle, Radar, Zap } from 'lucide-react';
import type { PuzzleAttempt } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { loadPuzzleBank, type PuzzleBank } from '../../data/puzzleBank';
import { stockfishEngine } from '../../engine/stockfishController';
import { PuzzleTrainer } from './PuzzleTrainer';
import { PuzzleRush } from './PuzzleRush';
import { ThemeRadar } from './ThemeRadar';
import { afterReview } from './freshPuzzle';
import { currentRating, loadPuzzleAttempts } from './puzzleStats';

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
  const { activeSection, setActiveSection, engineReady, setEngineError } = useAppStore();
  const initialSection: Section = extractTacticsSection(activeSection);
  const [section, setSection] = useState<Section>(initialSection);
  const [visited, setVisited] = useState<Set<Section>>(new Set([initialSection]));
  const [bank, setBank] = useState<PuzzleBank | null>(null);
  const [reviewPuzzle, setReviewPuzzle] = useState<import('../../data/puzzleBank').BankPuzzle>();
  const [loadError, setLoadError] = useState('');
  const [attempts, setAttempts] = useState<PuzzleAttempt[]>([]);
  const [focusTheme, setFocusTheme] = useState<string | null>(() => {
    try {
      const t = localStorage.getItem('kf-puzzle-focus');
      if (t) localStorage.removeItem('kf-puzzle-focus');
      return t;
    } catch {
      return null;
    }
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
    },
    [setActiveSection]
  );

  // Sync when Browser Back/Forward changes the sub-section hash.
  useEffect(() => {
    const next: Section = extractTacticsSection(activeSection);
    if (next !== section) {
      go(next, false);
    }
  }, [activeSection, section, go]);

  // Motifs and My Mistakes check moves with Stockfish.
  useEffect(() => {
    if (!engineReady && (section === 'motifs' || section === 'mistakes')) {
      void stockfishEngine.init().then(onEngineReady).catch((error) => {
        console.error('Failed to boot local Stockfish 19 WASM:', error);
        setEngineError(error instanceof Error ? error.message : 'Stockfish engine failed to start.');
      });
    }
  }, [section, engineReady, onEngineReady, setEngineError]);

  const addAttempt = useCallback((row: PuzzleAttempt) => setAttempts((a) => [...a, row]), []);

  const drillTheme = useCallback(
    (theme: string) => {
      setFocusTheme(theme);
      go('puzzles');
    },
    [go]
  );

  const tab = (id: Section, label: string, Icon: React.FC<{ className?: string }>, shortLabel = label) => (
    <button
      role="tab"
      aria-selected={section === id}
      onClick={() => go(id)}
      className={`min-w-0 whitespace-nowrap px-1 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition ${
        section === id ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
      }`}
    >
      <Icon className="hidden sm:block w-4 h-4 text-amber-400 shrink-0" />
      <span className="sm:hidden">{shortLabel}</span>
      <span className="hidden sm:inline">{label}</span>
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
      <div
        role="tablist"
        aria-label="Tactics sections"
        className="shrink-0 grid grid-cols-5 sm:flex items-center gap-0.5 sm:gap-1 px-1 sm:px-3 py-1 sm:py-2 bg-[#1b1a17] border-b border-white/[0.07]"
      >
        {tab('puzzles', 'Puzzles', Puzzle)}
        {tab('rush', 'Rush', Flame)}
        {tab('radar', 'Theme radar', Radar, 'Radar')}
        {tab('motifs', 'Motifs', Zap)}
        {tab('mistakes', 'My mistakes', Flame, 'Mistakes')}
        <span className="ml-auto hidden md:flex items-center gap-1.5 text-[11px] text-zinc-500">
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
              reviewPuzzle={reviewPuzzle}
              attempts={attempts}
              onAttempt={addAttempt}
              focusTheme={focusTheme}
              onFocusTheme={setFocusTheme}
              onNemesisUpdated={onNemesisUpdated}
            />
          </div>
        )}
        {bank && section === 'rush' && (
          <PuzzleRush bank={bank} attempts={attempts} onAttempt={addAttempt} onDrillTheme={drillTheme} onNemesisUpdated={onNemesisUpdated} />
        )}
        {bank && section === 'radar' && <ThemeRadar bank={bank} attempts={attempts} onDrillTheme={drillTheme} />}
        {(section === 'motifs' || section === 'mistakes') && (
          <Suspense fallback={spinner}>
            {section === 'motifs' ? (
              <TacticsView onNemesisUpdated={onNemesisUpdated} followUp={(source) => {
                if (!bank) return null;
                const next = afterReview(bank, source.motif, source.fen, currentRating(attempts),
                  new Set(attempts.map(row => row.puzzleId)));
                if (!next) return null;
                return <button className="w-full py-2 text-sm text-white rounded-lg bg-zinc-700"
                  onClick={() => {
                    setFocusTheme(null);
                    setReviewPuzzle({ ...next });
                    go('puzzles');
                  }}>Try this idea in a new rated position</button>;
              }} />
            ) : (
              <NemesisView onNemesisUpdated={onNemesisUpdated} initialFilter={initialNemesis} onJumpToSituation={onJumpToSituation} />
            )}
          </Suspense>
        )}
      </div>
    </div>
  );
};
