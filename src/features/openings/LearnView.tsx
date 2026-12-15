import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  GraduationCap,
  Layers,
  Puzzle,
  RotateCcw,
  Search,
  Sparkles,
  Swords,
  Target,
  Users,
  X,
} from 'lucide-react';
import type { Color } from '../../types/chess';
import { getOpeningInfo } from '../../data/openingEncyclopedia';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { loadOpeningTree, type OpeningTree } from '../../data/openingTree';
import { playMoveSound, tryMove, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { SOUND_TOLERANCE_CP, verdict } from './openingStats';
import {
  buildVariationDeck,
  buildLesson,
  extendShortDeck,
  developmentChecklist,
  explainBookMove,
  searchOpenings,
  sideName,
  orderVariationsForLearning,
  type ChecklistItem,
  type VariationDeck,
  type VariationLine,
} from './learn';
import { OPENING_PLAYBOOKS } from './playbooks';
import { loadAllMastery, markVariationStudied, type VariationMastery } from './mastery';
import { VariationQuizPane } from './VariationQuizPane';
import { ReplyTrainerPane } from './ReplyTrainerPane';
import { takePendingReplyLaunch } from './replyStore';
import type { PlayLaunch } from './courses';
import {
  BRACKETS,
  fetchHuman,
  getBracketId,
  setBracketId,
  type ExplorerResult,
  type HumanMove,
} from './humanExplorer';

export interface LearnRequest extends PlayLaunch {
  nonce: number;
  /** Where to land when launched from Courses: the full Variation Deck, a specific walkthrough, or straight into Move-1 Quiz! */
  mode?: 'deck' | 'lesson' | 'quiz';
  variationId?: string;
}

interface Props {
  request: LearnRequest | null;
  onPlay: (launch: PlayLaunch) => void;
}

type View = 'pick' | 'deck' | 'lesson' | 'quiz' | 'replies' | 'preparing';

const START_FEN = new Chess().fen();

function replayUcis(ucis: string[]): { fen: string; last: [string, string] | null; sans: { ply: number; color: Color; san: string }[] } {
  const ch = new Chess();
  let last: [string, string] | null = null;
  const sans: { ply: number; color: Color; san: string }[] = [];
  for (const u of ucis) {
    const m = tryMoveUci(ch, u);
    if (!m) break;
    last = [m.from, m.to];
    sans.push({ ply: sans.length + 1, color: m.color as Color, san: m.san });
  }
  return { fen: ch.fen(), last, sans };
}

function formatLinePreview(ucis: string[], maxPlies = 10): string {
  const ch = new Chess();
  const out: string[] = [];
  for (let i = 0; i < Math.min(ucis.length, maxPlies); i++) {
    const m = tryMoveUci(ch, ucis[i]);
    if (!m) break;
    out.push(m.color === 'w' ? `${Math.floor(i / 2) + 1}.${m.san}` : m.san);
  }
  return out.join(' ') + (ucis.length > maxPlies ? ' …' : '');
}

export const LearnView: React.FC<Props> = ({ request, onPlay }) => {
  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');
  const [view, setView] = useState<View>('pick');
  const [color, setColor] = useState<Color>('b');

  // Non-destructive explorer history so ← / → lets you step back and forward freely!
  const [history, setHistory] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);

  const [deck, setDeck] = useState<VariationDeck | null>(null);
  const [preparingDeck, setPreparingDeck] = useState(false);
  const preparationId = useRef(0);
  const [activeVarIdx, setActiveVarIdx] = useState(0);
  const [quizVariations, setQuizVariations] = useState<VariationLine[]>([]);
  const [replyTab, setReplyTab] = useState<'map' | 'drill'>('map');
  const [mastery, setMastery] = useState<Record<string, VariationMastery>>(loadAllMastery);
  const lastNonce = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadOpeningTree()
      .then((t) => !cancelled && setTree(t))
      .catch(() => !cancelled && setLoadError('Could not load the opening book.'));
    return () => {
      cancelled = true;
    };
  }, []);

  const prepareDeck = useCallback(async (targetDeck: VariationDeck): Promise<VariationDeck> => {
    const id = ++preparationId.current;
    if (!tree || !targetDeck.variations.some((variation) => variation.steps.length < 10)) {
      setPreparingDeck(false);
      setDeck(targetDeck);
      return targetDeck;
    }
    setPreparingDeck(true);
    try {
      const prepared = await extendShortDeck(tree, targetDeck);
      if (id === preparationId.current) {
        setDeck(prepared);
        setPreparingDeck(false);
      }
      return prepared;
    } catch (error) {
      console.error('Could not extend a short opening line:', error);
      if (id === preparationId.current) setPreparingDeck(false);
      return targetDeck;
    }
  }, [tree]);

  const openDeck = useCallback(
    (baseUcis: string[], c: Color, name?: string) => {
      if (!tree) return;
      const built = buildVariationDeck(tree, baseUcis, c, name);
      if (built.variations.length === 0) return;
      setColor(built.color);
      setDeck(built);
      setActiveVarIdx(0);
      setView('deck');
      void prepareDeck(built);
    },
    [tree, prepareDeck]
  );

  const startQuiz = useCallback(
    async (targetDeck: VariationDeck, lines?: VariationLine[]) => {
      setView('preparing');
      const prepared = await prepareDeck(targetDeck);
      const requestedIds = new Set(lines?.map((line) => line.id) ?? []);
      const list = lines && lines.length > 0
        ? prepared.variations.filter((variation) => [...requestedIds].some((id) => variation.id === id || variation.id.startsWith(`${id}:engine:`)))
        : orderVariationsForLearning(prepared.variations);
      if (list.length === 0) return;
      setDeck(prepared);
      setColor(prepared.color);
      setQuizVariations(list);
      setView('quiz');
    },
    [prepareDeck]
  );

  const openCoach = useCallback(
    (baseUcis: string[], c: Color, name?: string) => {
      if (!tree) return;
      const built = buildVariationDeck(tree, baseUcis, c, name);
      if (built.variations.length > 0) void startQuiz(built);
    },
    [tree, startQuiz]
  );

  // Launched from a Course page: open its Variation Deck, a specific lesson, or jump straight into Move-1 Quiz!
  useEffect(() => {
    if (!tree || !request || lastNonce.current === request.nonce) return;
    lastNonce.current = request.nonce;
    setHistory(request.ucis);
    setCursor(request.ucis.length);
    const built = buildVariationDeck(tree, request.ucis, request.color, request.name);
    if (built.variations.length === 0) return;
    setColor(built.color);
    setDeck(built);
    const matchIdx = request.variationId
      ? Math.max(0, built.variations.findIndex((v) => v.id === request.variationId))
      : 0;
    setActiveVarIdx(matchIdx);
    if (request.mode === 'quiz') {
      const targetLines = request.variationId
        ? built.variations.filter((v) => v.id === request.variationId)
        : orderVariationsForLearning(built.variations);
      void startQuiz(built, targetLines.length > 0 ? targetLines : built.variations);
    } else if (request.mode === 'lesson') {
      setView('lesson');
      void prepareDeck(built).then((prepared) => {
        if (request.variationId) {
          const idx = prepared.variations.findIndex((v) => v.id === request.variationId || v.id.startsWith(`${request.variationId}:engine:`));
          if (idx >= 0) setActiveVarIdx(idx);
        }
      });
    } else {
      setView('deck');
      void prepareDeck(built);
    }
  }, [tree, request, prepareDeck, startQuiz]);

  // Launched from the dashboard's "positions due today": open the drill for that opening.
  useEffect(() => {
    if (!tree) return;
    const launch = takePendingReplyLaunch();
    if (!launch) return;
    const built = buildVariationDeck(tree, launch.deck.ucis, launch.deck.color, launch.deck.name);
    if (built.variations.length === 0) return;
    setColor(built.color);
    setDeck(built);
    setReplyTab(launch.tab);
    setView('replies');
  }, [tree]);

  if (loadError)
    return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;
  if (!tree)
    return (
      <div className="h-full flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );

  if (view === 'preparing')
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 bg-[#161512] text-center px-6">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
        <div className="text-sm font-bold text-white">Building a full lesson</div>
        <p className="max-w-sm text-xs text-zinc-400">This opening has little recorded theory. Stockfish is finding a few playable continuations so you can learn more than its first move.</p>
      </div>
    );

  if (view === 'quiz' && deck) {
    return (
      <VariationQuizPane
        key={`${deck.name}-${quizVariations.map((v) => v.id).join(',')}`}
        deck={deck}
        variations={quizVariations}
        mastery={mastery}
        onMasteryChange={setMastery}
        onExit={() => setView('deck')}
        onPlayFullGame={() => onPlay({ ucis: deck.baseUcis, color: deck.color, name: deck.name })}
      />
    );
  }

  if (view === 'replies' && deck) {
    return (
      <ReplyTrainerPane
        key={`${deck.name}-${deck.color}-${deck.baseUcis.join('')}`}
        tree={tree}
        deck={deck}
        initialTab={replyTab}
        onExit={() => setView('deck')}
        onPlayFullGame={() => onPlay({ ucis: deck.baseUcis, color: deck.color, name: deck.name })}
      />
    );
  }

  if (view === 'lesson' && deck) {
    const variation = deck.variations[activeVarIdx] ?? deck.variations[0];
    if (variation) {
      return (
        <LessonPane
          key={variation.id}
          deck={deck}
          variation={variation}
          variationIndex={activeVarIdx}
          onBack={() => setView('deck')}
          onSelectVariation={(idx) => setActiveVarIdx(idx)}
          onDrillThis={() => startQuiz(deck, [variation])}
          onQuizAll={() => startQuiz(deck)}
          onStudied={() => setMastery(markVariationStudied(variation.id))}
          onTryAlternative={(uci, ply) => {
            const prefix = [...variation.ucis.slice(0, ply - 1), uci];
            const steps = buildLesson(tree, prefix, deck.color, Math.max(16, variation.steps.length));
            const move = tryMoveUci(new Chess(steps[ply - 1]?.fenBefore ?? START_FEN), uci);
            const branch: VariationLine = {
              ...variation,
              id: `${variation.id}:branch:${uci}`,
              title: `Explore ${move?.san ?? uci}`,
              subtitle: `See how the line changes after ${move?.san ?? uci}.`,
              tag: 'Sideline',
              ucis: steps.map((step) => step.uci),
              steps,
              branchPly: ply,
            };
            setDeck((current) => current ? { ...current, variations: [...current.variations, branch] } : current);
            setActiveVarIdx(deck.variations.length);
          }}
        />
      );
    }
  }

  if (view === 'deck' && deck) {
    return (
      <DeckPane
        deck={deck}
        mastery={mastery}
        preparing={preparingDeck}
        onBack={() => setView('pick')}
        onStudy={(idx) => {
          setActiveVarIdx(idx);
          setView('lesson');
        }}
        onDrillOne={(v) => startQuiz(deck, [v])}
        onQuizAll={() => startQuiz(deck)}
        onReplyMap={() => {
          setReplyTab('map');
          setView('replies');
        }}
        onReplyDrill={() => {
          setReplyTab('drill');
          setView('replies');
        }}
        onReviewDue={() => {
          const due = deck.variations.filter((v) => {
            const record = mastery[v.id];
            return !!record && record.status !== 'new' && record.dueAt <= Date.now();
          });
          startQuiz(deck, orderVariationsForLearning(due));
        }}
        onQuizUnmastered={() => {
          const remaining = deck.variations.filter((v) => mastery[v.id]?.status !== 'mastered');
          startQuiz(deck, remaining.length > 0 ? remaining : deck.variations);
        }}
        onPlayFullGame={() => onPlay({ ucis: deck.baseUcis, color: deck.color, name: deck.name })}
      />
    );
  }

  return (
    <PickPane
      tree={tree}
      color={color}
      setColor={(c) => {
        setColor(c);
        setHistory([]);
        setCursor(0);
      }}
      history={history}
      cursor={cursor}
      setCursor={setCursor}
      onPlayExploreMove={(uci) => {
        setHistory((prev) => {
          if (prev[cursor] === uci) return prev;
          return [...prev.slice(0, cursor), uci];
        });
        setCursor((c) => c + 1);
      }}
      onResetExplore={() => {
        setHistory([]);
        setCursor(0);
      }}
      onOpenDeck={(baseUcis, c, name) => openDeck(baseUcis, c, name)}
      onOpenCoach={(baseUcis, c, name) => void openCoach(baseUcis, c, name)}
        onQuickQuiz={(baseUcis, c, name) => {
        const built = buildVariationDeck(tree, baseUcis, c, name);
          startQuiz(built);
      }}
    />
  );
};

