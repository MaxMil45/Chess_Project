import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  FileSearch,
  Square,
  Swords,
  ChevronLeft,
  ChevronRight,
  FlipVertical2,
  Eye,
  Compass,
  Sparkles,
  GitBranch,
  RotateCcw,
  Flame,
  RefreshCw,
  Target,
  Play,
} from 'lucide-react';
import type { AnalyzedMove, EngineLine, EvalScore, MistakeTag } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  evalToWhiteWinPercent,
  formatEvalScore,
  getClassificationMeta,
} from '../../engine/moveClassifier';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { playMoveSound, tryMove, tryMoveUci } from '../../utils/chessHelpers';
import { addNemesisMistake, db } from '../../db/database';
import { soundFX } from '../../utils/sound';
import {
  analyzeGame,
  describeOpening,
  metaFromPgn,
  parseGame,
  type GameMeta,
} from './analyzeGame';
import type { ImportedGame } from './chesscom';
import type { Color, ReviewedGame } from '../../types/chess';
import { ImportPanel } from './ImportPanel';
import { CoachPanel } from './CoachPanel';
import { ProgressView } from './ProgressView';
import { isError, isSerious, summarize } from './gameStats';
import { useReviewedGames } from './useReviewedGames';
import { metaFromImported, metaFromSaved, saveAnalysis } from './library';

interface GameReviewViewProps {
  onNemesisUpdated: () => void;
  onJumpToSituation: (drillId: string) => void;
  initialPane?: { pane: 'game' | 'progress'; nonce: number } | null;
  onJumpToNemesis?: (tag?: MistakeTag) => void;
  onJumpToCourse?: (courseName: string) => void;
}


