import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Compass,
  GitBranch,
  History,
  Info,
  ListChecks,
  Shuffle,
  Star,
  Swords,
  Users,
} from 'lucide-react';
import type { Color } from '../../types/chess';
import type { OpeningTree } from '../../data/openingTree';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { tryMoveUci } from '../../utils/chessHelpers';
import { getOpeningInfo } from '../../data/openingEncyclopedia';
import { buildVariationDeck } from './learn';
import { LessonsTab } from './LearnView';
import { ReplyTrainerPane, type ReplyTab } from './ReplyTrainerPane';
import { IdeasPane } from './IdeasPane';
import { ideasFor } from './openingIdeas';
import { loadAllMastery } from './mastery';
import { initReplyStore } from './replyStore';
import { buildRepertoire, collectCards, loadCardProgress, loadChoices, repertoireStats, type RepertoireStats } from './replyTrainer';
import { removeSaved, saveOpening, savedId, useSavedOpenings } from './savedOpenings';
import type { PlayRequest } from './OpeningPlayView';
import type { PlayLaunch } from './courses';
import type { ImportedGame } from '../review/chesscom';

const OpeningPlayView = lazy(() => import('./OpeningPlayView').then((m) => ({ default: m.OpeningPlayView })));
const OpeningExplorerView = lazy(() =>
  import('../explorer/OpeningExplorerView').then((m) => ({ default: m.OpeningExplorerView }))
);

export type OpeningTab = 'overview' | 'lessons' | ReplyTab | 'play' | 'explore';

export interface OpeningTarget {
  name: string;
  ucis: string[];
  color: Color;
  tab?: OpeningTab;
  /** Practise from exactly `ucis`, even if the opening's own lessons start elsewhere. */
  exact?: boolean;
  nonce: number;
}

const REPLY_TABS = new Set<OpeningTab>(['map', 'drill', 'quiz', 'games']);

/** The learning path, in order. Grouped so the flow reads left to right: learn it, train it, check it. */
const GROUPS: { label: string; tabs: { id: OpeningTab; label: string; Icon: React.FC<{ className?: string }> }[] }[] = [
  {
    label: 'Learn',
    tabs: [
      { id: 'overview', label: 'Overview', Icon: Info },
      { id: 'lessons', label: 'Lessons', Icon: BookOpen },
      { id: 'map', label: 'Reply map', Icon: GitBranch },
    ],
  },
  {
    label: 'Train',
    tabs: [
      { id: 'drill', label: 'Practice', Icon: Shuffle },
      { id: 'quiz', label: 'Quiz', Icon: ListChecks },
      { id: 'play', label: 'Play vs bot', Icon: Swords },
    ],
  },
  {
    label: 'Review',
    tabs: [
      { id: 'games', label: 'My games', Icon: History },
      { id: 'explore', label: 'Move tree', Icon: Compass },
    ],
  },
];

