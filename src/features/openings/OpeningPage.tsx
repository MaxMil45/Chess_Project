import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, RefreshCw, Star } from 'lucide-react';
import type { Color, ReplyDeckRef } from '../../types/chess';
import type { OpeningTree } from '../../data/openingTree';
import { buildVariationDeck, sideName } from './learn';
import { MyGamesPane } from './MyGamesPane';
import { OpeningTrainer, type TrainerStart } from './OpeningTrainer';
import { PictureGuide } from './PictureGuide';
import { ideasFor } from './openingIdeas';
import { initReplyStore } from './replyStore';
import { cardStatus, loadCardProgress, loadChoices, saveChoice, scheduleCards, type CardRecord } from './replyTrainer';
import { buildPrep, dueCards } from './trainerPrep';
import { removeSaved, saveOpening, savedId, useSavedOpenings } from './savedOpenings';
import type { PlayRequest } from './OpeningPlayView';
import type { PlayLaunch } from './courses';
import type { ImportedGame } from '../review/chesscom';

const OpeningPlayView = lazy(() => import('./OpeningPlayView').then((m) => ({ default: m.OpeningPlayView })));
const OpeningExplorerView = lazy(() =>
  import('../explorer/OpeningExplorerView').then((m) => ({ default: m.OpeningExplorerView }))
);

/** How an opening is opened: practice from move 1 (default), what is due, exactly `ucis`, or a full game. */
export type OpenMode = 'review' | 'position' | 'play';

export interface OpeningTarget {
  name: string;
  ucis: string[];
  color: Color;
  mode?: OpenMode;
  nonce: number;
}

interface Props {
  tree: OpeningTree;
  target: OpeningTarget;
  onBack: () => void;
  onNemesisUpdated: () => void;
  onReviewGame?: (game: ImportedGame) => void;
}

/** Loads saved progress first, so a position you know is never shown as new. */
export const OpeningPage: React.FC<Props> = (props) => {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void initReplyStore().finally(() => !cancelled && setReady(true));
    return () => {
      cancelled = true;
    };
  }, []);
  if (!ready) {
    return (
      <div className="h-full flex items-center justify-center bg-[#161512]">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );
  }
  return <Page key={props.target.nonce} {...props} />;
};

type View = 'practice' | 'pictures' | 'play' | 'games' | 'explore';

const VIEWS: { id: View; label: string }[] = [
  { id: 'practice', label: 'Practice' },
  { id: 'pictures', label: 'Pictures' },
  { id: 'play', label: 'Full game' },
  { id: 'games', label: 'My games' },
  { id: 'explore', label: 'All moves' },
];