// ─────────────────────────────── shared bits ───────────────────────────────

const Checklist: React.FC<{ items: ChecklistItem[]; title?: string }> = ({ items, title = 'Still to bring out' }) => (
  <div>
    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">{title}</div>
    <div className="flex flex-wrap gap-1.5">
      {items.map((it) => (
        <span
          key={it.label}
          className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border ${
            it.done
              ? 'bg-[#81b64c]/10 border-[#81b64c]/30 text-[#9ad163]'
              : 'bg-[#262522] border-white/[0.08] text-zinc-300'
          }`}
        >
          {it.done ? <Check className="w-3 h-3" /> : <span className="w-3 h-3 rounded-full border border-zinc-500" />}
          {it.label}
        </span>
      ))}
    </div>
  </div>
);

const Shell: React.FC<{
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  board: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, onBack, backLabel = 'Back', board, children }) => (
  <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
    <div className="max-w-6xl mx-auto p-4 lg:p-6">
      <div className="flex items-center gap-3 mb-4">
        {onBack && (
          <button
            onClick={onBack}
            className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> {backLabel}
          </button>
        )}
        <div className="min-w-0">
          <h2 className="text-base font-extrabold text-white truncate">{title}</h2>
          {subtitle && <p className="text-[11px] text-zinc-400 truncate">{subtitle}</p>}
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] gap-5 items-start">
        <div className="w-full max-w-[520px] mx-auto lg:mx-0">{board}</div>
        <div className="space-y-3 min-w-0">{children}</div>
      </div>
    </div>
  </div>
);

const Card: React.FC<{ tone?: 'plain' | 'good' | 'bad' | 'info'; children: React.ReactNode }> = ({
  tone = 'plain',
  children,
}) => (
  <div
    className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${
      tone === 'good'
        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
        : tone === 'bad'
        ? 'bg-rose-500/10 border-rose-500/30 text-rose-100'
        : tone === 'info'
        ? 'bg-sky-500/10 border-sky-500/25 text-sky-100'
        : 'bg-[#1e1d1a] border-white/[0.07] text-zinc-200'
    }`}
  >
    {children}
  </div>
);

const Btn: React.FC<{
  onClick: () => void;
  children: React.ReactNode;
  primary?: boolean;
  disabled?: boolean;
  title?: string;
}> = ({ onClick, children, primary, disabled, title }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    title={title}
    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default ${
      primary ? 'bg-[#81b64c] hover:bg-[#8fc455] text-[#161512]' : 'bg-[#262522] hover:bg-[#33312d] text-zinc-100'
    }`}
  >
    {children}
  </button>
);

const TagPill: React.FC<{ tag: VariationLine['tag'] }> = ({ tag }) => {
  const cls =
    tag === 'Trap'
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : tag === 'Main Line'
      ? 'bg-[#81b64c]/15 text-[#9ad163] border-[#81b64c]/30'
      : tag === 'Refutation'
      ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
      : 'bg-sky-500/15 text-sky-300 border-sky-500/25';
  return <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${cls}`}>{tag}</span>;
};

// ─────────────────────────────── picker & explorer ───────────────────────────────

const HumanBar: React.FC<{ m: HumanMove; color: Color }> = ({ m, color }) => {
  const t = Math.max(1, m.white + m.draws + m.black);
  const mine = color === 'w' ? m.white : m.black;
  const theirs = color === 'w' ? m.black : m.white;
  return (
    <div className="mt-2" title="Real players at this rating">
      <div className="flex items-center justify-between text-[10px] text-zinc-400 mb-1">
        <span>
          <b className="text-sky-300">{m.pct.toFixed(m.pct < 10 ? 1 : 0)}%</b> of players choose this
        </span>
        <span>
          you win {Math.round((mine / t) * 100)}% · draw {Math.round((m.draws / t) * 100)}% · lose{' '}
          {Math.round((theirs / t) * 100)}%
        </span>
      </div>
      <div className="flex h-1.5 rounded-full overflow-hidden bg-[#2b2a26]">
        <div className="bg-[#81b64c]" style={{ width: `${(mine / t) * 100}%` }} />
        <div className="bg-zinc-500" style={{ width: `${(m.draws / t) * 100}%` }} />
        <div className="bg-rose-500/80" style={{ width: `${(theirs / t) * 100}%` }} />
      </div>
    </div>
  );
};

interface PositionOpeningRecommendation {
  name: string;
  firstMove: string;
  path: string[];
}

/** Find named opening positions reachable after one candidate move for the selected colour. */
function recommendFromPosition(tree: OpeningTree, node: number | null, fen: string, color: Color): PositionOpeningRecommendation[] {
  if (node === null) return [];
  const turn = tree.turnAt(node);
  const opponentRoots = turn === color
    ? [{ node, path: [] as string[] }]
    : [...tree.children(node)].sort((a, b) => b.size - a.size).slice(0, 5).map((move) => ({ node: move.node, path: [move.uci] }));
  const found = new Map<string, PositionOpeningRecommendation>();

  const deepestName = (start: number, path: string[], firstMove: string) => {
    const matches: { name: string; path: string[]; depth: number }[] = [];
    const visit = (at: number, line: string[], depth: number) => {
      const entry = tree.nameAt(at);
      if (entry) {
        const info = getOpeningInfo(entry.n, { defaultColor: color });
        const ownerPrefix = color === 'w' ? 'White' : 'Black';
        if (info.role.startsWith(ownerPrefix)) matches.push({ name: entry.n, path: line, depth });
      }
      if (depth >= 5) return;
      for (const child of [...tree.children(at)].sort((a, b) => b.size - a.size).slice(0, 3)) {
        visit(child.node, [...line, child.uci], depth + 1);
      }
    };
    visit(start, path, 0);
    const best = matches.sort((a, b) => b.depth - a.depth)[0];
    return best ? { name: best.name, firstMove, path: best.path } : null;
  };

  for (const root of opponentRoots) {
    const choices = [...tree.children(root.node)].sort((a, b) => b.size - a.size).slice(0, 8);
    for (const choice of choices) {
      const path = [...root.path, choice.uci];
      const beforeChoice = new Chess(fen);
      for (const uci of root.path) tryMoveUci(beforeChoice, uci);
      const recommendation = deepestName(choice.node, path, uciToSan(beforeChoice.fen(), choice.uci));
      if (recommendation && !found.has(recommendation.name)) found.set(recommendation.name, recommendation);
    }
  }
  return [...found.values()].slice(0, 6);
}

const PickPane: React.FC<{
  tree: OpeningTree;
  color: Color;
  setColor: (c: Color) => void;
  history: string[];
  cursor: number;
  setCursor: (c: number) => void;
  onPlayExploreMove: (uci: string) => void;
  onResetExplore: () => void;
  onOpenDeck: (baseUcis: string[], color: Color, name?: string) => void;
  onOpenCoach: (baseUcis: string[], color: Color, name?: string) => void;
  onQuickQuiz: (baseUcis: string[], color: Color, name?: string) => void;
}> = ({
  tree,
  color,
  setColor,
  history,
  cursor,
  setCursor,
  onPlayExploreMove,
  onResetExplore,
  onOpenDeck,
  onOpenCoach,
  onQuickQuiz,
}) => {
  const { boardTheme } = useAppStore();
  const [query, setQuery] = useState('');
  const searchHits = useMemo(() => searchOpenings(tree, query, 8), [tree, query]);

  const activePath = useMemo(() => history.slice(0, cursor), [history, cursor]);
  const { fen, last } = useMemo(() => replayUcis(activePath), [activePath]);
  const fullSans = useMemo(() => replayUcis(history).sans, [history]);
  const node = tree.walk(activePath);
  const turn = new Chess(fen).turn() as Color;
  const myTurn = turn === color;
  const recommendations = useMemo(() => recommendFromPosition(tree, node, fen, color), [tree, node, fen, color]);
  const kids = useMemo(() => (node === null ? [] : tree.children(node)), [tree, node]);
  const shown = useMemo(() => {
    const list = myTurn ? kids : [...kids].sort((a, b) => b.size - a.size);
    return list.slice(0, 8);
  }, [kids, myTurn]);
  const maxSize = Math.max(1, ...shown.map((k) => k.size));

  const currentOpening = useMemo(() => {
    for (let i = activePath.length; i >= 1; i--) {
      const n = tree.walk(activePath.slice(0, i));
      const entry = n !== null ? tree.nameAt(n) : null;
      if (entry) return entry;
    }
    return null;
  }, [tree, activePath]);

  // Arrow keys ← / → / Home / End to step back and forth through explored moves!
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'ArrowLeft') {
        if (cursor > 0) {
          setCursor(cursor - 1);
          e.preventDefault();
        }
      } else if (e.key === 'ArrowRight') {
        if (cursor < history.length) {
          setCursor(cursor + 1);
          e.preventDefault();
        }
      } else if (e.key === 'Home') {
        if (cursor > 0) {
          setCursor(0);
          e.preventDefault();
        }
      } else if (e.key === 'End') {
        if (cursor < history.length) {
          setCursor(history.length);
          e.preventDefault();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cursor, history.length, setCursor]);

  const [bracket, setBracket] = useState(getBracketId);
  const [human, setHuman] = useState<ExplorerResult | null>(null);
  useEffect(() => {
    let cancelled = false;
    setHuman(null);
    fetchHuman(fen, bracket).then((r) => !cancelled && setHuman(r));
    return () => {
      cancelled = true;
    };
  }, [fen, bracket]);
  const humanBy = useMemo(() => {
    const map = new Map<string, HumanMove>();
    if (human?.ok) for (const m of human.data.moves) map.set(m.uci, m);
    return map;
  }, [human]);

  const cards = useMemo(
    () =>
      shown.map((k) => {
        const ex = explainBookMove(fen, k.uci);
        return { k, ex };
      }),
    [shown, fen]
  );
  if (!myTurn && humanBy.size > 0) {
    cards.sort((a, b) => (humanBy.get(b.k.uci)?.pct ?? -1) - (humanBy.get(a.k.uci)?.pct ?? -1));
  }

  const handleBoardMove = (from: string, to: string, promotion?: string) => {
    const ch = new Chess(fen);
    const mv = tryMove(ch, from, to, promotion);
    if (!mv) return;
    playMoveSound(mv, mv.san.includes('+') || mv.san.includes('#'));
    onPlayExploreMove(`${mv.from}${mv.to}${mv.promotion ?? ''}`);
  };

  return (
    <Shell
      title="Learn an opening"
      subtitle="Pick a Coach Playbook, search any opening, or walk moves with ← → arrow keys to drill all variations from Move 1."
      board={
        <div className="space-y-2.5">
          <ChessBoardStage
            fen={fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={true}
            allowedColor="both"
            lastMove={last}
            onMove={handleBoardMove}
          />

          {/* Non-destructive step controls */}
          <div className="flex flex-wrap items-center gap-1.5">
            <Btn onClick={() => setCursor(0)} disabled={cursor === 0} title="Start (Home)">
              <ChevronsLeft className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => setCursor(Math.max(0, cursor - 1))} disabled={cursor === 0} title="Back (←)">
              <ChevronLeft className="w-4 h-4" /> Back
            </Btn>
            <Btn
              onClick={() => setCursor(Math.min(history.length, cursor + 1))}
              disabled={cursor >= history.length}
              title="Forward (→)"
            >
              <ChevronRight className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => setCursor(history.length)} disabled={cursor >= history.length} title="End (End)">
              <ChevronsRight className="w-4 h-4" />
            </Btn>
            <Btn onClick={onResetExplore} disabled={history.length === 0}>
              <RotateCcw className="w-3.5 h-3.5" /> Clear
            </Btn>
          </div>

          {fullSans.length > 0 && (
            <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[#1e1d1a] border border-white/[0.06] px-2.5 py-2">
              {fullSans.map((s) => (
                <button
                  key={s.ply}
                  onClick={() => setCursor(s.ply)}
                  className={`px-1.5 py-0.5 rounded text-[11px] font-mono cursor-pointer transition ${
                    s.ply === cursor
                      ? 'bg-[#81b64c] text-[#161512] font-bold'
                      : s.ply > cursor
                      ? 'text-zinc-500 hover:bg-white/5'
                      : 'text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  {s.color === 'w' && <span className="opacity-60 mr-0.5">{Math.ceil(s.ply / 2)}.</span>}
                  {s.san}
                </button>
              ))}
            </div>
          )}

          {currentOpening && (
            <div className="rounded-xl bg-[#81b64c]/10 border border-[#81b64c]/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ad163]">{currentOpening.e}</div>
                <div className="text-xs font-extrabold text-white truncate">{currentOpening.n}</div>
              </div>
              <div className="flex gap-1.5">
                <Btn primary onClick={() => onOpenDeck(activePath, color, currentOpening.n)}>
                  <Layers className="w-3.5 h-3.5" /> Variation Deck
                </Btn>
                <Btn onClick={() => onQuickQuiz(activePath, color, currentOpening.n)}>
                  <Puzzle className="w-3.5 h-3.5" /> Quiz All
                </Btn>
              </div>
            </div>
          )}
        </div>
      }
    >
      {/* Search any opening */}
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-3.5 space-y-2.5">
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, moves (1.d4 e5), trap (Fried Liver), or nickname…"
            className="w-full rounded-xl bg-[#161512] border border-white/10 pl-9 pr-8 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {query.trim() ? (
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {searchHits.length === 0 ? (
              <p className="text-xs text-zinc-500 px-1 py-2">No openings matched “{query}”.</p>
            ) : (
              searchHits.map((hit) => (
                <button
                  key={`${hit.name}-${hit.color}`}
                  onClick={() => {
                    setQuery('');
                    onOpenDeck(hit.ucis, hit.color, hit.name);
                  }}
                  className="w-full text-left rounded-xl px-3 py-2.5 bg-[#161512] hover:bg-[#252420] border border-white/[0.06] flex items-start gap-2.5 cursor-pointer transition"
                >
                  <span
                    className={`mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-extrabold shrink-0 ${
                      hit.color === 'w' ? 'bg-zinc-100 text-[#161512]' : 'bg-[#2a2925] text-zinc-100 border border-white/15'
                    }`}
                  >
                    {hit.color === 'w' ? '♔ W' : '♚ B'}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-white truncate">{hit.name}</span>
                      <span className="font-mono text-[10px] text-zinc-500">{hit.eco}</span>
                      {hit.hasPlaybook && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#81b64c]/20 text-[#9ad163] text-[9px] font-extrabold flex items-center gap-0.5">
                          <Bot className="w-2.5 h-2.5" /> Playbook
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400 line-clamp-1">{hit.whyPlay}</p>
                    {hit.reason && <div className="text-[10px] text-[#9ad163] truncate">{hit.reason}</div>}
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0 mt-1" />
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-[#81b64c]" /> Coach Playbooks (Full Variations + Traps)
            </div>
            <div className="flex flex-wrap gap-1.5">
              {OPENING_PLAYBOOKS.map((pb) => (
                <button
                  key={pb.name}
                  onClick={() => onOpenDeck(pb.baseUcis, pb.color, pb.name)}
                  className="px-2.5 py-1.5 rounded-xl bg-[#262522] hover:bg-[#312f2b] border border-white/[0.07] text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer transition"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      pb.color === 'w' ? 'bg-zinc-100' : 'bg-zinc-500 ring-1 ring-zinc-300'
                    }`}
                  />
                  {pb.name}
                  <span className="text-[10px] font-mono text-[#9ad163]">{pb.variations.length}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Color toggle & explorer header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">I play</span>
          {(['w', 'b'] as const).map((c) => (
            <button
              key={c}
              onClick={() => setColor(c)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                color === c ? 'bg-[#81b64c] text-[#161512]' : 'bg-[#262522] text-zinc-300 hover:bg-[#2f2d29]'
              }`}
            >
              {sideName(c)}
            </button>
          ))}
        </div>
        <span className="text-[10px] text-zinc-500 hidden sm:inline">
          Use <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">←</kbd>{' '}
          <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">→</kbd> to step moves
        </span>
      </div>

      <div className="rounded-2xl bg-[#1e1d1a] border border-[#81b64c]/25 p-3.5 space-y-2.5">
        <div>
          <div className="text-xs font-extrabold text-white">Openings for {sideName(color)} from this position</div>
          <p className="text-[10px] text-zinc-400 mt-0.5">
            {myTurn
              ? 'Choose a move for your side and see which named openings it can lead into.'
              : `The opponent moves first in this position; these are the ${sideName(color)} replies that lead into known openings.`}
          </p>
        </div>
        {recommendations.length === 0 ? (
          <p className="text-[11px] text-zinc-500">No named opening found from this position in the book. Try a move on the board or step back one move.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {recommendations.map((recommendation) => {
              const info = getOpeningInfo(recommendation.name, { defaultColor: color });
              const fullPath = [...activePath, ...recommendation.path];
              return (
                <button
                  key={`${recommendation.name}-${recommendation.path.join('-')}`}
                  onClick={() => onOpenCoach(fullPath, color, recommendation.name)}
                  className="text-left rounded-xl bg-[#161512] hover:bg-[#252420] border border-white/[0.07] p-3 cursor-pointer transition"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#81b64c]/15 text-[#9ad163]">{recommendation.firstMove}</span>
                    <span className="text-xs font-bold text-white truncate flex-1">{recommendation.name}</span>
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  </div>
                  <p className="mt-1.5 text-[10px] text-zinc-400 line-clamp-2">{info.whyPlay}</p>
                  <div className="mt-1.5 text-[10px] text-zinc-500 font-mono truncate">{formatLinePreview(fullPath, 10)}</div>
                  <div className="mt-2 text-[10px] font-bold text-[#9ad163]">Play it out with Coach from move 1</div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {myTurn && activePath.length > 0 && <Checklist items={developmentChecklist(fen, color)} />}

      {/* Lichess Human Explorer bracket selector */}
      <div className="rounded-xl bg-[#1a1917] border border-white/[0.06] px-3 py-2 flex flex-wrap items-center gap-2 text-[11px]">
        <span className="font-bold text-zinc-300 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-sky-400" /> Real players rated
        </span>
        <select
          value={bracket}
          onChange={(e) => {
            setBracket(e.target.value);
            setBracketId(e.target.value);
          }}
          className="bg-[#262522] border border-white/[0.08] rounded-md px-2 py-1 text-[11px] outline-none cursor-pointer"
        >
          {BRACKETS.map((b) => (
            <option key={b.id} value={b.id}>
              {b.label}
            </option>
          ))}
        </select>
        <span className="text-zinc-500">
          {human === null
            ? 'loading…'
            : human.ok
            ? `${human.data.total.toLocaleString()} games here`
            : human.reason === 'no-token'
            ? 'Add a free Lichess token in Settings for human frequencies.'
            : human.reason === 'rate-limited'
            ? 'Lichess is busy — try again in a minute.'
            : 'Offline — using built-in book popularity.'}
        </span>
      </div>

      {/* Candidate moves */}
      {node === null ? (
        <Card>This position is outside the opening book. Press ← to step back into book.</Card>
      ) : shown.length === 0 ? (
        <Card>
          End of this book branch. Open the Variation Deck or press ← to explore other replies.
        </Card>
      ) : (
        <div className="space-y-2">
          {cards.map(({ k, ex }, i) => {
            const v = verdict(k.eval, color);
            const dubious = k.delta < -SOUND_TOLERANCE_CP;
            const best = myTurn && i === 0 && !dubious;
            const info = k.name ? getOpeningInfo(k.name.n, { evalCp: k.eval }) : null;
            return (
              <div
                key={k.uci}
                onClick={() => onPlayExploreMove(k.uci)}
                className={`rounded-xl border px-3.5 py-3 cursor-pointer transition ${
                  best
                    ? 'bg-[#81b64c]/[0.07] border-[#81b64c]/40 hover:bg-[#81b64c]/[0.12]'
                    : 'bg-[#1e1d1a] border-white/[0.07] hover:bg-[#252420]'
                } ${dubious ? 'opacity-80' : ''}`}
              >
                <div className="flex items-center gap-2.5">
                  <span className="font-mono font-extrabold text-sm text-white w-14 shrink-0">{ex.san}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-zinc-100 truncate">
                      {k.name ? k.name.n : ex.headline || 'Book move'}
                    </div>
                    {k.name && ex.headline && <div className="text-[10px] text-zinc-500">{ex.headline}</div>}
                  </div>
                  {best && (
                    <span className="text-[10px] font-extrabold text-[#9ad163] bg-[#81b64c]/15 px-1.5 py-0.5 rounded">
                      Best
                    </span>
                  )}
                  {dubious && (
                    <span className="text-[10px] font-bold text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded">
                      Risky / Gambit
                    </span>
                  )}
                  {myTurn && (
                    <span className="text-[10px] font-semibold shrink-0" style={{ color: v.color }}>
                      {v.text}
                    </span>
                  )}
                  <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                </div>
                {ex.text && <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">{ex.text}</p>}
                {humanBy.get(k.uci) && <HumanBar m={humanBy.get(k.uci)!} color={color} />}
                {info && (
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-zinc-400 bg-[#161512]/80 rounded-lg px-2.5 py-1.5 border border-white/[0.04]">
                    <span className="font-mono text-zinc-300">
                      W {info.wdl[0]}% · D {info.wdl[1]}% · B {info.wdl[2]}%
                    </span>
                    <span className="text-zinc-500">·</span>
                    <span className="font-semibold text-[#9ad163]">{info.style}</span>
                  </div>
                )}
                {!myTurn && (
                  <div className="mt-2 h-1 rounded-full bg-[#2b2a26] overflow-hidden" title="How much theory follows">
                    <div className="h-full bg-sky-400/60" style={{ width: `${Math.max(6, (k.size / maxSize) * 100)}%` }} />
                  </div>
                )}
                <div className="mt-2.5 flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
                  <Btn primary onClick={() => onOpenDeck([...activePath, k.uci], color, k.name?.n)}>
                    <Layers className="w-3.5 h-3.5" /> Learn variations
                  </Btn>
                  <Btn onClick={() => onQuickQuiz([...activePath, k.uci], color, k.name?.n)}>
                    <Puzzle className="w-3.5 h-3.5" /> Quiz from Move 1
                  </Btn>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Shell>
  );
};

// ─────────────────────────────── Variation Deck (Opening Hub) ───────────────────────────────

const DeckPane: React.FC<{
  deck: VariationDeck;
  mastery: Record<string, VariationMastery>;
  preparing: boolean;
  onBack: () => void;
  onStudy: (index: number) => void;
  onDrillOne: (v: VariationLine) => void;
  onQuizAll: () => void;
  onReplyMap: () => void;
  onReplyDrill: () => void;
  onReviewDue: () => void;
  onQuizUnmastered: () => void;
  onPlayFullGame: () => void;
}> = ({ deck, mastery, preparing, onBack, onStudy, onDrillOne, onQuizAll, onReplyMap, onReplyDrill, onReviewDue, onQuizUnmastered, onPlayFullGame }) => {
  const { boardTheme } = useAppStore();
  const [previewIdx, setPreviewIdx] = useState(0);
  const orderedVariations = useMemo(() => orderVariationsForLearning(deck.variations), [deck.variations]);
  const previewVar = orderedVariations[previewIdx] ?? orderedVariations[0];
  const previewState = useMemo(() => replayUcis(previewVar?.ucis ?? deck.baseUcis), [previewVar, deck.baseUcis]);

  const masteredCount = deck.variations.filter((v) => mastery[v.id]?.status === 'mastered').length;
  const dueCount = deck.variations.filter((v) => {
    const record = mastery[v.id];
    return !!record && record.status !== 'new' && record.dueAt <= Date.now();
  }).length;
  const pct = Math.round((masteredCount / Math.max(1, deck.variations.length)) * 100);
  const deckInfo = useMemo(
    () => getOpeningInfo(deck.name, { defaultColor: deck.color }),
    [deck.name, deck.color]
  );

  return (
    <Shell
      title={`${deck.name}${deck.eco ? ` (${deck.eco})` : ''}`}
      subtitle={`You play ${sideName(deck.color)} · ${deck.variations.length} variation${deck.variations.length === 1 ? '' : 's'} · ${masteredCount} mastered`}
      onBack={onBack}
      backLabel="All Openings"
      board={
        <div className="space-y-3">
          <ChessBoardStage
            fen={previewState.fen}
            orientation={deck.color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={false}
            lastMove={previewState.last}
          />
          {previewVar && (
            <div className="rounded-xl bg-[#1e1d1a] border border-white/[0.07] p-3 text-xs space-y-1">
              <div className="flex items-center gap-2">
                <TagPill tag={previewVar.tag} />
                <span className="font-bold text-white truncate">{previewVar.title}</span>
              </div>
              <p className="text-[11px] text-zinc-400">{previewVar.subtitle}</p>
              <div className="text-[11px] font-mono text-zinc-300 pt-1">
                {formatLinePreview(previewVar.ucis, 16)}
              </div>
            </div>
          )}
        </div>
      }
    >
      {preparing ? (
        <Card tone="info">This opening has little recorded theory. Stockfish is adding several legal continuations so you have a full line to learn.</Card>
      ) : deck.generatedContinuation ? (
        <Card tone="info">The opening book ends early here. These extra lines are suggested by local Stockfish to give you more to practise; they are not recorded opening theory.</Card>
      ) : null}

      {/* Mastery & Coach Overview */}
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-[#81b64c]/20 border border-[#81b64c]/35 flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4 text-[#9ad163]" />
            </div>
            <div>
              <div className="text-xs font-extrabold text-white flex items-center gap-1.5">
                Opening Coach Plan
                {deck.curated && (
                  <span className="px-1.5 py-0.5 rounded bg-[#81b64c]/20 text-[#9ad163] text-[9px] font-extrabold uppercase">
                    Playbook
                  </span>
                )}
              </div>
              <div className="text-[11px] text-zinc-400">{masteredCount} of {deck.variations.length} variations mastered ({pct}%)</div>
            </div>
          </div>
        </div>

        <div className="h-2 rounded-full bg-[#161512] overflow-hidden">
          <div className="h-full bg-[#81b64c] transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>

        {/* Why Play This Opening — Concrete Main Weapon & Goals */}
        <div className="rounded-xl bg-[#161512] border border-[#81b64c]/25 p-3 space-y-2.5">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ad163] mb-0.5">
              Why play {deck.name}?
            </div>
            <p className="text-xs font-medium text-white leading-relaxed">{deckInfo.whyPlay}</p>
          </div>
          <div className="grid sm:grid-cols-3 gap-2">
            {deckInfo.keyGoals.map((g, i) => (
              <div key={g.label} className="rounded-lg bg-[#1e1d1a] border border-white/[0.06] p-2.5 space-y-0.5">
                <div className="text-[11px] font-extrabold text-zinc-100 flex items-center gap-1.5">
                  <span className="w-4 h-4 rounded bg-[#81b64c]/20 text-[#9ad163] text-[10px] font-mono font-bold flex items-center justify-center shrink-0">
                    {i + 1}
                  </span>
                  <span className="truncate">{g.label}</span>
                </div>
                <p className="text-[10px] text-zinc-400 leading-snug">{g.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <p className="text-xs text-zinc-300 leading-relaxed">
          <strong className="text-sky-300">Setup plan:</strong> {deck.plan}
        </p>
        <p className="text-[11px] text-zinc-400 leading-relaxed">
          <strong className="text-amber-300">Watch out:</strong> {deck.watchOut}
        </p>

        <div className="flex flex-wrap gap-2 pt-1">
          <Btn primary onClick={() => onStudy(0)} disabled={preparing}>
            <BookOpen className="w-3.5 h-3.5" /> Start with the idea
          </Btn>
          <Btn primary onClick={onReplyMap} disabled={preparing}>
            <Layers className="w-3.5 h-3.5" /> Reply map: what to play vs each move
          </Btn>
          <Btn onClick={onReplyDrill} disabled={preparing}>
            <Target className="w-3.5 h-3.5" /> Surprise drill (random replies)
          </Btn>
          <Btn onClick={onQuizAll} disabled={preparing}>
            <Puzzle className="w-3.5 h-3.5" /> Quiz all from Move 1
          </Btn>
          {dueCount > 0 && <Btn onClick={onReviewDue} disabled={preparing}><RotateCcw className="w-3.5 h-3.5" /> Review {dueCount} due</Btn>}
          {masteredCount > 0 && masteredCount < deck.variations.length && (
            <Btn onClick={onQuizUnmastered}>
              <Target className="w-3.5 h-3.5" /> Quiz Unmastered ({deck.variations.length - masteredCount})
            </Btn>
          )}
          <Btn onClick={onPlayFullGame} disabled={preparing}>
            <Swords className="w-3.5 h-3.5" /> Play Full Game
          </Btn>
        </div>
      </div>

      {/* Variation Deck Cards */}
      <div className="space-y-2">
        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">
          Opponent replies to know ({deck.variations.length}) · common lines first
        </div>
        {orderedVariations.map((v, idx) => {
          const m = mastery[v.id];
          const status = m?.status ?? 'new';
          return (
            <div
              key={v.id}
              onMouseEnter={() => setPreviewIdx(idx)}
              className={`rounded-xl border p-3.5 transition ${
                previewIdx === idx
                  ? 'bg-[#24231f] border-[#81b64c]/40'
                  : 'bg-[#1e1d1a] border-white/[0.07] hover:bg-[#23221e]'
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <TagPill tag={v.tag} />
                {v.source === 'engine' && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 text-[9px] font-extrabold uppercase">Suggested</span>
                )}
                {idx === 0 && v.opponentPopularity > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[9px] font-extrabold uppercase">Most faced</span>
                )}
                <span className="text-xs font-extrabold text-white flex-1 min-w-0 truncate">{v.title}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                    status === 'mastered'
                      ? 'bg-[#81b64c]/20 text-[#9ad163]'
                      : status === 'learning'
                      ? 'bg-sky-500/15 text-sky-300'
                      : 'bg-[#2a2925] text-zinc-400'
                  }`}
                >
                  {status === 'mastered' ? 'Mastered ✓' : status === 'learning' ? 'Learning' : 'New'}
                </span>
              </div>

              <p className="mt-1.5 text-[11px] text-zinc-400 leading-relaxed">{v.subtitle}</p>
              <div className="mt-1.5 text-[11px] font-mono text-zinc-500 truncate">
                {formatLinePreview(v.ucis, 12)}
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <Btn onClick={() => onStudy(deck.variations.findIndex((original) => original.id === v.id))} disabled={preparing}>
                  <BookOpen className="w-3.5 h-3.5" /> Study with Coach
                </Btn>
                <Btn primary={status !== 'mastered'} onClick={() => onDrillOne(v)} disabled={preparing}>
                  <Target className="w-3.5 h-3.5" /> Drill from Move 1
                </Btn>
                {v.branchPly && (
                  <span className="ml-auto text-[10px] text-zinc-500">
                    Branches on move {Math.ceil(v.branchPly / 2)}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Shell>
  );
};

// ─────────────────────────────── Guided Coach Walkthrough ───────────────────────────────

const LessonPane: React.FC<{
  deck: VariationDeck;
  variation: VariationLine;
  variationIndex: number;
  onBack: () => void;
  onSelectVariation: (idx: number) => void;
  onDrillThis: () => void;
  onQuizAll: () => void;
  onStudied: () => void;
  onTryAlternative: (uci: string, ply: number) => void;
}> = ({ deck, variation, variationIndex, onBack, onSelectVariation, onDrillThis, onQuizAll, onStudied, onTryAlternative }) => {
  const { boardTheme } = useAppStore();
  const { steps } = variation;
  const color = deck.color;
  const [idx, setIdx] = useState(0);
  const [showArrows, setShowArrows] = useState(true);
  const studiedRef = useRef(false);

  const done = idx >= steps.length;
  const cur = idx > 0 ? steps[idx - 1] : null;
  const next = steps[idx];
  const fen = cur ? cur.fenAfter : START_FEN;
  const last: [string, string] | null = cur ? [cur.uci.slice(0, 2), cur.uci.slice(2, 4)] : null;

  useEffect(() => {
    if (done && !studiedRef.current) {
      studiedRef.current = true;
      onStudied();
    }
  }, [done, onStudied]);

  const stepTo = useCallback(
    (target: number) => {
      const clamped = Math.max(0, Math.min(steps.length, target));
      setIdx((prev) => {
        if (clamped > prev && clamped > 0) {
          const s = steps[clamped - 1];
          const m = tryMoveUci(new Chess(s.fenBefore), s.uci);
          if (m) playMoveSound(m, m.san.includes('+') || m.san.includes('#'));
        }
        return clamped;
      });
    },
    [steps]
  );

  // Full desktop keyboard controls: ← / → / Space / Home / End!
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (e.key === 'ArrowLeft') {
        stepTo(idx - 1);
        e.preventDefault();
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        stepTo(idx + 1);
        e.preventDefault();
      } else if (e.key === 'Home') {
        stepTo(0);
        e.preventDefault();
      } else if (e.key === 'End') {
        stepTo(steps.length);
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [idx, steps.length, stepTo]);

  const arrows: BoardArrow[] = useMemo(() => {
    if (!showArrows || !cur) return [];
    return cur.arrows.map((a) => ({ from: a.from, to: a.to, color: a.color }));
  }, [showArrows, cur]);

  const myColorChecklist = developmentChecklist(fen, color);
  const hasNextVariation = variationIndex + 1 < deck.variations.length;

  return (
    <Shell
      title={`${deck.name} · ${variation.title}`}
      subtitle={`Variation ${variationIndex + 1} of ${deck.variations.length} · You play ${sideName(color)}`}
      onBack={onBack}
      backLabel="Variation Deck"
      board={
        <div className="space-y-2.5">
          <ChessBoardStage
            fen={fen}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={false}
            lastMove={last}
            customArrows={arrows}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <Btn onClick={() => stepTo(0)} disabled={idx === 0} title="Start (Home)">
              <ChevronsLeft className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => stepTo(idx - 1)} disabled={idx === 0} title="Previous move (←)">
              <ChevronLeft className="w-4 h-4" /> Back
            </Btn>
            <Btn primary onClick={() => stepTo(idx + 1)} disabled={done} title="Next move (→ or Space)">
              Next move <ChevronRight className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => stepTo(steps.length)} disabled={done} title="End (End)">
              <ChevronsRight className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => setShowArrows((v) => !v)}>
              <Sparkles className="w-3.5 h-3.5" /> Arrows: {showArrows ? 'ON' : 'OFF'}
            </Btn>
          </div>
          <p className="text-[10px] text-zinc-500">
            Desktop shortcuts: <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">←</kbd>{' '}
            <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">→</kbd> or{' '}
            <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">Space</kbd> to walk the line.
          </p>
        </div>
      }
    >
      {/* Coach Commentary Card */}
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-2.5">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-[#81b64c]/20 border border-[#81b64c]/35 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-[#9ad163]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Opening Coach</div>
            {cur ? (
              <div className="flex items-center gap-2">
                <span
                  className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded ${
                    cur.mine ? 'bg-[#81b64c]/20 text-[#9ad163]' : 'bg-sky-500/15 text-sky-300'
                  }`}
                >
                  {cur.mine ? 'You' : 'Opponent'}
                </span>
                <span className="font-mono font-extrabold text-sm text-white">
                  {Math.ceil(cur.ply / 2)}.{cur.color === 'b' ? '..' : ''}
                  {cur.san}
                </span>
                {cur.headline && <span className="text-xs text-zinc-300 truncate">· {cur.headline}</span>}
              </div>
            ) : (
              <div className="text-sm font-extrabold text-white">Ready to walk through from Move 1</div>
            )}
          </div>
          <TagPill tag={variation.tag} />
        </div>

        <p className="text-xs text-zinc-200 leading-relaxed">
          {cur
            ? cur.text
            : `${variation.subtitle} Press → (or Next move) to step through every move with Coach arrows explaining the threats and traps.`}
        </p>

        {cur && cur.alternatives.length > 0 && (
          <div className="pt-2 border-t border-white/[0.06]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-1">
              {cur.mine ? 'Other book moves here' : 'Other opponent replies here'}
            </div>
            <div className="flex flex-wrap gap-1.5">
                {cur.alternatives.map((a) => (
                  <button
                  key={a.uci}
                    onClick={() => onTryAlternative(a.uci, cur.ply)}
                    title="Try this move and follow the resulting line"
                  className={`px-2 py-0.5 rounded-md text-[11px] font-mono border ${
                    a.delta < -SOUND_TOLERANCE_CP
                        ? 'border-amber-500/25 text-amber-300/80 hover:bg-amber-500/10'
                        : 'border-white/[0.08] text-zinc-300 hover:bg-white/5'
                    } cursor-pointer`}
                >
                  {a.san}
                  {a.name ? ` · ${a.name.split(':').pop()?.trim()}` : ''}
                  </button>
              ))}
            </div>
              <p className="mt-2 text-[10px] text-zinc-500">Choose a reply to branch this lesson and see what follows.</p>
          </div>
        )}
      </div>

      {!done && next && (
        <Card>
          <span className="text-zinc-400">Up next: </span>
          {next.mine ? 'your move — think what you’d play before pressing →.' : 'opponent’s reply.'}
        </Card>
      )}

      {done && (
        <Card tone="good">
          <div className="text-sm font-extrabold text-white mb-1">Walkthrough complete!</div>
          <p>Now lock this line into muscle memory by drilling it from Move 1.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn primary onClick={onDrillThis}>
              <Target className="w-3.5 h-3.5" /> Drill this line (Move 1)
            </Btn>
            {hasNextVariation && (
              <Btn onClick={() => onSelectVariation(variationIndex + 1)}>
                Next variation <ChevronRight className="w-3.5 h-3.5" />
              </Btn>
            )}
            <Btn onClick={onQuizAll}>
              <Puzzle className="w-3.5 h-3.5" /> Quiz All Variations
            </Btn>
          </div>
        </Card>
      )}

      {/* Clickable move strip */}
      <div className="rounded-xl bg-[#1e1d1a] border border-white/[0.07] p-3.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 mb-2">
          Line moves (click any move or use ← →)
        </div>
        <div className="flex flex-wrap gap-1">
          <button
            onClick={() => stepTo(0)}
            className={`px-1.5 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
              idx === 0 ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:bg-white/5'
            }`}
          >
            Start
          </button>
          {steps.map((s, i) => (
            <button
              key={i}
              onClick={() => stepTo(i + 1)}
              className={`px-1.5 py-0.5 rounded text-[11px] font-mono cursor-pointer ${
                i === idx - 1 ? 'bg-[#81b64c] text-[#161512] font-bold' : 'text-zinc-300 hover:bg-[#2a2925]'
              }`}
            >
              {s.color === 'w' && <span className="opacity-60 mr-0.5">{Math.ceil(s.ply / 2)}.</span>}
              {s.san}
            </button>
          ))}
        </div>
      </div>

      <Checklist items={myColorChecklist} title="Your development" />

      {/* Quick switch between variations */}
      {deck.variations.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Btn onClick={onDrillThis}>
            <GraduationCap className="w-3.5 h-3.5" /> Drill this line
          </Btn>
          {hasNextVariation && (
            <Btn onClick={() => onSelectVariation(variationIndex + 1)}>
              Next: {deck.variations[variationIndex + 1].title.slice(0, 28)}… <ChevronRight className="w-3.5 h-3.5" />
            </Btn>
          )}
        </div>
      )}
    </Shell>
  );
};
