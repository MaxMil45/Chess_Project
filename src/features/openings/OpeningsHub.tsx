import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Compass, Library } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { loadOpeningTree, type OpeningTree } from '../../data/openingTree';
import { CoursesView, type OpenCourseTarget } from './CoursesView';
import { ExploreView } from './LearnView';
import { OpeningPage, type OpeningTarget } from './OpeningPage';
import { takePendingReplyLaunch } from './replyStore';
import type { ImportedGame } from '../review/chesscom';

type Screen = 'home' | 'explore' | 'opening';

interface Props {
  onNemesisUpdated: () => void;
  initialCourse?: { name: string; nonce: number } | null;
  onReviewGame?: (game: ImportedGame) => void;
}

const screenFromSection = (s: string | null): Screen => (s === 'explore' ? 'explore' : s === 'opening' ? 'opening' : 'home');

/**
 * Openings: one home (your openings, what is due, the library) and one page per opening that walks
 * through the whole learning path: ideas → lessons → reply map → practice → quiz → play → your games.
 */
export const OpeningsHub: React.FC<Props> = ({ onNemesisUpdated, initialCourse, onReviewGame }) => {
  const { activeSection, setActiveSection } = useAppStore();
  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');
  const [target, setTarget] = useState<OpeningTarget | null>(null);
  const [screen, setScreen] = useState<Screen>(() => {
    const s = screenFromSection(activeSection);
    return s === 'opening' ? 'home' : s; // an opening page cannot be restored from the URL alone
  });

  useEffect(() => {
    let cancelled = false;
    loadOpeningTree()
      .then((t) => !cancelled && setTree(t))
      .catch(() => !cancelled && setLoadError('Could not load the opening book.'));
    return () => {
      cancelled = true;
    };
  }, []);

  const go = useCallback(
    (s: Screen) => {
      setScreen(s);
      setActiveSection(s === 'home' ? null : s);
    },
    [setActiveSection]
  );

  const open = useCallback(
    (t: OpenCourseTarget & { name?: string }) => {
      setTarget({ name: t.name || 'Opening', ucis: t.ucis, color: t.color, tab: t.tab, exact: t.exact, nonce: Date.now() });
      go('opening');
    },
    [go]
  );

  // Browser Back/Forward changes the section in the URL.
  useEffect(() => {
    const next = screenFromSection(activeSection);
    if (next === 'opening' && !target) {
      setScreen('home');
      return;
    }
    if (next !== screen) setScreen(next);
  }, [activeSection, screen, target]);

  // Launched from the dashboard ("positions due today").
  useEffect(() => {
    if (!tree) return;
    const launch = takePendingReplyLaunch();
    if (launch) open({ name: launch.deck.name, ucis: launch.deck.ucis, color: launch.deck.color, tab: launch.tab, exact: true });
  }, [tree, open]);

  // A deep link to a course name (Stats, Review plans) opens the home, which resolves it and opens the page.
  useEffect(() => {
    if (initialCourse) go('home');
  }, [initialCourse, go]);

  if (loadError) return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;

  const crumb = (label: string, onClick?: () => void, Icon?: React.FC<{ className?: string }>) => (
    <button
      onClick={onClick}
      disabled={!onClick}
      className={`flex items-center gap-1.5 text-xs font-bold ${onClick ? 'text-zinc-400 hover:text-white cursor-pointer' : 'text-white cursor-default'}`}
    >
      {Icon && <Icon className="w-3.5 h-3.5 text-[#81b64c]" />}
      {label}
    </button>
  );

  return (
    <div className="h-full flex flex-col min-h-0">
      {screen !== 'opening' && (
        <div className="shrink-0 flex items-center gap-2 px-3 sm:px-4 py-2 bg-[#1b1a17] border-b border-white/[0.07]">
          {crumb('Openings', screen === 'home' ? undefined : () => go('home'), Library)}
          {screen === 'explore' && (
            <>
              <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
              {crumb('Explore by moves', undefined, Compass)}
            </>
          )}
          {screen === 'home' && (
            <button
              onClick={() => go('explore')}
              className="ml-auto px-2.5 py-1 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5 text-[#81b64c]" /> Explore by moves
            </button>
          )}
        </div>
      )}
      <div className="flex-1 min-h-0">
        {/* Home stays mounted so the library keeps its search and scroll position. */}
        <div className={screen === 'home' ? 'h-full' : 'hidden'}>
          <CoursesView active={screen === 'home'} initialCourse={initialCourse} onOpen={open} onExplore={() => go('explore')} />
        </div>
        {screen === 'explore' &&
          (tree ? (
            <ExploreView tree={tree} onOpen={(o) => open({ name: o.name ?? '', ucis: o.ucis, color: o.color, tab: o.tab })} />
          ) : (
            <Spinner />
          ))}
        {screen === 'opening' &&
          target &&
          (tree ? (
            <OpeningPage
              tree={tree}
              target={target}
              onBack={() => go('home')}
              onNemesisUpdated={onNemesisUpdated}
              onReviewGame={onReviewGame}
            />
          ) : (
            <Spinner />
          ))}
      </div>
    </div>
  );
};

const Spinner: React.FC = () => (
  <div className="h-full flex items-center justify-center">
    <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
  </div>
);