const Page: React.FC<Props> = ({ tree, target, onBack, onNemesisUpdated, onReviewGame }) => {
  const [color, setColor] = useState<Color>(target.color);
  const [view, setView] = useState<View>(target.mode === 'play' ? 'play' : 'practice');
  const [start, setStart] = useState<TrainerStart>(() =>
    target.mode === 'review'
      ? { kind: 'review', nonce: 0 }
      : target.mode === 'position'
      ? { kind: 'moves', moves: target.ucis, nonce: 0 }
      : { kind: 'fresh', nonce: 0 }
  );
  const [choices, setChoices] = useState(loadChoices);
  const [progress, setProgress] = useState<Record<string, CardRecord>>(loadCardProgress);
  const [playLaunch, setPlayLaunch] = useState<PlayLaunch | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const saved = useSavedOpenings();

  const deck = useMemo(() => buildVariationDeck(tree, target.ucis, color, target.name), [tree, target.ucis, target.name, color]);
  const prep = useMemo(() => buildPrep(tree, deck, choices), [tree, deck, choices]);
  const ideas = useMemo(() => ideasFor(deck.name, color, deck.plan, deck.watchOut), [deck, color]);
  const deckRef = useMemo<ReplyDeckRef>(() => ({ name: deck.name, ucis: deck.baseUcis, color }), [deck, color]);
  const decks = useMemo(() => [deck.baseUcis, target.ucis], [deck.baseUcis, target.ucis]);

  const counts = useMemo(() => {
    const c = { new: 0, learning: 0, known: 0, review: 0 };
    for (const card of prep.deck) c[cardStatus(progress[card.key])] += 1;
    return c;
  }, [prep, progress]);
  const total = prep.deck.length;
  const met = total - counts.new;
  const due = useMemo(() => dueCards(prep, progress, color, decks).length, [prep, progress, color, decks]);

  const id = savedId(color, deck.baseUcis);
  const isSaved = saved.some((s) => s.id === id);
  const toggleSave = async () => {
    if (busy) return;
    setBusy(true);
    setSaveError('');
    try {
      if (isSaved) await removeSaved(id);
      else await saveOpening(tree, { name: deck.name, ucis: deck.baseUcis, color });
    } catch (err) {
      console.error(err);
      setSaveError('Could not update saved openings in local storage.');
    } finally {
      setBusy(false);
    }
  };

  type Begin = TrainerStart extends infer T ? (T extends unknown ? Omit<T, 'nonce'> : never) : never;
  const practise = useCallback((s: Begin) => {
    setStart((prev) => ({ ...s, nonce: prev.nonce + 1 }) as TrainerStart);
    setView('practice');
  }, []);
  const openGame = useCallback((launch: PlayLaunch | null) => {
    setPlayLaunch(launch);
    setView('play');
  }, []);

  const playRequest: PlayRequest = useMemo(
    () => ({ ...(playLaunch ?? { ucis: deck.baseUcis, color, name: deck.name }), nonce: Date.now() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playLaunch, deck, color, view === 'play']
  );
  const exploreRequest = useMemo(() => ({ ucis: deck.baseUcis, color, nonce: Date.now() }), [deck.baseUcis, color]);

  if (total === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 bg-[#161512] text-center px-6">
        <div className="text-sm font-bold text-white">The opening book has no lines from this position.</div>
        <button onClick={onBack} className="px-3 py-1.5 rounded-lg bg-[#262522] text-xs font-bold text-zinc-100 cursor-pointer">
          Back to openings
        </button>
      </div>
    );
  }

  const otherSide = sideName(color === 'w' ? 'b' : 'w');
  const headBtn = 'px-3 py-2 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer shrink-0';

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#161512] text-[#e8e6e1]">
      <header className="shrink-0 border-b border-white/[0.07] bg-[#1b1a17]">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <button onClick={onBack} className={headBtn} aria-label="Back to openings">
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Openings</span>
          </button>
          <h1 className="min-w-0 flex-1 text-base sm:text-lg font-extrabold text-white truncate leading-tight">{deck.name}</h1>
          <button
            onClick={() => {
              setColor(color === 'w' ? 'b' : 'w');
              practise({ kind: 'fresh' });
            }}
            className={headBtn}
            title={`Practise as ${otherSide}`}
            aria-label={`You play ${sideName(color)}. Practise as ${otherSide} instead`}
          >
            <span className={`w-3 h-3 rounded-sm border border-white/40 ${color === 'w' ? 'bg-white' : 'bg-black'}`} aria-hidden="true" />
            <span className="hidden sm:inline">{sideName(color)}</span>
            <RefreshCw className="w-3 h-3 text-zinc-400" />
          </button>
          <button
            onClick={() => void toggleSave()}
            className={headBtn}
            aria-pressed={isSaved}
            title={isSaved ? 'Remove from my openings' : 'Add to my openings'}
            aria-label={isSaved ? 'Remove from my openings' : 'Add to my openings'}
          >
            <Star className={`w-4 h-4 ${isSaved ? 'fill-amber-300 text-amber-300' : 'text-zinc-300'}`} />
          </button>
          <nav aria-label="Ways to learn this opening" className="w-full md:w-auto grid grid-cols-5 md:flex rounded-lg bg-[#161512] p-0.5">
            {VIEWS.map((v) => (
              <button
                key={v.id}
                aria-current={view === v.id ? 'page' : undefined}
                onClick={() => (v.id === 'play' ? view !== 'play' && openGame(null) : setView(v.id))}
                className={`px-1 md:px-3 py-2 rounded-md text-xs font-bold whitespace-nowrap cursor-pointer ${view === v.id ? 'bg-[#33312d] text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
              >
                {v.label}
              </button>
            ))}
          </nav>
        </div>
        {saveError && <p className="max-w-6xl mx-auto px-4 pb-2 text-xs text-rose-400">{saveError}</p>}
      </header>

      {view === 'play' || view === 'explore' ? (
        <div className="flex-1 min-h-0">
          <Suspense fallback={null}>
            {view === 'play' ? (
              <OpeningPlayView active request={playRequest} onNemesisUpdated={onNemesisUpdated} onBrowse={onBack} onReviewGame={onReviewGame} />
            ) : (
              <OpeningExplorerView request={exploreRequest} onPlay={openGame} />
            )}
          </Suspense>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 py-3 lg:py-4 space-y-3 lg:space-y-4">
            {view !== 'games' && (
              <div className="flex items-center justify-between gap-4 h-5 text-xs whitespace-nowrap">
                <span className="text-zinc-300">
                  <strong className="text-white">{met}</strong> of {total} positions seen,{' '}
                  <strong className="text-[#9ad163]">{counts.known}</strong> known
                </span>
                <div className="hidden sm:flex flex-1 h-1.5 rounded-full bg-[#2b2a26] overflow-hidden" aria-hidden="true">
                  <div className="bg-[#81b64c]" style={{ width: `${(counts.known / total) * 100}%` }} />
                  <div className="bg-[#81b64c]/40" style={{ width: `${((met - counts.known) / total) * 100}%` }} />
                </div>
                {due > 0 && (
                  <button onClick={() => practise({ kind: 'review' })} className="font-bold text-amber-300 hover:underline cursor-pointer">
                    Review {due} now
                  </button>
                )}
              </div>
            )}
            {view === 'practice' && (
              <OpeningTrainer
                key={color}
                prep={prep}
                color={color}
                deckRef={deckRef}
                decks={decks}
                ideas={ideas}
                start={start}
                progress={progress}
                onProgress={setProgress}
                onChoose={(fen, uci) => setChoices(saveChoice(color, fen, uci))}
                onPlayGame={(ucis) => openGame({ ucis, color, name: deck.name })}
              />
            )}
            {view === 'pictures' && (
              <PictureGuide prep={prep} color={color} progress={progress} onPractise={(card) => practise({ kind: 'card', card })} />
            )}
            {view === 'games' && (
              <MyGamesPane
                root={prep.afterOpening}
                deck={deck}
                onPractise={(moves) => practise({ kind: 'moves', moves })}
                onSchedule={(ids) => setProgress(scheduleCards(ids, deckRef))}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
