import React, { useEffect, useMemo, useRef, useState } from 'react';
import { shortcutBlocked } from '../../utils/shortcuts';
import { Chess } from 'chess.js';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  FlipVertical2,
  GitBranch,
  Play,
  Check,
  Star,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { loadOpeningTree, type OpeningTree } from '../../data/openingTree';
import type { Color } from '../../types/chess';
import type { PlayLaunch } from '../openings/courses';
import { fmtCp, pct, winOf } from '../openings/openingStats';
import { removeSaved, saveOpening, savedId, useSavedOpenings } from '../openings/savedOpenings';

export interface StudyRequest {
  ucis: string[];
  nonce: number;
  /** Which side to show at the bottom. */
  color?: Color;
}

interface Props {
  request: StudyRequest | null;
  onPlay: (launch: PlayLaunch) => void;
}

/**
 * Study: walk the opening tree move by move. Every continuation the book knows is listed with how
 * it compares to the best move, so you can see which opponent replies are real and which are mistakes.
 */
export const OpeningExplorerView: React.FC<Props> = ({ request, onPlay }) => {
  const { boardTheme } = useAppStore();
  const saved = useSavedOpenings();

  const [tree, setTree] = useState<OpeningTree | null>(null);
  const [loadError, setLoadError] = useState('');
  const [path, setPath] = useState<string[]>([]);
  const [ply, setPly] = useState(0);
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

  // Open at a position requested from elsewhere (a course's "Study moves").
  const lastNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!request || lastNonce.current === request.nonce) return;
    lastNonce.current = request.nonce;
    setPath(request.ucis);
    setPly(request.ucis.length);
    if (request.color) setOrientation(request.color === 'w' ? 'white' : 'black');
    setNotice('');
  }, [request]);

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

  const extend = (uci: string) => {
    setPath([...replay.ucis.slice(0, shownPly), uci]);
    setPly(shownPly + 1);
    setNotice('');
  };

  // Arrow-key scrubbing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      if (e.key === 'ArrowLeft') setPly((p) => Math.max(0, Math.min(p, replay.sans.length) - 1));
      if (e.key === 'ArrowRight') setPly((p) => Math.min(replay.sans.length, p + 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [replay]);

  const handleBoardMove = (from: string, to: string, promotion?: string) => {
    const uci = `${from}${to}${promotion ?? ''}`;
    if (continuations.some((c) => c.uci === uci)) extend(uci);
    else setNotice('That move is not in the opening book. Use Play to go off-book.');
  };

  const handleSave = async (color: Color) => {
    if (!tree || shownPly === 0) return;
    const ucis = replay.ucis.slice(0, shownPly);
    const id = savedId(color, ucis);
    try {
      if (saved.some((s) => s.id === id)) {
        await removeSaved(id);
        setNotice('Removed from My openings.');
      } else {
        await saveOpening(tree, { name: currentName ? currentName.n : 'Custom opening', ucis, color });
        setNotice(`Saved as ${color === 'w' ? 'White' : 'Black'}. Find it under Courses → My openings, and in Drills.`);
      }
    } catch (err) {
      console.error(err);
      setNotice('Could not save this opening.');
    }
  };

  if (loadError) return <div className="h-full flex items-center justify-center text-sm text-rose-300">{loadError}</div>;
  if (!tree)
    return (
      <div className="h-full flex items-center justify-center">
        <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
      </div>
    );

  const lastMove = replay.last[shownPly];
  const evalCp = node !== null ? tree.evalOf(node) : 0;
  const whitePct = winOf(evalCp);
  const ucisNow = replay.ucis.slice(0, shownPly);
  const savedAs = (c: Color) => saved.some((s) => s.id === savedId(c, ucisNow));

  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1] p-3.5 sm:p-5 lg:p-7">
      <div className="max-w-[960px] mx-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_340px] gap-5 lg:gap-6">
        {/* Board */}
        <div className="space-y-3 min-w-0">
          <div>
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              {currentName && (
                <span className="font-mono px-1.5 py-0.5 rounded bg-[#262522] text-zinc-300">{currentName.e}</span>
              )}
              <span>{shownPly === 0 ? 'Start position' : `Move ${Math.ceil(shownPly / 2)}`}</span>
            </div>
            <h2 className="text-lg font-extrabold text-white tracking-tight mt-1">
              {currentName ? currentName.n : shownPly === 0 ? 'Study the opening tree' : 'Off the named lines'}
            </h2>
          </div>

          <div className="max-w-[540px] mx-auto lg:mx-0">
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

          <div className="flex items-center gap-1.5 max-w-[540px] mx-auto lg:mx-0">
            <NavBtn onClick={() => setPly(0)} title="Start"><ChevronsLeft className="w-4 h-4" /></NavBtn>
            <NavBtn onClick={() => setPly(Math.max(0, shownPly - 1))} title="Back"><ChevronLeft className="w-4 h-4" /></NavBtn>
            <NavBtn onClick={() => setPly(Math.min(replay.sans.length, shownPly + 1))} title="Forward"><ChevronRight className="w-4 h-4" /></NavBtn>
            <NavBtn onClick={() => setPly(replay.sans.length)} title="End"><ChevronsRight className="w-4 h-4" /></NavBtn>
            <NavBtn onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))} title="Flip board">
              <FlipVertical2 className="w-4 h-4" />
            </NavBtn>
          </div>

          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-xs font-mono max-w-[540px]">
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
          <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-zinc-200">White {pct(whitePct)}</span>
              <span className="text-zinc-500 font-mono">{fmtCp(evalCp)}</span>
              <span className="font-bold text-zinc-200">Black {pct(100 - whitePct)}</span>
            </div>
            <div className="h-2 rounded-full overflow-hidden flex bg-[#2b2a26]">
              <div className="bg-[#e8e6e1]" style={{ width: `${whitePct}%` }} />
              <div className="bg-[#454440] flex-1" />
            </div>
            <p className="text-[11px] text-zinc-500">
              Stockfish 19 rating of this position with best play — not human results.
            </p>
          </div>

          <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-3">
            <div className="flex items-center justify-between mb-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#9ad163] flex items-center gap-1">
                <GitBranch className="w-3.5 h-3.5" /> Every continuation
              </div>
              <span className="text-[11px] text-zinc-500">{turnNow === 'w' ? 'White' : 'Black'} to move</span>
            </div>
            {continuations.length === 0 ? (
              <p className="text-xs text-zinc-500">End of book theory here.</p>
            ) : (
              <div className="space-y-1">
                {continuations.map((c) => (
                  <button
                    key={c.uci}
                    onClick={() => extend(c.uci)}
                    className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs bg-[#23221e] border border-white/[0.05] hover:bg-[#2c2b26] cursor-pointer text-left"
                  >
                    <span className="font-mono font-bold text-zinc-100 w-12 shrink-0">{c.san}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-zinc-300 truncate">{c.name ? c.name.n : `${c.size} line${c.size === 1 ? '' : 's'} below`}</span>
                      <span className="block text-[11px] text-zinc-500 font-mono">{fmtCp(c.eval)}</span>
                    </span>
                    {c.delta >= -10 ? (
                      <span className="text-[11px] font-bold text-[#9ad163] shrink-0">best</span>
                    ) : (
                      <span className={`text-[11px] font-mono shrink-0 ${c.delta < -80 ? 'text-rose-300' : 'text-zinc-400'}`}>
                        {(c.delta / 100).toFixed(1)}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            )}
            <p className="text-[11px] text-zinc-500 mt-2 leading-relaxed">
              The number on the right is how much worse a move is for the side playing it than the best book move.
            </p>
          </div>

          <div className="rounded-2xl bg-[#1d1c19] border border-white/[0.07] p-3 space-y-2.5">
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">Play a game from here</div>
              <div className="grid grid-cols-2 gap-2">
                {(['w', 'b'] as const).map((c) => (
                  <button
                    key={c}
                    disabled={shownPly === 0}
                    onClick={() =>
                      onPlay({ ucis: ucisNow, color: c, name: currentName ? currentName.n : 'Custom opening' })
                    }
                    className="py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] disabled:opacity-40 disabled:cursor-default text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" /> As {c === 'w' ? 'White' : 'Black'}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">Save to my openings</div>
              <div className="grid grid-cols-2 gap-2">
                {(['w', 'b'] as const).map((c) => (
                  <button
                    key={c}
                    disabled={shownPly === 0}
                    onClick={() => void handleSave(c)}
                    className={`py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-default cursor-pointer ${
                      savedAs(c)
                        ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/40'
                        : 'bg-[#2c2a26] hover:bg-[#383631] text-zinc-200'
                    }`}
                  >
                    {savedAs(c) ? <Check className="w-3.5 h-3.5" /> : <Star className="w-3.5 h-3.5" />}
                    As {c === 'w' ? 'White' : 'Black'}
                  </button>
                ))}
              </div>
            </div>
            {notice && <p className="text-xs text-amber-300 leading-relaxed">{notice}</p>}
          </div>
        </div>
      </div>
    </div>
  );
};

const NavBtn: React.FC<{ onClick: () => void; title: string; children: React.ReactNode }> = ({
  onClick,
  title,
  children,
}) => (
  <button
    onClick={onClick}
    title={title}
    aria-label={title}
    className="p-2 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 cursor-pointer"
  >
    {children}
  </button>
);
