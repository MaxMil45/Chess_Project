import React, { useEffect, useMemo, useState } from 'react';
import { shortcutBlocked } from '../../utils/shortcuts';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Layers,
  RotateCcw,
  Search,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import type { Color } from '../../types/chess';
import { getOpeningInfo } from '../../data/openingEncyclopedia';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import type { OpeningTree } from '../../data/openingTree';
import { playMoveSound, tryMove, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { SOUND_TOLERANCE_CP, verdict } from './openingStats';
import {
  developmentChecklist,
  explainBookMove,
  searchOpenings,
  sideName,
  type ChecklistItem,
} from './learn';
import { OPENING_PLAYBOOKS } from './playbooks';
import {
  BRACKETS,
  fetchHuman,
  getBracketId,
  setBracketId,
  type ExplorerResult,
  type HumanMove,
} from './humanExplorer';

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

// ─────────────────────────────── Explore by moves ───────────────────────────────

export interface OpenOpening {
  ucis: string[];
  color: Color;
  name?: string;
}

/** Find an opening by playing moves on the board (with book + human stats), then open its page. */
export const ExploreView: React.FC<{ tree: OpeningTree; onOpen: (o: OpenOpening) => void }> = ({ tree, onOpen }) => {
  const [color, setColor] = useState<Color>('b');
  const [history, setHistory] = useState<string[]>([]);
  const [cursor, setCursor] = useState(0);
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
        setHistory((prev) => (prev[cursor] === uci ? prev : [...prev.slice(0, cursor), uci]));
        setCursor((c) => c + 1);
      }}
      onResetExplore={() => {
        setHistory([]);
        setCursor(0);
      }}
      onOpenDeck={(ucis, c, name) => onOpen({ ucis, color: c, name })}
    />
  );
};