export const GameReviewView: React.FC<GameReviewViewProps> = ({
  onNemesisUpdated,
  onJumpToSituation,
  initialPane,
  onJumpToNemesis,
  onJumpToCourse,
}) => {
  const {
    boardTheme,
    showBoardVision,
    setShowBoardVision,
    showPawnGeometry,
    setShowPawnGeometry,
    setActiveTab,
  } = useAppStore();

  const saved = useReviewedGames();
  const analysedIds = useMemo(() => new Set(saved.map((g) => g.id)), [saved]);

  const [game, setGame] = useState<GameMeta | null>(null);
  const [depth, setDepth] = useState(10);
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ current: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState('');
  const [notice, setNotice] = useState('');
  const [rightTab, setRightTab] = useState<'report' | 'moves'>('moves');
  const [pane, setPane] = useState<'game' | 'progress'>('game');
  const [batchBusy, setBatchBusy] = useState(false);
  const [opening, setOpening] = useState<{ name: string | null; leftBookPly: number | null } | null>(null);

  // Interactive "What-If" MultiPV Sandbox state
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLastMove, setSandboxLastMove] = useState<[string, string] | null>(null);
  const [sandboxLines, setSandboxLines] = useState<EngineLine[]>([]);

  // Animated refutation / best-line playback state
  const [playback, setPlayback] = useState<{
    kind: 'refutation' | 'best';
    fen: string;
    last: [string, string] | null;
    sans: string[];
    step: number;
  } | null>(null);
  const playbackTimerRef = useRef<number | null>(null);

  const scanTokenRef = useRef(0);
  const sandboxTokenRef = useRef(0);

  useEffect(() => {
    if (initialPane) setPane(initialPane.pane);
  }, [initialPane]);

  const stopPlayback = () => {
    if (playbackTimerRef.current) {
      window.clearTimeout(playbackTimerRef.current);
      playbackTimerRef.current = null;
    }
    setPlayback(null);
  };

  useEffect(() => () => stopPlayback(), []);

  /** Animates a UCI line move-by-move on the board so the player sees *why* a move won or lost. */
  const playLineAnimation = async (
    kind: 'refutation' | 'best',
    startFen: string,
    ucis: string[],
    prefixUci?: string
  ) => {
    stopPlayback();
    setSandboxFen(null);
    let line = [...ucis];
    if (line.length === 0) {
      // Fallback: ask Stockfish quickly if an older saved game lacks cached PVs
      const fenToCheck = prefixUci
        ? (() => {
            const c = new Chess(startFen);
            tryMoveUci(c, prefixUci);
            return c.fen();
          })()
        : startFen;
      const res = await stockfishEngine.analyze({ fen: fenToCheck, depth: 11, multipv: 1 });
      line = res.lines[0]?.pv.slice(0, 5) ?? [];
    }
    const seq = prefixUci ? [prefixUci, ...line.slice(0, 5)] : line.slice(0, 5);
    if (seq.length === 0) return;

    const frames: { fen: string; last: [string, string] | null; sans: string[] }[] = [];
    const ch = new Chess(startFen);
    const sans: string[] = [];
    for (const u of seq) {
      const m = tryMoveUci(ch, u);
      if (!m) break;
      sans.push(m.san);
      frames.push({ fen: ch.fen(), last: [m.from, m.to], sans: [...sans] });
    }
    if (frames.length === 0) return;

    let idx = 0;
    const tick = () => {
      const fr = frames[idx];
      soundFX.playMove();
      setPlayback({ kind, fen: fr.fen, last: fr.last, sans: fr.sans, step: idx + 1 });
      idx++;
      if (idx < frames.length) {
        playbackTimerRef.current = window.setTimeout(tick, 900);
      } else {
        playbackTimerRef.current = null;
      }
    };
    tick();
  };

  const userColor: Color = game?.userColor ?? 'w';

  // Keyboard scrub
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowLeft') {
        setSandboxFen(null);
        setViewPly((p) => Math.max(0, p - 1));
      }
      if (e.key === 'ArrowRight') {
        setSandboxFen(null);
        setViewPly((p) => Math.min(moves.length, p + 1));
      }
      if (e.key.toLowerCase() === 'f') setOrientation((o) => (o === 'white' ? 'black' : 'white'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moves.length]);

  // Leaving the tab must not leave a scan chewing through the engine.
  useEffect(
    () => () => {
      scanTokenRef.current += 1;
    },
    []
  );

  const handleStopScan = () => {
    scanTokenRef.current += 1;
    stockfishEngine.stop();
    setScanning(false);
  };

  /** Opens a game: reuses a saved analysis if there is one, otherwise scans it with Stockfish. */
  const openGame = async (meta: GameMeta, opts: { force?: boolean; savedMoves?: AnalyzedMove[] } = {}) => {
    scanTokenRef.current += 1;
    const token = scanTokenRef.current;
    stockfishEngine.stop();
    setPane('game');
    setErrorMsg('');
    setNotice('');
    setSandboxFen(null);
    setGame(meta);
    setViewPly(0);
    setOrientation(meta.userColor === 'w' ? 'white' : 'black');
    setOpening(null);

    const cached = opts.force ? undefined : opts.savedMoves ? { moves: opts.savedMoves } : await db.reviewedGames.get(meta.id);
    if (token !== scanTokenRef.current) return;
    if (cached) {
      setMoves(cached.moves);
      setScanning(false);
      setRightTab('report');
      void describeOpening(cached.moves).then((o) => token === scanTokenRef.current && setOpening(o));
      return;
    }

    const parsed = parseGame(meta.pgn);
    if (typeof parsed === 'string') {
      setMoves([]);
      setErrorMsg(parsed);
      return;
    }

    setMoves(parsed.moves);
    setRightTab('moves');
    setScanning(true);
    setScanProgress({ current: 0, total: parsed.moves.length });

    let result: AnalyzedMove[] | null = null;
    try {
      result = await analyzeGame(parsed, {
        depth,
        baseSeconds: parsed.baseSeconds,
        isCancelled: () => token !== scanTokenRef.current,
        onProgress: (m, done) => {
          if (token !== scanTokenRef.current) return;
          setMoves(m);
          setScanProgress({ current: done, total: m.length });
        },
      });
    } catch {
      if (token === scanTokenRef.current) {
        setScanning(false);
        setErrorMsg('The engine stopped before the scan finished. Try again.');
      }
      return;
    }
    if (!result || token !== scanTokenRef.current) return;

    setMoves(result);
    setScanning(false);
    setRightTab('report');
    soundFX.playSuccess();
    const info = await describeOpening(result);
    if (token !== scanTokenRef.current) return;
    setOpening(info);
    await saveAnalysis(meta, depth, result);
  };

  const openImported = (g: ImportedGame) => void openGame(metaFromImported(g));

  const openPgn = (pgn: string, color: Color) => {
    const parsed = parseGame(pgn);
    if (typeof parsed === 'string') {
      setErrorMsg(parsed);
      return;
    }
    void openGame(metaFromPgn(pgn, parsed.headers, color));
  };

  const openSaved = (g: ReviewedGame) => void openGame(metaFromSaved(g), { savedMoves: g.moves });

  const puzzleMoves = useMemo(
    () => moves.filter((m) => m.color === userColor && isSerious(m) && m.bestMoveUci && m.bestMoveUci !== m.uci),
    [moves, userColor]
  );

  const opponentName = game ? (game.userColor === 'w' ? game.black : game.white) : '';

  const savePuzzle = async (m: AnalyzedMove) => {
    await addNemesisMistake({
      fen: m.fenBefore,
      playerColor: m.color,
      bestMoveUci: m.bestMoveUci!,
      bestMoveSan: m.bestMoveSan ?? m.bestMoveUci!,
      yourBadMoveSan: m.san,
      yourBadMoveUci: m.uci,
      bestPv: m.bestPv,
      replyPv: m.replyPv,
      winProbDrop: m.winProbDrop ?? 15,
      why: m.reason,
      tags: m.tags,
      sourceModule: 'review',
      sourceTitle: `vs ${opponentName || 'opponent'} • move ${Math.ceil(m.ply / 2)}`,
    });
  };

  const handleMakePuzzles = async () => {
    for (const m of puzzleMoves) await savePuzzle(m);
    onNemesisUpdated();
    soundFX.playSuccess();
    setNotice(
      `Added ${puzzleMoves.length} puzzle${puzzleMoves.length === 1 ? '' : 's'} to your Nemesis Deck. Each is the exact position where you went wrong.`
    );
  };

  const displayedFen =
    playback?.fen ??
    sandboxFen ??
    (viewPly === 0 ? new Chess().fen() : moves[viewPly - 1]?.fenAfter ?? new Chess().fen());
  const activeMove = !sandboxFen && !playback && viewPly > 0 ? moves[viewPly - 1] : null;
  const activeEval: EvalScore | null = sandboxFen
    ? sandboxLines[0]?.score ?? null
    : activeMove?.evalAfter ?? null;

  const handleSparCurrentPosition = async () => {
    const targetFen = displayedFen;
    const turn = targetFen.split(' ')[1] === 'b' ? 'b' : 'w';
    const newId = `review-spar-${Date.now()}`;
    await db.customSituations.put({
      id: newId,
      title: `Game Review Replay (Move ${Math.ceil(viewPly / 2) || 1})`,
      category: 'Custom',
      difficulty: 2,
      fen: targetFen,
      playerColor: turn,
      goal: 'win',
      structureTag: 'Imported from Game Review',
      description: 'Play out this exact critical moment from your reviewed game against Stockfish 19.',
      planPoints: ['Find the improvement over what happened in your real game!'],
    });
    onJumpToSituation(newId);
  };

  // Run live Top-3 MultiPV whenever user explores a What-If position
  useEffect(() => {
    // Always invalidate in-flight callbacks, including when leaving the sandbox.
    sandboxTokenRef.current += 1;
    const myTok = sandboxTokenRef.current;
    setSandboxLines([]);
    if (!sandboxFen || scanning) return;

    stockfishEngine
      .analyze({
        fen: sandboxFen,
        depth: 13,
        multipv: 3,
        onUpdate: (lines) => {
          if (myTok === sandboxTokenRef.current) setSandboxLines(lines);
        },
      })
      .catch(() => {});

    return () => {
      sandboxTokenRef.current += 1;
    };
  }, [sandboxFen, scanning]);

  const handleSandboxMove = (from: string, to: string, promotion?: string) => {
    if (scanning) return;
    const baseFen = displayedFen;
    const chess = new Chess(baseFen);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;
    playMoveSound(mv, chess.inCheck());
    setSandboxLines([]);
    setSandboxFen(chess.fen());
    setSandboxLastMove([mv.from, mv.to]);
  };

  const formatPvToSan = (startFen: string, pv: string[]): string => {
    // Never throw during render: a PV can be momentarily stale relative to the board.
    try {
      const ch = new Chess(startFen);
      const out: string[] = [];
      for (const u of pv.slice(0, 5)) {
        const m = tryMoveUci(ch, u);
        if (!m) break;
        out.push(m.san);
      }
      return out.join(' ');
    } catch {
      return '';
    }
  };

  // Side-by-side mistake comparison arrows OR live sandbox best-move arrow!
  const reviewArrows: BoardArrow[] = useMemo(() => {
    if (sandboxFen) {
      const best = sandboxLines[0]?.uciMove;
      if (!best) return [];
      return [{ from: best.slice(0, 2), to: best.slice(2, 4), color: '#81b64c', label: '★' }];
    }
    if (!activeMove) return [];
    if (!isError(activeMove) || !activeMove.bestMoveUci || activeMove.bestMoveUci === activeMove.uci) return [];
    return [
      { from: activeMove.uci.slice(0, 2), to: activeMove.uci.slice(2, 4), color: '#ef4444', label: '?' },
      { from: activeMove.bestMoveUci.slice(0, 2), to: activeMove.bestMoveUci.slice(2, 4), color: '#81b64c', label: '★' },
    ];
  }, [activeMove, sandboxFen, sandboxLines]);

  const summary = useMemo(() => summarize(moves, userColor), [moves, userColor]);
  const analysed = moves.some((m) => m.classification);
  const myAcc = userColor === 'w' ? summary.accuracy.w : summary.accuracy.b;
  const oppAcc = userColor === 'w' ? summary.accuracy.b : summary.accuracy.w;

  // SVG Eval Chart points
  const chartPoints = useMemo(() => {
    if (moves.length === 0) return '';
    return moves
      .map((m, idx) => {
        const x = (idx / Math.max(1, moves.length - 1)) * 300;
        const wPct = m.evalAfter ? evalToWhiteWinPercent(m.evalAfter) : 50;
        const y = 64 - (wPct / 100) * 64;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [moves]);

  const jumpTo = (ply: number) => {
    stopPlayback();
    setSandboxFen(null);
    setViewPly(ply);
  };

  const tryFromHere = (m: AnalyzedMove) => {
    stopPlayback();
    setSandboxFen(m.fenBefore);
    setSandboxLastMove(null);
    setOrientation(m.color === 'w' ? 'white' : 'black');
  };

  const moveBadge =
    activeMove && activeMove.classification && !sandboxFen
      ? (() => {
          const meta = getClassificationMeta(activeMove.classification);
          return meta.symbol
            ? { square: activeMove.uci.slice(2, 4), symbol: meta.symbol, color: meta.color }
            : null;
        })()
      : null;

  const showCoachNote = activeMove?.reason && !sandboxFen;
  const coachMeta = getClassificationMeta(activeMove?.classification);

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left: choose a game */}
      <div className="w-[300px] xl:w-[330px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col p-3.5 gap-3 overflow-y-auto">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <FileSearch className="w-4 h-4 text-[#81b64c]" /> Game Review
          </h2>
          <p className="text-[11px] text-zinc-400">
            Pull in your Chess.com games, find where they went wrong, and turn mistakes into puzzles.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[#161512]">
          {(['game', 'progress'] as const).map((p) => (
            <button
              key={p}
              disabled={scanning}
              onClick={() => setPane(p)}
              className={`py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition disabled:opacity-50 ${
                pane === p ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {p === 'game' ? 'Game review' : 'Progress & plan'}
            </button>
          ))}
        </div>

        <ImportPanel
          busy={scanning || batchBusy}
          analysedIds={analysedIds}
          saved={saved}
          currentId={game?.id ?? null}
          onOpenImported={openImported}
          onOpenPgn={openPgn}
          onOpenSaved={openSaved}
        />
        {errorMsg && <p className="text-[11px] text-rose-400">{errorMsg}</p>}

        {/* Depth + progress */}
        <div className="space-y-2 pt-2 border-t border-white/[0.07]">
          <div className="flex items-center justify-between text-[11px] text-zinc-400">
            <span>Analysis depth</span>
            <div className="flex gap-1">
              {[
                { d: 10, label: 'Quick' },
                { d: 14, label: 'Deep' },
              ].map((o) => (
                <button
                  key={o.d}
                  disabled={scanning}
                  onClick={() => setDepth(o.d)}
                  className={`px-2 py-1 rounded-md font-bold cursor-pointer disabled:opacity-50 ${
                    depth === o.d ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50' : 'bg-[#252420] text-zinc-400'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>

          {scanning && (
            <div className="space-y-2">
              <div className="w-full h-2 rounded-full bg-[#2a2925] overflow-hidden">
                <div
                  className="h-full bg-[#81b64c] transition-all duration-150"
                  style={{
                    width: `${scanProgress.total > 0 ? (scanProgress.current / scanProgress.total) * 100 : 0}%`,
                  }}
                />
              </div>
              <button
                onClick={handleStopScan}
                className="w-full py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> Stop ({scanProgress.current}/{scanProgress.total})
              </button>
            </div>
          )}

          {game && !scanning && (
            <button
              onClick={() => void openGame(game, { force: true })}
              className="w-full py-2 rounded-xl bg-[#252420] hover:bg-[#2e2c28] text-zinc-300 text-[11px] font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Re-analyse at {depth === 10 ? 'quick' : 'deep'} depth
            </button>
          )}
        </div>

        {/* Accuracy */}
        {analysed && (
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2.5 rounded-xl bg-[#252420] border border-white/[0.06] text-center">
              <div className="text-[10px] uppercase font-bold text-zinc-400">You</div>
              <div className="text-xl font-black font-mono text-white mt-0.5">
                {myAcc !== null ? `${myAcc}%` : '—'}
              </div>
              {game?.siteAccuracy !== undefined && (
                <div className="text-[10px] text-zinc-500 mt-0.5">Chess.com: {game.siteAccuracy}%</div>
              )}
            </div>
            <div className="p-2.5 rounded-xl bg-[#252420] border border-white/[0.06] text-center">
              <div className="text-[10px] uppercase font-bold text-zinc-400">Opponent</div>
              <div className="text-xl font-black font-mono text-white mt-0.5">
                {oppAcc !== null ? `${oppAcc}%` : '—'}
              </div>
            </div>
          </div>
        )}
        {analysed && (
          <div className="rounded-xl bg-[#22211d] border border-white/[0.05] p-2.5 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
            <div className="flex justify-between"><span className="text-teal-300 font-semibold">!! Brilliant</span><span className="font-mono font-bold">{summary.counts.brilliant}</span></div>
            <div className="flex justify-between"><span className="text-sky-400 font-semibold">! Great</span><span className="font-mono font-bold">{summary.counts.great}</span></div>
            <div className="flex justify-between"><span className="text-[#81b64c] font-semibold">★ Best</span><span className="font-mono font-bold">{summary.counts.best}</span></div>
            <div className="flex justify-between"><span className="text-lime-400 font-semibold">👍 Excellent</span><span className="font-mono font-bold">{summary.counts.excellent}</span></div>
            <div className="flex justify-between"><span className="text-amber-300 font-semibold">?! Inaccuracy</span><span className="font-mono font-bold">{summary.counts.inaccuracy}</span></div>
            <div className="flex justify-between"><span className="text-orange-400 font-semibold">? Mistake</span><span className="font-mono font-bold">{summary.counts.mistake}</span></div>
            <div className="flex justify-between"><span className="text-rose-300 font-semibold">✕ Miss</span><span className="font-mono font-bold">{summary.counts.miss}</span></div>
            <div className="flex justify-between"><span className="text-rose-400 font-semibold">?? Blunder</span><span className="font-mono font-bold">{summary.counts.blunder}</span></div>
            <div className="flex justify-between"><span className="text-[#c4a46c] font-semibold">Book</span><span className="font-mono font-bold">{summary.counts.book}</span></div>
          </div>
        )}
      </div>

      {pane === 'progress' ? (
        <ProgressView
          saved={saved}
          onBusyChange={setBatchBusy}
          onNemesisUpdated={onNemesisUpdated}
          onOpenNemesis={onJumpToNemesis}
          onOpenCourse={onJumpToCourse}
        />
      ) : (
        <>
      {/* Center Board Stage */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(70vh,620px)] flex flex-col gap-2.5">
          {/* Active Move / Sandbox Commentary Strip */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07]">
            {playback ? (
              <div className="flex items-center gap-2 text-xs min-w-0">
                <span
                  className={`px-2 py-0.5 rounded font-bold shrink-0 ${
                    playback.kind === 'refutation'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-emerald-500/20 text-emerald-300'
                  }`}
                >
                  {playback.kind === 'refutation' ? 'Refutation' : 'Best line'}
                </span>
                <span className="font-mono text-zinc-200 truncate">{playback.sans.join(' ')}</span>
                <button
                  onClick={stopPlayback}
                  className="ml-auto px-2 py-0.5 rounded bg-[#2e2c28] hover:bg-[#3c3934] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3 h-3" /> Back
                </button>
              </div>
            ) : sandboxFen ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold flex items-center gap-1">
                  <GitBranch className="w-3.5 h-3.5" /> Try it yourself
                </span>
                <span className="text-zinc-300 text-[11px]">Drag a piece, the engine shows what it thinks</span>
                <button
                  onClick={() => {
                    setSandboxFen(null);
                    setSandboxLastMove(null);
                  }}
                  className="ml-1 px-2 py-0.5 rounded bg-[#2e2c28] hover:bg-[#3c3934] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Back to game
                </button>
              </div>
            ) : activeMove ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-mono font-bold text-white">
                  {Math.ceil(activeMove.ply / 2)}
                  {activeMove.color === 'w' ? '.' : '...'} {activeMove.san}
                </span>
                {activeMove.classification && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-bold"
                    style={{ color: coachMeta.color, backgroundColor: coachMeta.bg }}
                  >
                    {coachMeta.label}
                  </span>
                )}
                {activeMove.bestMoveSan &&
                  activeMove.bestMoveUci !== activeMove.uci &&
                  (activeMove.winProbDrop ?? 0) >= 6 && (
                    <span className="text-[11px] text-zinc-300">
                      • Best was <strong className="text-[#9ad163]">{activeMove.bestMoveSan}</strong> (-
                      {Math.round(activeMove.winProbDrop ?? 0)}%)
                    </span>
                  )}
              </div>
            ) : (
              <span className="text-xs text-zinc-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#81b64c]" />
                {game ? 'Step through the game with the arrow keys' : 'Pick a game on the left to begin'}
              </span>
            )}
            <span className="font-mono text-xs text-zinc-400">
              {activeEval ? formatEvalScore(activeEval) : ''}
            </span>
          </div>

          <div className="flex gap-2.5 items-stretch">
            <div className="self-stretch flex">
              <EvalBar score={activeEval} orientation={orientation} />
            </div>
            <div className="flex-1">
              <ChessBoardStage
                fen={displayedFen}
                orientation={orientation}
                theme={boardTheme}
                interactive={!scanning && !playback}
                allowedColor="both"
                onMove={handleSandboxMove}
                lastMove={
                  playback
                    ? playback.last
                    : sandboxFen
                    ? sandboxLastMove
                    : activeMove
                    ? [activeMove.uci.slice(0, 2), activeMove.uci.slice(2, 4)]
                    : null
                }
                showBoardVision={showBoardVision}
                showPawnGeometry={showPawnGeometry}
                customArrows={reviewArrows}
                badge={moveBadge}
              />
            </div>
          </div>

          {/* Scrub & Overlay Controls */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => jumpTo(Math.max(0, viewPly - 1))}
                className="p-1.5 rounded-lg bg-[#262522] hover:bg-[#32302c] text-zinc-200 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => jumpTo(Math.min(moves.length, viewPly + 1))}
                className="p-1.5 rounded-lg bg-[#262522] hover:bg-[#32302c] text-zinc-200 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
                className="p-1.5 rounded-lg bg-[#262522] hover:bg-[#32302c] text-zinc-200 cursor-pointer"
                title="Flip board (F)"
              >
                <FlipVertical2 className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowBoardVision(!showBoardVision)}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                  showBoardVision
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                    : 'bg-[#262522] border-white/10 text-zinc-400'
                }`}
              >
                <Eye className="w-3.5 h-3.5" /> X-Ray
              </button>
              <button
                onClick={() => setShowPawnGeometry(!showPawnGeometry)}
                className={`flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold border cursor-pointer ${
                  showPawnGeometry
                    ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                    : 'bg-[#262522] border-white/10 text-zinc-400'
                }`}
              >
                <Compass className="w-3.5 h-3.5" /> Geometry
              </button>
            </div>
          </div>

          {/* Coach note for the move on the board */}
          {showCoachNote && activeMove && (
            <div
              className="rounded-xl border p-3 space-y-2"
              style={{ borderColor: `${coachMeta.color}55`, backgroundColor: coachMeta.bg }}
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs text-zinc-100 leading-relaxed">{activeMove.reason}</p>
                {activeMove.tacticalMotif && (
                  <span className="shrink-0 px-2 py-0.5 rounded-md bg-black/30 text-[10px] font-bold text-amber-300 border border-amber-400/30">
                    {activeMove.tacticalMotif}
                  </span>
                )}
              </div>
              {isError(activeMove) && (
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() =>
                      void playLineAnimation('refutation', activeMove.fenBefore, activeMove.replyPv ?? [], activeMove.uci)
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3 fill-current" /> Watch refutation
                  </button>
                  {activeMove.bestMoveUci && (
                    <button
                      onClick={() =>
                        void playLineAnimation(
                          'best',
                          activeMove.fenBefore,
                          activeMove.bestPv?.length ? activeMove.bestPv : [activeMove.bestMoveUci!]
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Play className="w-3 h-3 fill-current" /> Watch best line
                    </button>
                  )}
                  {activeMove.color === userColor && (
                    <>
                      <button
                        onClick={() => tryFromHere(activeMove)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Target className="w-3.5 h-3.5 text-[#81b64c]" /> Try it yourself
                      </button>
                      <button
                        onClick={async () => {
                          await savePuzzle(activeMove);
                          onNemesisUpdated();
                          setNotice('Saved this position as a puzzle.');
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <Flame className="w-3.5 h-3.5 text-rose-400" /> Save as puzzle
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: advantage graph + report / moves */}
      <div className="w-[330px] xl:w-[360px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col min-h-0">
        <div className="p-3 border-b border-white/[0.07] bg-[#22211d]">
          {game && (
            <div className="mb-2 text-[11px] text-zinc-300 truncate">
              <strong className="text-white">{game.white}</strong>
              {game.whiteElo ? ` (${game.whiteElo})` : ''} vs <strong className="text-white">{game.black}</strong>
              {game.blackElo ? ` (${game.blackElo})` : ''}
            </div>
          )}
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-2">
            <span>Advantage graph (click to jump)</span>
            <span>White ▲ / Black ▼</span>
          </div>
          <div
            className="relative h-16 w-full rounded-lg bg-[#161512] border border-white/[0.06] overflow-hidden cursor-pointer"
            onClick={(e) => {
              if (moves.length === 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              jumpTo(Math.max(1, Math.round(ratio * moves.length)));
            }}
          >
            <svg viewBox="0 0 300 64" preserveAspectRatio="none" className="w-full h-full">
              <line x1="0" y1="32" x2="300" y2="32" stroke="#3f3f46" strokeDasharray="4 4" strokeWidth="1" />
              {chartPoints && <polyline fill="none" stroke="#81b64c" strokeWidth="2" points={chartPoints} />}
              {moves.length > 0 && viewPly > 0 && (
                <line
                  x1={((viewPly - 1) / Math.max(1, moves.length - 1)) * 300}
                  y1="0"
                  x2={((viewPly - 1) / Math.max(1, moves.length - 1)) * 300}
                  y2="64"
                  stroke="#38bdf8"
                  strokeWidth="1.5"
                />
              )}
            </svg>
          </div>
        </div>

        {/* Live Top-3 Stockfish MultiPV Lines when exploring What-If Sandbox */}
        {sandboxFen && (
          <div className="p-3 border-b border-white/[0.07] bg-[#1b1a17] space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-sky-400">
              Live Stockfish 19 lines
            </div>
            {sandboxLines.length === 0 ? (
              <div className="text-[11px] text-zinc-500 animate-pulse">Calculating top 3 lines...</div>
            ) : (
              sandboxLines.map((ln) => (
                <div
                  key={ln.multipv}
                  className="flex items-center gap-2 text-[11px] font-mono bg-[#23221e] px-2 py-1 rounded-md border border-white/[0.05]"
                >
                  <span className="font-bold text-[#9ad163] w-11 shrink-0">{formatEvalScore(ln.score)}</span>
                  <span className="text-zinc-200 truncate">{formatPvToSan(sandboxFen, ln.pv)}</span>
                </div>
              ))
            )}
          </div>
        )}

        <div className="flex gap-1 p-1.5 bg-[#1b1a17] border-b border-white/[0.07]">
          {(['report', 'moves'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setRightTab(t)}
              disabled={t === 'report' && !analysed}
              className={`flex-1 py-1.5 rounded-md text-[11px] font-bold cursor-pointer capitalize transition disabled:opacity-40 ${
                rightTab === t ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {t === 'report' ? 'Coach report' : 'Moves'}
            </button>
          ))}
        </div>

        {rightTab === 'report' && analysed ? (
          <CoachPanel
            moves={moves}
            userColor={userColor}
            summary={summary}
            opening={opening}
            puzzleCount={puzzleMoves.length}
            notice={notice}
            onJump={jumpTo}
            onMakePuzzles={() => void handleMakePuzzles()}
            onPractice={() => setActiveTab('nemesis')}
          />
        ) : (
          <MoveListPanel moves={moves} activePly={viewPly} onSelectPly={jumpTo} />
        )}

        <div className="p-3 border-t border-white/[0.07] bg-[#22211d]">
          <button
            onClick={handleSparCurrentPosition}
            disabled={moves.length === 0}
            className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-40 text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Swords className="w-4 h-4 text-[#81b64c]" /> Spar This Position vs Stockfish
          </button>
        </div>
      </div>
        </>
      )}
    </div>
  );
};
