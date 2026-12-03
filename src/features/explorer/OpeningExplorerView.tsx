import React, { useEffect, useMemo, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FlipVertical2,
  Layers,
  List,
  Swords,
  Info,
  ArrowDownUp,
  Play,
  GitBranch,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { evalToWhiteWinPercent } from '../../engine/moveClassifier';
import { db } from '../../db/database';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { loadOpeningTree, type NameEntry, type OpeningTree } from '../../data/openingTree';
import type { Color, OpeningRepertoire } from '../../types/chess';

interface Opening {
  id: number;
  entry: NameEntry;
  family: string;
  white: number; // White's expected score % at the end of the line
  lost: number; // cp the side that played the LAST move gave up with it (>= 0)
  lastMover: Color;
  unsound: boolean;
}

interface Family {
  name: string;
  count: number;
  sound: number;
  entryNode: number;
  entryEval: number;
  eco: string;
  avgSolid: number;
}

type SortKey = 'best' | 'worst' | 'name' | 'eco' | 'length';

export interface PlayLaunch {
  ucis: string[];
  color: Color;
  name: string;
}

interface Props {
  onTrainLine: (repId: string, lineId: string) => void;
  onPlay: (launch: PlayLaunch) => void;
}

const ECO_GROUPS: { id: string; label: string }[] = [
  { id: 'A', label: 'A · Flank' },
  { id: 'B', label: 'B · Semi-open' },
  { id: 'C', label: 'C · Open / French' },
  { id: 'D', label: 'D · Closed / QG' },
  { id: 'E', label: 'E · Indian' },
];

const UNSOUND_LOSS_CP = 60; // the last move gave up more than 0.6 pawns
const LOPSIDED_CP = 150; // the position is already 1.5+ pawns off

const pct = (n: number) => `${n.toFixed(1)}%`;
const winOf = (cp: number) => evalToWhiteWinPercent({ type: 'cp', value: cp });
const scoreFor = (cp: number, side: Color) => (side === 'w' ? winOf(cp) : 100 - winOf(cp));
const fmtCp = (cp: number) =>
  Math.abs(cp) >= 3000 ? (cp > 0 ? 'Mate for White' : 'Mate for Black') : `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`;

function scoreColor(v: number): string {
  if (v >= 58) return '#81b64c';
  if (v >= 52) return '#9ad163';
  if (v >= 48) return '#c4c4b8';
  if (v >= 42) return '#e68a2e';
  return '#e04f4f';
}

function pgnToUcis(pgn: string): string[] {
  try {
    const ch = new Chess();
    ch.loadPgn(pgn);
    return ch.history({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion ?? ''}`);
  } catch {
    return [];
  }
}

export const OpeningExplorerView: React.FC<Props> = ({ onTrainLine, onPlay }) => {
  const { boardTheme } = useAppStore();

  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');

  const [query, setQuery] = useState('');
  const [eco, setEco] = useState<Set<string>>(new Set());
  const [side, setSide] = useState<Color>('w');
  const [sort, setSort] = useState<SortKey>('best');
  const [hideUnsound, setHideUnsound] = useState(true);
  const [mode, setMode] = useState<'families' | 'lines'>('families');
  const [familyFilter, setFamilyFilter] = useState<string | null>(null);
  const [limit, setLimit] = useState(120);

  // The line being explored: a UCI path from the start position, and how far along it we are.
  const [path, setPath] = useState<string[]>([]);
  const [ply, setPly] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let cancelled = false;
    loadOpeningTree()
      .then((t) => !cancelled && setTree(t))
      .catch((err) => {
        console.error(err);
        if (!cancelled) setLoadError('Could not load the opening book.');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ───────── catalogue ─────────
  const all: Opening[] = useMemo(() => {
    if (!tree) return [];
    return tree.names.map((entry, id) => {
      const eN = tree.evalOf(entry.node);
      const lastMover: Color = entry.l % 2 === 1 ? 'w' : 'b';
      const lost = Math.max(0, lastMover === 'w' ? entry.pe - eN : eN - entry.pe);
      return {
        id,
        entry,
        family: entry.n.split(':')[0].trim(),
        white: winOf(eN),
        lost,
        lastMover,
        unsound: lost >= UNSOUND_LOSS_CP || Math.abs(eN) >= LOPSIDED_CP,
      };
    });
  }, [tree]);

  /**
   * "Solid" score for the side you play: the LOWER of the result at the end of the line and at the
   * position before its last move. If the opponent's last move was a blunder, the gift is ignored.
   */
  const solid = (o: Opening) => {
    if (!tree) return 50;
    const end = scoreFor(tree.evalOf(o.entry.node), side);
    const before = scoreFor(o.entry.pe, side);
    return Math.min(end, before);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((o) => {
      if (hideUnsound && o.unsound) return false;
      if (eco.size > 0 && !eco.has(o.entry.e[0])) return false;
      if (familyFilter && o.family !== familyFilter) return false;
      if (q && !(o.entry.n.toLowerCase().includes(q) || o.entry.e.toLowerCase() === q || o.entry.p.toLowerCase().includes(q)))
        return false;
      return true;
    });
  }, [all, query, eco, hideUnsound, familyFilter]);

  const sortedLines = useMemo(() => {
    const arr = [...filtered];
    switch (sort) {
      case 'best':
        arr.sort((a, b) => solid(b) - solid(a));
        break;
      case 'worst':
        arr.sort((a, b) => solid(a) - solid(b));
        break;
      case 'name':
        arr.sort((a, b) => a.entry.n.localeCompare(b.entry.n));
        break;
      case 'eco':
        arr.sort((a, b) => a.entry.e.localeCompare(b.entry.e) || a.entry.n.localeCompare(b.entry.n));
        break;
      case 'length':
        arr.sort((a, b) => a.entry.l - b.entry.l || a.entry.n.localeCompare(b.entry.n));
        break;
    }
    return arr;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, side, tree]);

  const families: Family[] = useMemo(() => {
    if (!tree) return [];
    const map = new Map<string, Opening[]>();
    for (const o of filtered) {
      const list = map.get(o.family);
      if (list) list.push(o);
      else map.set(o.family, [o]);
    }
    const out: Family[] = [];
    for (const [name, list] of map) {
      // The family's own position (e.g. 1.e4 c6 for the Caro-Kann) - the honest measure of the opening idea.
      const own = list.find((o) => o.entry.n === name) ?? list.reduce((a, b) => (b.entry.l < a.entry.l ? b : a));
      const avg = list.reduce((s, o) => s + solid(o), 0) / list.length;
      out.push({
        name,
        count: list.length,
        sound: list.filter((o) => !o.unsound).length,
        entryNode: own.entry.node,
        entryEval: tree.evalOf(own.entry.node),
        eco: list.map((o) => o.entry.e).sort()[0],
        avgSolid: avg,
      });
    }
    const entryScore = (f: Family) => scoreFor(f.entryEval, side);
    switch (sort) {
      case 'best':
        out.sort((a, b) => entryScore(b) - entryScore(a) || b.count - a.count);
        break;
      case 'worst':
        out.sort((a, b) => entryScore(a) - entryScore(b));
        break;
      case 'name':
        out.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'eco':
        out.sort((a, b) => a.eco.localeCompare(b.eco) || a.name.localeCompare(b.name));
        break;
      case 'length':
        out.sort((a, b) => b.count - a.count);
        break;
    }
    // When searching, families whose own name matches come first (stable sort keeps the chosen order).
    const q = query.trim().toLowerCase();
    if (q) out.sort((a, b) => Number(b.name.toLowerCase().includes(q)) - Number(a.name.toLowerCase().includes(q)));
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtered, sort, side, tree, query]);

  useEffect(() => {
    setLimit(120);
  }, [query, eco, hideUnsound, familyFilter, sort, side, mode]);

  // ───────── the explored line ─────────
  const replay = useMemo(() => {
    const ch = new Chess();
    const fens = [ch.fen()];
    const sans: string[] = [];
    const ucis: string[] = [];
    const last: ([string, string] | null)[] = [null];
    for (const u of path) {
      const m = tryMoveUci(ch, u);
      if (!m) break;
      fens.push(ch.fen());
      sans.push(m.san);
      ucis.push(u);
      last.push([m.from, m.to]);
    }
    return { fens, sans, ucis, last };
  }, [path]);

  const shownPly = Math.min(ply, replay.sans.length);
  const node = useMemo(() => (tree ? tree.walk(replay.ucis.slice(0, shownPly)) : null), [tree, replay, shownPly]);
  const activeFen = replay.fens[shownPly];
  const turnNow: Color = new Chess(activeFen).turn();

  const currentName = useMemo(() => {
    if (!tree) return null;
    for (let i = shownPly; i >= 0; i--) {
      const n = tree.walk(replay.ucis.slice(0, i));
      if (n === null) continue;
      const nm = tree.nameAt(n);
      if (nm) return nm;
    }
    return null;
  }, [tree, replay, shownPly]);

  const continuations = useMemo(() => {
    if (!tree || node === null) return [];
    return tree.children(node).map((c) => ({ ...c, san: uciToSan(activeFen, c.uci) }));
  }, [tree, node, activeFen]);

  const goTo = (ucis: string[], at?: number) => {
    setPath(ucis);
    setPly(at ?? ucis.length);
    setNotice('');
  };

  const extend = (uci: string) => {
    goTo([...replay.ucis.slice(0, shownPly), uci]);
  };

  const selectLine = (o: Opening) => {
    setSelectedId(o.id);
    goTo(pgnToUcis(o.entry.p));
  };

  const selectFamily = (f: Family) => {
    setFamilyFilter(f.name);
    setMode('lines');
    setSort('best');
    // Jump the board to the family's own position.
    const own = all.find((o) => o.entry.node === f.entryNode && o.family === f.name);
    if (own) selectLine(own);
  };

  // Arrow-key scrubbing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'ArrowLeft') setPly((p) => Math.max(0, Math.min(p, replay.sans.length) - 1));
      if (e.key === 'ArrowRight') setPly((p) => Math.min(replay.sans.length, p + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replay]);

  const toggleEco = (id: string) =>
    setEco((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const handleBoardMove = (from: string, to: string, promotion?: string) => {
    const uci = `${from}${to}${promotion ?? ''}`;
    if (continuations.some((c) => c.uci === uci)) extend(uci);
    else setNotice('That move is not in the opening book. Use Play mode to go off-book.');
  };

  const handleTrain = async (color: Color) => {
    if (shownPly === 0 || !currentName) return;
    const ucis = replay.ucis.slice(0, shownPly);
    const sans = replay.sans.slice(0, shownPly);
    const repId = `explorer-${ucis.join('')}-${color}`.slice(0, 80);
    const lineId = `${repId}-line`;
    const rep: OpeningRepertoire = {
      id: repId,
      name: currentName.n,
      color,
      ecoRange: currentName.e,
      description: 'Added from the Opening Explorer.',
      lines: [
        {
          id: lineId,
          repertoireId: repId,
          name: currentName.n,
          eco: currentName.e,
          playerColor: color,
          movesUci: ucis,
          movesSan: sans,
          keyIdea: `Book line (${ucis.length} plies).`,
        },
      ],
    };
    try {
      await db.customRepertoires.put(rep);
      onTrainLine(repId, lineId);
    } catch (err) {
      console.error(err);
      setNotice('Could not save this line to your repertoire.');
    }
  };

  if (loadError) return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;
  if (!tree)
    return (
      <div className="h-full flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );

  const shownLines = sortedLines.slice(0, limit);
  const shownFamilies = families.slice(0, limit);
  const lastMove = replay.last[shownPly];
  const evalCp = node !== null ? tree.evalOf(node) : 0;
  const whitePct = winOf(evalCp);

  return (
    <div className="h-full flex min-h-0 bg-[#161512] text-[#e8e6e1]">
      {/* ───────── List column ───────── */}
      <div className="w-[450px] xl:w-[500px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col min-h-0">
        <div className="p-3 space-y-2.5 border-b border-white/[0.07]">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${all.length.toLocaleString()} openings (name, ECO, or moves)…`}
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#262522] border border-white/[0.08] text-xs text-zinc-100 placeholder:text-zinc-500 outline-none focus:border-[#81b64c]/60"
            />
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-lg bg-[#262522] p-0.5 text-[11px] font-bold">
              {(['w', 'b'] as const).map((c) => (
                <button
                  key={c}
                  onClick={() => setSide(c)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition ${
                    side === c ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  I play {c === 'w' ? 'White' : 'Black'}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg bg-[#262522] p-0.5 text-[11px] font-bold ml-auto">
              <button
                onClick={() => setMode('families')}
                className={`px-2 py-1 rounded-md cursor-pointer flex items-center gap-1 ${
                  mode === 'families' ? 'bg-[#383631] text-white' : 'text-zinc-400'
                }`}
              >
                <Layers className="w-3.5 h-3.5" /> Families
              </button>
              <button
                onClick={() => setMode('lines')}
                className={`px-2 py-1 rounded-md cursor-pointer flex items-center gap-1 ${
                  mode === 'lines' ? 'bg-[#383631] text-white' : 'text-zinc-400'
                }`}
              >
                <List className="w-3.5 h-3.5" /> All lines
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ECO_GROUPS.map((g) => (
              <button
                key={g.id}
                onClick={() => toggleEco(g.id)}
                className={`px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer transition ${
                  eco.has(g.id)
                    ? 'bg-[#81b64c]/20 border-[#81b64c]/50 text-[#9ad163]'
                    : 'bg-[#23221e] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {g.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            <ArrowDownUp className="w-3.5 h-3.5 text-zinc-500" />
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="bg-[#262522] border border-white/[0.08] rounded-lg px-2 py-1 text-zinc-200 outline-none cursor-pointer"
            >
              <option value="best">Most solid for me first</option>
              <option value="worst">Least solid first</option>
              <option value="name">Name A→Z</option>
              <option value="eco">ECO code</option>
              <option value="length">{mode === 'families' ? 'Most variations' : 'Shortest line'}</option>
            </select>
            <label className="ml-auto flex items-center gap-1.5 text-zinc-400 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideUnsound}
                onChange={(e) => setHideUnsound(e.target.checked)}
                className="accent-[#81b64c]"
              />
              Hide lines where someone errs
            </label>
          </div>

          {familyFilter && (
            <button
              onClick={() => setFamilyFilter(null)}
              className="text-[11px] text-[#9ad163] hover:text-white cursor-pointer"
            >
              ← All families · showing <b>{familyFilter}</b>
            </button>
          )}
          <div className="text-[10px] text-zinc-500 leading-relaxed">
            {mode === 'families'
              ? `${families.length.toLocaleString()} families · % = the opening's own position (best play both sides)`
              : `${sortedLines.length.toLocaleString()} lines · % = solid score: ignores the opponent's last-move gifts`}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto min-h-0">
          {mode === 'families'
            ? shownFamilies.map((f) => {
                const sc = scoreFor(f.entryEval, side);
                return (
                  <button
                    key={f.name}
                    onClick={() => selectFamily(f)}
                    className="w-full text-left px-3 py-2.5 border-b border-white/[0.04] hover:bg-[#262522] cursor-pointer"
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-zinc-500 w-8 shrink-0">{f.eco}</span>
                      <span className="text-xs font-semibold text-zinc-100 truncate">{f.name}</span>
                      <span className="ml-auto text-[10px] text-zinc-500 shrink-0">
                        {f.sound}/{f.count} sound lines
                      </span>
                    </div>
                    <ScoreBar value={sc} label={pct(sc)} />
                  </button>
                );
              })
            : shownLines.map((o) => {
                const s = solid(o);
                return (
                  <button
                    key={o.id}
                    onClick={() => selectLine(o)}
                    className={`w-full text-left px-3 py-2 border-b border-white/[0.04] cursor-pointer transition ${
                      selectedId === o.id ? 'bg-[#2a2925]' : 'hover:bg-[#262522]'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-mono text-zinc-500 w-8 shrink-0">{o.entry.e}</span>
                      <span className="text-xs font-semibold text-zinc-100 truncate">{o.entry.n}</span>
                      {o.lost >= UNSOUND_LOSS_CP ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                          {o.lastMover === 'w' ? 'White' : 'Black'} errs −{(o.lost / 100).toFixed(1)}
                        </span>
                      ) : Math.abs(tree.evalOf(o.entry.node)) >= LOPSIDED_CP ? (
                        <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 shrink-0">
                          LOPSIDED
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[10px] font-mono text-zinc-500 truncate mt-0.5">{o.entry.p}</div>
                    <ScoreBar value={s} label={pct(s)} />
                  </button>
                );
              })}

          {(mode === 'families' ? families.length : sortedLines.length) > limit && (
            <button
              onClick={() => setLimit((l) => l + 200)}
              className="w-full py-3 text-xs font-semibold text-[#9ad163] hover:bg-[#262522] cursor-pointer"
            >
              Show more
            </button>
          )}
          {(mode === 'families' ? families.length : sortedLines.length) === 0 && (
            <div className="p-6 text-xs text-zinc-500 text-center">No openings match these filters.</div>
          )}
        </div>
      </div>

      {/* ───────── Detail column ───────── */}
      <div className="flex-1 min-w-0 overflow-y-auto p-5 lg:p-6">
        {replay.sans.length === 0 && node === 0 && shownPly === 0 && selectedId === null && path.length === 0 ? (
          <div className="max-w-[640px] mx-auto space-y-5">
            <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Info className="w-4 h-4 text-[#81b64c]" /> How to read the percentages
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Stockfish 19 rates every position in the book. For a <b>family</b> the number is the opening's own
                position (e.g. after 1.e4 c6) with best play from both sides — that is the fair way to compare
                openings, and the honest answer is that sound openings are all close to even.
              </p>
              <p className="text-xs text-zinc-400 leading-relaxed">
                For a <b>line</b> the number is the <i>solid score</i>: it ignores whatever the opponent's last move
                handed you, so trap lines no longer float to the top. Lines where someone errs are hidden by default.
              </p>
            </div>
            <div className="text-center text-zinc-500 space-y-1">
              <GitBranch className="w-6 h-6 mx-auto" />
              <p className="text-sm text-zinc-300 font-semibold">Pick an opening to explore its variations</p>
              <p className="text-xs">
                You can click any continuation, or drag moves on the board, to walk the whole tree.
              </p>
            </div>
          </div>
        ) : (
          <div className="max-w-[900px] mx-auto grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_300px] gap-5">
            <div className="space-y-3 min-w-0">
              <div>
                <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                  {currentName && (
                    <span className="font-mono px-1.5 py-0.5 rounded bg-[#262522] text-zinc-300">{currentName.e}</span>
                  )}
                  <span>{shownPly} plies</span>
                </div>
                <h2 className="text-lg font-extrabold text-white tracking-tight mt-1">
                  {currentName ? currentName.n : 'Start position'}
                </h2>
              </div>

              <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-zinc-200">White {pct(whitePct)}</span>
                  <span className="text-zinc-500 font-mono">{fmtCp(evalCp)}</span>
                  <span className="font-bold text-zinc-200">Black {pct(100 - whitePct)}</span>
                </div>
                <div className="h-2.5 rounded-full overflow-hidden flex bg-[#2b2a26]">
                  <div className="bg-[#e8e6e1]" style={{ width: `${whitePct}%` }} />
                  <div className="bg-[#454440] flex-1" />
                </div>
                <p className="text-[10px] text-zinc-500">
                  Position rating with best play from here (Stockfish 19, depth {tree.depth}) — not human results.
                </p>
              </div>

              <div className="max-w-[520px]">
                <ChessBoardStage
                  fen={activeFen}
                  orientation={orientation}
                  theme={boardTheme}
                  interactive={continuations.length > 0}
                  allowedColor={turnNow}
                  lastMove={lastMove}
                  onMove={handleBoardMove}
                />
              </div>

              <div className="flex items-center gap-1.5 max-w-[520px]">
                <NavBtn onClick={() => setPly(0)} title="Start"><ChevronsLeft className="w-4 h-4" /></NavBtn>
                <NavBtn onClick={() => setPly(Math.max(0, shownPly - 1))} title="Back"><ChevronLeft className="w-4 h-4" /></NavBtn>
                <NavBtn onClick={() => setPly(Math.min(replay.sans.length, shownPly + 1))} title="Forward"><ChevronRight className="w-4 h-4" /></NavBtn>
                <NavBtn onClick={() => setPly(replay.sans.length)} title="End"><ChevronsRight className="w-4 h-4" /></NavBtn>
                <NavBtn onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))} title="Flip board">
                  <FlipVertical2 className="w-4 h-4" />
                </NavBtn>
              </div>

              <div className="flex flex-wrap gap-x-1 gap-y-1 text-xs font-mono max-w-[520px]">
                {replay.sans.map((san, i) => (
                  <React.Fragment key={i}>
                    {i % 2 === 0 && <span className="text-zinc-500 ml-1.5">{i / 2 + 1}.</span>}
                    <button
                      onClick={() => setPly(i + 1)}
                      className={`px-1.5 py-0.5 rounded cursor-pointer ${
                        shownPly === i + 1 ? 'bg-[#81b64c] text-[#161512] font-bold' : 'text-zinc-200 hover:bg-[#2c2a26]'
                      }`}
                    >
                      {san}
                    </button>
                  </React.Fragment>
                ))}
              </div>
            </div>

            {/* Continuations + actions */}
            <div className="space-y-3 min-w-0">
              <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#9ad163] flex items-center gap-1">
                    <GitBranch className="w-3.5 h-3.5" /> Every continuation
                  </div>
                  <span className="text-[10px] text-zinc-500">
                    {turnNow === 'w' ? 'White' : 'Black'} to move
                  </span>
                </div>
                {continuations.length === 0 ? (
                  <p className="text-[11px] text-zinc-500">End of book theory here.</p>
                ) : (
                  <div className="space-y-1">
                    {continuations.map((c) => (
                      <button
                        key={c.uci}
                        onClick={() => extend(c.uci)}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-[11px] bg-[#23221e] border border-white/[0.05] hover:bg-[#2c2b26] cursor-pointer text-left"
                      >
                        <span className="font-mono font-bold text-zinc-100 w-12 shrink-0">{c.san}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-zinc-300 truncate">{c.name ? c.name.n : `${c.size} lines below`}</span>
                          <span className="block text-[10px] text-zinc-500 font-mono">{fmtCp(c.eval)}</span>
                        </span>
                        {c.delta >= -10 ? (
                          <span className="text-[10px] font-bold text-[#9ad163] shrink-0">best</span>
                        ) : (
                          <span
                            className={`text-[10px] font-mono shrink-0 ${
                              c.delta < -80 ? 'text-rose-300' : 'text-zinc-400'
                            }`}
                          >
                            {(c.delta / 100).toFixed(1)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                <p className="text-[10px] text-zinc-500 mt-2 leading-relaxed">
                  The number on the right is how much worse each move is for the side playing it, compared with the best book move.
                </p>
              </div>

              <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-3 space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Play from this position</div>
                <div className="grid grid-cols-2 gap-2">
                  {(['w', 'b'] as const).map((c) => (
                    <button
                      key={c}
                      disabled={shownPly === 0}
                      onClick={() =>
                        onPlay({
                          ucis: replay.ucis.slice(0, shownPly),
                          color: c,
                          name: currentName ? currentName.n : 'Custom opening',
                        })
                      }
                      className="py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] disabled:opacity-40 disabled:cursor-default text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" /> As {c === 'w' ? 'White' : 'Black'}
                    </button>
                  ))}
                </div>
                <p className="text-[10px] text-zinc-500 leading-relaxed">
                  Plays a full game: the opponent picks a different variation each time, then Stockfish takes over.
                </p>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  {(['w', 'b'] as const).map((c) => (
                    <button
                      key={c}
                      disabled={shownPly === 0 || !currentName}
                      onClick={() => handleTrain(c)}
                      className="py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 disabled:cursor-default text-zinc-200 text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Swords className="w-3.5 h-3.5" /> Drill exact line ({c === 'w' ? 'W' : 'B'})
                    </button>
                  ))}
                </div>
                {notice && <p className="text-[11px] text-amber-300">{notice}</p>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const ScoreBar: React.FC<{ value: number; label: string }> = ({ value, label }) => (
  <div className="flex items-center gap-2 mt-1.5">
    <div className="relative h-1.5 flex-1 rounded-full bg-[#2b2a26] overflow-hidden">
      <div
        className="absolute inset-y-0 left-0 rounded-full"
        style={{ width: `${Math.max(2, Math.min(100, value))}%`, background: scoreColor(value) }}
      />
      <div className="absolute inset-y-0 left-1/2 w-px bg-white/30" />
    </div>
    <span className="text-[10px] font-mono w-[52px] text-right" style={{ color: scoreColor(value) }}>
      {label}
    </span>
  </div>
);

const NavBtn: React.FC<{ onClick: () => void; title: string; children: React.ReactNode }> = ({
  onClick,
  title,
  children,
}) => (
  <button
    onClick={onClick}
    title={title}
    className="p-2 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 cursor-pointer"
  >
    {children}
  </button>
);