const Checklist: React.FC<{ items: ChecklistItem[]; title?: string }> = ({ items, title = 'Still to bring out' }) => (
  <div>
    <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 mb-1.5">{title}</div>
    <div className="flex flex-wrap gap-1.5">
      {items.map((it) => (
        <span
          key={it.label}
          className={`px-2 py-1 rounded-md text-xs font-semibold flex items-center gap-1 border ${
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
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  board: React.ReactNode;
  children: React.ReactNode;
}> = ({ title, subtitle, onBack, backLabel = 'Back', board, children }) => (
  <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
    <div className="max-w-6xl mx-auto p-4 lg:p-6">
      {(title || onBack) && (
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
          {subtitle && <p className="text-xs text-zinc-400 truncate">{subtitle}</p>}
        </div>
      </div>
      )}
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
  ariaLabel?: string;
}> = ({ onClick, children, primary, disabled, title, ariaLabel }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={title}
    aria-label={ariaLabel}
    className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-40 disabled:cursor-default ${
      primary ? 'bg-[#81b64c] hover:bg-[#8fc455] text-[#161512]' : 'bg-[#262522] hover:bg-[#33312d] text-zinc-100'
    }`}
  >
    {children}
  </button>
);

// ─────────────────────────────── picker & explorer ───────────────────────────────

const HumanBar: React.FC<{ m: HumanMove; color: Color }> = ({ m, color }) => {
  const t = Math.max(1, m.white + m.draws + m.black);
  const mine = color === 'w' ? m.white : m.black;
  const theirs = color === 'w' ? m.black : m.white;
  return (
    <div className="mt-2" title="Real players at this rating">
      <div className="flex items-center justify-between text-[11px] text-zinc-400 mb-1">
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
      if (shortcutBlocked(e)) return;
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

  const cards = useMemo(() => {
    const list = shown.map((k) => {
      const ex = explainBookMove(fen, k.uci);
      return { k, ex };
    });
    if (!myTurn && humanBy.size > 0) {
      return [...list].sort((a, b) => (humanBy.get(b.k.uci)?.pct ?? -1) - (humanBy.get(a.k.uci)?.pct ?? -1));
    }
    return list;
  }, [shown, fen, myTurn, humanBy]);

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
            <Btn onClick={() => setCursor(0)} disabled={cursor === 0} title="Start (Home)" ariaLabel="Go to start">
              <ChevronsLeft className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => setCursor(Math.max(0, cursor - 1))} disabled={cursor === 0} title="Back (←)">
              <ChevronLeft className="w-4 h-4" /> Back
            </Btn>
            <Btn
              onClick={() => setCursor(Math.min(history.length, cursor + 1))}
              disabled={cursor >= history.length}
              title="Forward (→)"
              ariaLabel="Step forward"
            >
              <ChevronRight className="w-4 h-4" />
            </Btn>
            <Btn onClick={() => setCursor(history.length)} disabled={cursor >= history.length} title="End (End)" ariaLabel="Go to end">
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
                  className={`px-1.5 py-0.5 rounded text-xs font-mono cursor-pointer transition ${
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
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163]">{currentOpening.e}</div>
                <div className="text-xs font-extrabold text-white truncate">{currentOpening.n}</div>
              </div>
              <div className="flex gap-1.5">
                <Btn primary onClick={() => onOpenDeck(activePath, color, currentOpening.n)}>
                  <Layers className="w-3.5 h-3.5" /> Practise this opening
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
                    className={`mt-0.5 px-1.5 py-0.5 rounded text-[11px] font-extrabold shrink-0 ${
                      hit.color === 'w' ? 'bg-zinc-100 text-[#161512]' : 'bg-[#2a2925] text-zinc-100 border border-white/15'
                    }`}
                  >
                    {hit.color === 'w' ? '♔ W' : '♚ B'}
                  </span>
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-xs font-extrabold text-white truncate">{hit.name}</span>
                      <span className="font-mono text-[11px] text-zinc-500">{hit.eco}</span>
                      {hit.hasPlaybook && (
                        <span className="px-1.5 py-0.5 rounded-full bg-[#81b64c]/20 text-[#9ad163] text-[11px] font-extrabold flex items-center gap-0.5">
                          <Bot className="w-2.5 h-2.5" /> Playbook
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 line-clamp-1">{hit.whyPlay}</p>
                    {hit.reason && <div className="text-[11px] text-[#9ad163] truncate">{hit.reason}</div>}
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0 mt-1" />
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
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
                  <span className="text-[11px] font-mono text-[#9ad163]">{pb.variations.length}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Color toggle & explorer header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">I play</span>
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
        <span className="text-[11px] text-zinc-500 hidden sm:inline">
          Use <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">←</kbd>{' '}
          <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">→</kbd> to step moves
        </span>
      </div>

      <div className="rounded-2xl bg-[#1e1d1a] border border-[#81b64c]/25 p-3.5 space-y-2.5">
        <div>
          <div className="text-xs font-extrabold text-white">Openings for {sideName(color)} from this position</div>
          <p className="text-[11px] text-zinc-400 mt-0.5">
            {myTurn
              ? 'Choose a move for your side and see which named openings it can lead into.'
              : `The opponent moves first in this position; these are the ${sideName(color)} replies that lead into known openings.`}
          </p>
        </div>
        {recommendations.length === 0 ? (
          <p className="text-xs text-zinc-500">No named opening found from this position in the book. Try a move on the board or step back one move.</p>
        ) : (
          <div className="grid sm:grid-cols-2 gap-2">
            {recommendations.map((recommendation) => {
              const info = getOpeningInfo(recommendation.name, { defaultColor: color });
              const fullPath = [...activePath, ...recommendation.path];
              return (
                <button
                  key={`${recommendation.name}-${recommendation.path.join('-')}`}
                  onClick={() => onOpenDeck(fullPath, color, recommendation.name)}
                  className="text-left rounded-xl bg-[#161512] hover:bg-[#252420] border border-white/[0.07] p-3 cursor-pointer transition"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-[#81b64c]/15 text-[#9ad163]">{recommendation.firstMove}</span>
                    <span className="text-xs font-bold text-white truncate flex-1">{recommendation.name}</span>
                    <ChevronRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  </div>
                  <p className="mt-1.5 text-[11px] text-zinc-400 line-clamp-2">{info.whyPlay}</p>
                  <div className="mt-1.5 text-[11px] text-zinc-500 font-mono truncate">{formatLinePreview(fullPath, 10)}</div>
                  <div className="mt-2 text-[11px] font-bold text-[#9ad163]">Play it out with Coach from move 1</div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {myTurn && activePath.length > 0 && <Checklist items={developmentChecklist(fen, color)} />}

      {/* Lichess Human Explorer bracket selector */}
      <div className="rounded-xl bg-[#1a1917] border border-white/[0.06] px-3 py-2 flex flex-wrap items-center gap-2 text-xs">
        <span className="font-bold text-zinc-300 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-sky-400" /> Real players rated
        </span>
        <select
          value={bracket}
          onChange={(e) => {
            setBracket(e.target.value);
            setBracketId(e.target.value);
          }}
          className="bg-[#262522] border border-white/[0.08] rounded-md px-2 py-1 text-xs outline-none cursor-pointer"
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
          End of this book branch. Practise this opening or press ← to explore other replies.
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
                className={`rounded-xl border px-3.5 py-3 transition ${
                  best
                    ? 'bg-[#81b64c]/[0.07] border-[#81b64c]/40 hover:bg-[#81b64c]/[0.12]'
                    : 'bg-[#1e1d1a] border-white/[0.07] hover:bg-[#252420]'
                } ${dubious ? 'opacity-80' : ''}`}
              >
                <button
                  type="button"
                  onClick={() => onPlayExploreMove(k.uci)}
                  className="w-full text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-mono font-extrabold text-sm text-white w-14 shrink-0">{ex.san}</span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-zinc-100 truncate">
                        {k.name ? k.name.n : ex.headline || 'Book move'}
                      </div>
                      {k.name && ex.headline && <div className="text-[11px] text-zinc-500">{ex.headline}</div>}
                    </div>
                    {best && (
                      <span className="text-[11px] font-extrabold text-[#9ad163] bg-[#81b64c]/15 px-1.5 py-0.5 rounded">
                        Best
                      </span>
                    )}
                    {dubious && (
                      <span className="text-[11px] font-bold text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded">
                        Risky / Gambit
                      </span>
                    )}
                    {myTurn && (
                      <span className="text-[11px] font-semibold shrink-0" style={{ color: v.color }}>
                        {v.text}
                      </span>
                    )}
                    <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                  </div>
                  {ex.text && <p className="mt-1.5 text-xs text-zinc-400 leading-relaxed">{ex.text}</p>}
                  {humanBy.get(k.uci) && <HumanBar m={humanBy.get(k.uci)!} color={color} />}
                  {info && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400 bg-[#161512]/80 rounded-lg px-2.5 py-1.5 border border-white/[0.04]">
                      <span className="font-semibold text-[#9ad163]">{info.style}</span>
                    </div>
                  )}
                  {!myTurn && (
                    <div className="mt-2 h-1 rounded-full bg-[#2b2a26] overflow-hidden" title="How much theory follows">
                      <div className="h-full bg-sky-400/60" style={{ width: `${Math.max(6, (k.size / maxSize) * 100)}%` }} />
                    </div>
                  )}
                </button>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <Btn primary onClick={() => onOpenDeck([...activePath, k.uci], color, k.name?.n)}>
                    <Layers className="w-3.5 h-3.5" /> Practise this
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