export const OpeningPage: React.FC<{
  tree: OpeningTree;
  target: OpeningTarget;
  onBack: () => void;
  onNemesisUpdated: () => void;
  onReviewGame?: (game: ImportedGame) => void;
}> = ({ tree, target, onBack, onNemesisUpdated, onReviewGame }) => {
  const [color, setColor] = useState<Color>(target.color);
  const [tab, setTabState] = useState<OpeningTab>(target.tab ?? 'overview');
  const [exact, setExact] = useState(target.exact ?? false);
  // Leaving the drill returns to the whole opening.
  const setTab = (t: OpeningTab) => {
    setTabState(t);
    if (t !== 'drill') setExact(false);
  };
  const [playLaunch, setPlayLaunch] = useState<PlayLaunch | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const saved = useSavedOpenings();

  // A new launch (e.g. from the dashboard) resets the page.
  useEffect(() => {
    setColor(target.color);
    setTabState(target.tab ?? 'overview');
    setExact(target.exact ?? false);
    setPlayLaunch(null);
  }, [target]);

  const deck = useMemo(() => buildVariationDeck(tree, target.ucis, color, target.name), [tree, target.ucis, target.name, color]);
  const trainerDeck = useMemo(
    () => (exact && color === target.color ? { ...deck, baseUcis: target.ucis } : deck),
    [deck, exact, color, target]
  );
  const info = useMemo(() => getOpeningInfo(target.name, { defaultColor: color }), [target.name, color]);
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

  const playRequest: PlayRequest = useMemo(
    () => ({ ...(playLaunch ?? { ucis: deck.baseUcis, color, name: deck.name }), nonce: Date.now() }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [playLaunch, deck.baseUcis, color, deck.name, tab === 'play']
  );
  const exploreRequest = useMemo(() => ({ ucis: deck.baseUcis, nonce: Date.now() }), [deck.baseUcis]);

  const goPlay = () => {
    setPlayLaunch(null);
    setTab('play');
  };

  if (deck.variations.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 bg-[#161512] text-center px-6">
        <div className="text-sm font-bold text-white">The opening book has no lines from this position.</div>
        <button onClick={onBack} className="px-3 py-1.5 rounded-lg bg-[#262522] text-xs font-bold text-zinc-100 cursor-pointer">
          Back to openings
        </button>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0 bg-[#161512] text-[#e8e6e1]">
      {/* Header: which opening, which side, saved or not */}
      <div className="shrink-0 border-b border-white/[0.07] bg-[#1b1a17]">
        <div className="max-w-6xl mx-auto px-3 sm:px-4 lg:px-6 pt-2.5 sm:pt-3 pb-2 space-y-2 sm:space-y-2.5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <button
              onClick={onBack}
              className="px-2 sm:px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1 cursor-pointer shrink-0"
              aria-label="Back to openings"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Openings</span>
            </button>
            <div className="min-w-0 flex-1">
              <h1 className="text-base sm:text-lg font-extrabold text-white truncate leading-tight">
                {deck.name}
                {deck.eco && <span className="ml-1.5 sm:ml-2 text-xs sm:text-xs font-mono font-semibold text-zinc-500">{deck.eco}</span>}
              </h1>
              <p className="hidden sm:block text-xs text-zinc-400 truncate">{info.tagline}</p>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 w-full sm:w-auto justify-between sm:justify-end">
              <div className="flex items-center gap-1 rounded-xl bg-[#161512] border border-white/[0.08] p-0.5 text-xs font-bold">
                {(['w', 'b'] as Color[]).map((c) => (
                  <button
                    key={c}
                    aria-pressed={color === c}
                    onClick={() => setColor(c)}
                    className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg flex items-center gap-1 cursor-pointer ${
                      color === c ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                    title={`Study this opening from ${c === 'w' ? "White's" : "Black's"} side`}
                  >
                    <span className="text-sm leading-none">{c === 'w' ? '♔' : '♚'}</span>
                    <span className="hidden sm:inline">I play </span>
                    {c === 'w' ? 'White' : 'Black'}
                  </button>
                ))}
              </div>
              <button
                onClick={() => void toggleSave()}
                disabled={busy}
                aria-pressed={isSaved}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 ${
                  isSaved ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30' : 'bg-[#262522] hover:bg-[#33312d] text-zinc-200'
                }`}
              >
                <Star className={`w-3.5 h-3.5 ${isSaved ? 'fill-current' : ''}`} />
                <span className="sm:hidden">{isSaved ? 'Saved' : 'Save'}</span>
                <span className="hidden sm:inline">{isSaved ? 'In my openings' : 'Add to my openings'}</span>
              </button>
            </div>
          </div>
          {saveError && <p className="text-xs text-rose-400">{saveError}</p>}

          {/* Learning path tabs */}
          <div
            role="tablist"
            aria-label="Opening study modes"
            className="grid grid-cols-4 gap-1 lg:flex lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-1.5"
          >
            {GROUPS.map((g, gi) => (
              <div key={g.label} className="contents lg:flex lg:items-center lg:gap-1 lg:shrink-0">
                {gi > 0 && <span className="hidden lg:block w-px h-5 bg-white/10 mr-2" />}
                <span className="hidden lg:inline text-[11px] font-extrabold uppercase tracking-wider text-zinc-500 mr-1">{g.label}</span>
                {g.tabs.map(({ id: tid, label, Icon }) => (
                  <button
                    key={tid}
                    role="tab"
                    aria-selected={tab === tid}
                    onClick={() => {
                      if (tid === 'play') setPlayLaunch(null);
                      setTab(tid);
                    }}
                    className={`px-1 lg:px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap transition ${
                      tab === tid ? 'bg-[#2c2a26] text-white ring-1 ring-[#81b64c]/50' : 'text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Icon className={`hidden sm:block w-3.5 h-3.5 ${tab === tid ? 'text-[#81b64c]' : ''}`} /> {label}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 min-h-0">
        {tab === 'overview' && (
          <OpeningOverview
            tree={tree}
            deckKey={`${color}|${deck.baseUcis.join(' ')}`}
            name={deck.name}
            baseUcis={deck.baseUcis}
            color={color}
            plan={deck.plan}
            watchOut={deck.watchOut}
            variationIds={deck.variations.map((v) => v.id)}
            onGo={setTab}
          />
        )}
        {tab === 'lessons' && <LessonsTab tree={tree} deck={deck} onReplyMap={() => setTab('map')} onPlay={goPlay} />}
        {REPLY_TABS.has(tab) && (
          <ReplyTrainerPane
            key={`${color}|${trainerDeck.baseUcis.join(' ')}`}
            tree={tree}
            deck={trainerDeck}
            embedded
            tab={tab as ReplyTab}
            onTabChange={(t) => setTab(t === 'ideas' ? 'overview' : t)}
            onPlayFullGame={goPlay}
          />
        )}
        {tab === 'play' && (
          <Suspense fallback={null}>
            <OpeningPlayView
              active
              request={playRequest}
              onNemesisUpdated={onNemesisUpdated}
              onBrowse={onBack}
              onReviewGame={onReviewGame}
            />
          </Suspense>
        )}
        {tab === 'explore' && (
          <Suspense fallback={null}>
            <OpeningExplorerView
              request={exploreRequest}
              onPlay={(launch) => {
                setPlayLaunch(launch);
                setTab('play');
              }}
            />
          </Suspense>
        )}
      </div>
    </div>
  );
};

// ─────────────────────────────── Overview ───────────────────────────────

function boardAfter(ucis: string[]): { fen: string; last: [string, string] | null } {
  const ch = new Chess();
  let last: [string, string] | null = null;
  for (const u of ucis) {
    const m = tryMoveUci(ch, u);
    if (!m) break;
    last = [m.from, m.to];
  }
  return { fen: ch.fen(), last };
}

const OpeningOverview: React.FC<{
  tree: OpeningTree;
  deckKey: string;
  name: string;
  baseUcis: string[];
  color: Color;
  plan: string;
  watchOut: string;
  variationIds: string[];
  onGo: (t: OpeningTab) => void;
}> = ({ tree, deckKey, name, baseUcis, color, plan, watchOut, variationIds, onGo }) => {
  const { boardTheme } = useAppStore();
  const info = useMemo(() => getOpeningInfo(name, { defaultColor: color }), [name, color]);
  const ideas = useMemo(() => ideasFor(name, color, plan, watchOut), [name, color, plan, watchOut]);
  const board = useMemo(() => boardAfter(baseUcis), [baseUcis]);
  const [reply, setReply] = useState<RepertoireStats | null>(null);

  const mastery = useMemo(() => loadAllMastery(), []);
  const lessonsDone = variationIds.filter((id) => mastery[id]?.status === 'mastered').length;

  useEffect(() => {
    let cancelled = false;
    void initReplyStore().then(() => {
      if (cancelled) return;
      const root = buildRepertoire(tree, baseUcis, color, loadChoices());
      setReply(root ? repertoireStats(collectCards(root), loadCardProgress()) : null);
    });
    return () => {
      cancelled = true;
    };
  }, [tree, deckKey, baseUcis, color]);

  const known = reply ? reply.solid + reply.learning : 0;
  const steps: { n: number; title: string; desc: string; status: string; done: boolean; tab: OpeningTab; cta: string }[] = [
    {
      n: 1,
      title: 'Understand the ideas',
      desc: 'The plan, where the pieces go, and the mistakes to avoid. Read the card below first.',
      status: ideas.generic ? 'General guidance' : 'Hand-written guide',
      done: false,
      tab: 'overview',
      cta: 'Read below',
    },
    {
      n: 2,
      title: 'Study the main lines',
      desc: 'Short lessons where the coach explains every move from move 1.',
      status: `${lessonsDone}/${variationIds.length} lines mastered`,
      done: variationIds.length > 0 && lessonsDone === variationIds.length,
      tab: 'lessons',
      cta: 'Open lessons',
    },
    {
      n: 3,
      title: 'Learn what to play against every reply',
      desc: 'The reply map: if they play this, you play that, and why.',
      status: reply ? `${known}/${reply.total} positions known` : '…',
      done: !!reply && reply.total > 0 && reply.solid === reply.total,
      tab: 'map',
      cta: 'Open reply map',
    },
    {
      n: 4,
      title: 'Practise until it sticks',
      desc: 'Random replies, off-book surprises and quick quizzes. Missed positions come back sooner.',
      status: reply ? (reply.due > 0 ? `${reply.due} due now` : reply.fresh > 0 ? `${reply.fresh} not practised yet` : 'Nothing due') : '…',
      done: !!reply && reply.due === 0 && reply.fresh === 0,
      tab: 'drill',
      cta: 'Practise',
    },
    {
      n: 5,
      title: 'Use it in a game',
      desc: 'Play a full game against the bot starting from this opening, then check your real games.',
      status: 'Any time',
      done: false,
      tab: 'play',
      cta: 'Play vs bot',
    },
  ];
  const next = steps.find((s) => !s.done && s.tab !== 'overview') ?? steps[4];

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-6xl mx-auto p-4 lg:p-6 grid grid-cols-1 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)] gap-5 items-start">
        {/* Left: position + facts */}
        <div className="space-y-3 w-full max-w-[420px] mx-auto lg:mx-0">
          <ChessBoardStage
            fen={board.fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={false}
            lastMove={board.last}
          />
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-3.5 space-y-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              <span className="px-2 py-0.5 rounded-full bg-[#262522] font-bold text-zinc-200">{info.style}</span>
              <span className="px-2 py-0.5 rounded-full bg-[#262522] font-bold text-zinc-200">{info.difficulty}</span>
              <span className="px-2 py-0.5 rounded-full bg-[#262522] font-bold text-zinc-200">{info.role}</span>
            </div>
            {info.famousPlayers.length > 0 && (
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1 mb-1">
                  <Users className="w-3 h-3" /> Played by
                </div>
                <div className="flex flex-wrap gap-1">
                  {info.famousPlayers.map((p) => (
                    <span key={p} className="px-2 py-0.5 rounded-md bg-[#262522] text-[11px] font-semibold text-zinc-200">
                      {p}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: why, the path, the ideas */}
        <div className="space-y-4 min-w-0">
          <div className="rounded-2xl bg-[#1e1d1a] border border-[#81b64c]/25 p-4 space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163]">Why play it</div>
            <p className="text-sm text-white leading-relaxed">{info.whyPlay}</p>
            <p className="text-xs text-zinc-400">Best for: {info.bestFor}</p>
          </div>

          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-extrabold text-white">Your path to learning it</div>
              <button
                onClick={() => onGo(next.tab)}
                className="px-3.5 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold cursor-pointer"
              >
                Next step: {next.cta}
              </button>
            </div>
            <div className="space-y-2">
              {steps.map((s) => (
                <div
                  key={s.n}
                  className={`rounded-xl p-3 flex items-start gap-3 ${s === next ? 'bg-[#81b64c]/[0.08] border border-[#81b64c]/30' : 'bg-[#161512]'}`}
                >
                  <span
                    className={`w-6 h-6 rounded-full text-xs font-extrabold flex items-center justify-center shrink-0 ${
                      s.done ? 'bg-[#81b64c] text-[#161512]' : 'bg-[#2a2925] text-zinc-300'
                    }`}
                  >
                    {s.done ? <Check className="w-3.5 h-3.5" /> : s.n}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-extrabold text-white">{s.title}</div>
                    <div className="text-xs text-zinc-400 leading-relaxed">{s.desc}</div>
                    <div className="text-[11px] font-bold text-zinc-500 mt-0.5">{s.status}</div>
                  </div>
                  {s.tab !== 'overview' && (
                    <button
                      onClick={() => onGo(s.tab)}
                      className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 cursor-pointer shrink-0"
                    >
                      {s.cta}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <IdeasPane ideas={ideas} onQuiz={() => onGo('quiz')} />
        </div>
      </div>
    </div>
  );
};
