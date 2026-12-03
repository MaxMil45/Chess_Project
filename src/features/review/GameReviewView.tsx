import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  FileSearch,
  Play,
  Square,
  Flame,
  Swords,
  ChevronLeft,
  ChevronRight,
  FlipVertical2,
  Eye,
  Compass,
  Sparkles,
  CheckCircle2,
  GitBranch,
  RotateCcw,
} from 'lucide-react';
import type { AnalyzedMove, Color, EngineLine, EvalScore } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  classifyMove,
  computeAverageAccuracy,
  computeSharpness,
  evalToPlayerWinPercent,
  evalToWhiteWinPercent,
  formatEvalScore,
  getClassificationMeta,
} from '../../engine/moveClassifier';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { playMoveSound, uciToSan, tryMove, tryMoveUci } from '../../utils/chessHelpers';
import { addNemesisMistake, db } from '../../db/database';
import { soundFX } from '../../utils/sound';

const SAMPLE_PGN = `1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d4 exd4 6. cxd4 Bb4+ 7. Nc3 Nxe4 8. O-O Nxc3 9. bxc3 Bxc3 10. Qb3 Bxa1 11. Bxf7+ Kf8 12. Bg5 Ne7 13. Ne5 Bxd4 14. Bg6 d5 15. Qf3+ Bf5 16. Bxf5 Bxe5 17. Be6+ Bf6 18. Bxf6`;

interface GameReviewViewProps {
  onNemesisUpdated: () => void;
  onJumpToSituation: (drillId: string) => void;
}

export const GameReviewView: React.FC<GameReviewViewProps> = ({
  onNemesisUpdated,
  onJumpToSituation,
}) => {
  const { boardTheme, showBoardVision, setShowBoardVision, showPawnGeometry, setShowPawnGeometry } =
    useAppStore();

  const [pgnInput, setPgnInput] = useState(SAMPLE_PGN);
  const [userColor, setUserColor] = useState<Color>('w');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState({ current: 0, total: 0 });
  const [errorMsg, setErrorMsg] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  // Interactive "What-If" MultiPV Sandbox state
  const [sandboxFen, setSandboxFen] = useState<string | null>(null);
  const [sandboxLastMove, setSandboxLastMove] = useState<[string, string] | null>(null);
  const [sandboxLines, setSandboxLines] = useState<EngineLine[]>([]);

  const scanTokenRef = useRef(0);
  const sandboxTokenRef = useRef(0);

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

  const handleStopScan = () => {
    scanTokenRef.current += 1;
    stockfishEngine.stop();
    setScanning(false);
  };

  const handleScanPgn = async () => {
    setErrorMsg('');
    setSavedNotice('');
    scanTokenRef.current += 1;
    const token = scanTokenRef.current;

    const loader = new Chess();
    try {
      loader.loadPgn(pgnInput.trim());
    } catch {
      setErrorMsg('Invalid PGN. Paste moves from Chess.com, Lichess, or standard SAN notation.');
      return;
    }

    const verboseHistory = loader.history({ verbose: true });
    if (verboseHistory.length === 0) {
      setErrorMsg('No moves found in PGN.');
      return;
    }

    // Build initial unanalyzed move list
    const replay = new Chess();
    const initialMoves: AnalyzedMove[] = verboseHistory.map((m, idx) => {
      const fenBefore = replay.fen();
      replay.move(m);
      const fenAfter = replay.fen();
      return {
        ply: idx + 1,
        san: m.san,
        uci: `${m.from}${m.to}${m.promotion ?? ''}`,
        fenBefore,
        fenAfter,
        color: m.color,
      };
    });

    setMoves(initialMoves);
    setViewPly(0);
    setOrientation(userColor === 'w' ? 'white' : 'black');
    setScanning(true);
    setScanProgress({ current: 0, total: initialMoves.length });

    // Sequentially scan each position with Stockfish 19 WASM (depth 10, MultiPV=2 for crisp speed)
    // Cache eval of position i so we only evaluate each FEN once!
    let prevLines = (
      await stockfishEngine.analyze({
        fen: initialMoves[0].fenBefore,
        depth: 10,
        multipv: 2,
      })
    ).lines;
    if (token !== scanTokenRef.current) return;

    for (let i = 0; i < initialMoves.length; i++) {
      if (token !== scanTokenRef.current) return;
      const mv = initialMoves[i];

      // Checkmate / stalemate positions have no legal moves, so the engine returns no
      // lines: score them directly instead of leaving the final move unclassified.
      const endChess = new Chess(mv.fenAfter);
      let nextRes: { lines: EngineLine[] };
      if (endChess.isCheckmate()) {
        nextRes = { lines: [{ multipv: 1, depth: 0, score: { type: 'mate', value: mv.color === 'w' ? 1 : -1 }, pv: [], uciMove: '' }] };
      } else if (endChess.isGameOver()) {
        nextRes = { lines: [{ multipv: 1, depth: 0, score: { type: 'cp', value: 0 }, pv: [], uciMove: '' }] };
      } else {
        nextRes = await stockfishEngine.analyze({
          fen: mv.fenAfter,
          depth: 10,
          multipv: 2,
        });
      }
      if (token !== scanTokenRef.current) return;

      const bestBefore = prevLines[0];
      const evalAfter = nextRes.lines[0]?.score;

      if (bestBefore && evalAfter) {
        const winBefore = evalToPlayerWinPercent(bestBefore.score, mv.color);
        const winAfter = evalToPlayerWinPercent(evalAfter, mv.color);
        const sharp = computeSharpness(prevLines, mv.color);
        const bestUci = bestBefore.uciMove;
        const bestSan = uciToSan(mv.fenBefore, bestUci);
        const { classification, drop } = classifyMove({
          winProbBefore: winBefore,
          winProbAfter: winAfter,
          playedUci: mv.uci,
          bestUci,
          sharpness: sharp,
        });

        initialMoves[i] = {
          ...mv,
          classification,
          winProbBefore: winBefore,
          winProbAfter: winAfter,
          winProbDrop: drop,
          bestMoveUci: bestUci,
          bestMoveSan: bestSan,
          sharpness: sharp,
          evalAfter,
        };
      }

      prevLines = nextRes.lines;
      setMoves([...initialMoves]);
      setScanProgress({ current: i + 1, total: initialMoves.length });
    }

    setScanning(false);
    soundFX.playSuccess();
  };

  const handleImportBlundersToNemesis = async () => {
    const blunders = moves.filter(
      (m) =>
        m.color === userColor &&
        (m.winProbDrop ?? 0) >= 12 &&
        m.bestMoveUci &&
        m.bestMoveUci !== m.uci
    );
    if (blunders.length === 0) {
      setSavedNotice('No major blunders (≥12% win drop) found for your side — super clean game!');
      return;
    }
    for (const b of blunders) {
      await addNemesisMistake({
        fen: b.fenBefore,
        playerColor: userColor,
        bestMoveUci: b.bestMoveUci!,
        bestMoveSan: b.bestMoveSan ?? b.bestMoveUci!,
        yourBadMoveSan: b.san,
        winProbDrop: b.winProbDrop ?? 15,
        sourceModule: 'situations',
        sourceTitle: `Game Review • Move ${Math.ceil(b.ply / 2)}`,
      });
    }
    onNemesisUpdated();
    soundFX.playSuccess();
    setSavedNotice(
      `Imported ${blunders.length} critical mistake${blunders.length === 1 ? '' : 's'} into your Nemesis Deck!`
    );
  };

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

  const displayedFen =
    sandboxFen ??
    (viewPly === 0 ? new Chess().fen() : moves[viewPly - 1]?.fenAfter ?? new Chess().fen());
  const activeMove = !sandboxFen && viewPly > 0 ? moves[viewPly - 1] : null;
  const activeEval: EvalScore | null = sandboxFen
    ? sandboxLines[0]?.score ?? null
    : activeMove?.evalAfter ?? null;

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
      return [
        {
          from: best.slice(0, 2),
          to: best.slice(2, 4),
          color: '#81b64c',
          label: '★',
        },
      ];
    }
    if (!activeMove) return [];
    const bad =
      activeMove.classification === 'inaccuracy' ||
      activeMove.classification === 'mistake' ||
      activeMove.classification === 'blunder';
    if (!bad || !activeMove.bestMoveUci || activeMove.bestMoveUci === activeMove.uci) return [];
    return [
      {
        from: activeMove.uci.slice(0, 2),
        to: activeMove.uci.slice(2, 4),
        color: '#ef4444',
        label: '?',
      },
      {
        from: activeMove.bestMoveUci.slice(0, 2),
        to: activeMove.bestMoveUci.slice(2, 4),
        color: '#81b64c',
        label: '★',
      },
    ];
  }, [activeMove, sandboxFen, sandboxLines]);

  const { whiteAcc, blackAcc, counts } = useMemo(() => {
    const wDrops = moves
      .filter((m) => m.color === 'w' && m.winProbDrop !== undefined)
      .map((m) => m.winProbDrop!);
    const bDrops = moves
      .filter((m) => m.color === 'b' && m.winProbDrop !== undefined)
      .map((m) => m.winProbDrop!);
    const myMoves = moves.filter((m) => m.color === userColor);
    return {
      whiteAcc: wDrops.length > 0 ? computeAverageAccuracy(wDrops) : null,
      blackAcc: bDrops.length > 0 ? computeAverageAccuracy(bDrops) : null,
      counts: {
        great: myMoves.filter((m) => m.classification === 'great').length,
        best: myMoves.filter((m) => m.classification === 'best').length,
        inaccuracy: myMoves.filter((m) => m.classification === 'inaccuracy').length,
        mistake: myMoves.filter((m) => m.classification === 'mistake').length,
        blunder: myMoves.filter((m) => m.classification === 'blunder').length,
      },
    };
  }, [moves, userColor]);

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

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left PGN Input & Accuracy Summary */}
      <div className="w-[290px] xl:w-[315px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col p-3.5 gap-3 overflow-y-auto">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <FileSearch className="w-4 h-4 text-[#81b64c]" /> Free Game Review
          </h2>
          <p className="text-[11px] text-zinc-400">
            100% local Stockfish 19 review • Unlimited • $0
          </p>
        </div>

        {/* Side selector */}
        <div className="grid grid-cols-2 gap-1.5">
          {(['w', 'b'] as const).map((c) => (
            <button
              key={c}
              onClick={() => {
                setUserColor(c);
                setOrientation(c === 'w' ? 'white' : 'black');
              }}
              className={`py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer transition ${
                userColor === c
                  ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                  : 'bg-[#252420] border-white/[0.06] text-zinc-400'
              }`}
            >
              I Played {c === 'w' ? 'White' : 'Black'}
            </button>
          ))}
        </div>

        {/* PGN Textarea */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold text-zinc-300">Paste Game PGN</label>
            <button
              onClick={() => setPgnInput(SAMPLE_PGN)}
              className="text-[10px] text-sky-400 hover:underline cursor-pointer"
            >
              Load Sample Game
            </button>
          </div>
          <textarea
            value={pgnInput}
            onChange={(e) => setPgnInput(e.target.value)}
            rows={5}
            placeholder="Paste PGN from Chess.com or Lichess..."
            className="w-full rounded-xl bg-[#161512] border border-white/10 p-2.5 text-[11px] font-mono text-zinc-200 focus:outline-none focus:border-[#81b64c] resize-none"
          />
          {errorMsg && <p className="text-[11px] text-rose-400">{errorMsg}</p>}
        </div>

        {/* Scan / Stop button */}
        {scanning ? (
          <div className="space-y-2">
            <div className="w-full h-2 rounded-full bg-[#2a2925] overflow-hidden">
              <div
                className="h-full bg-[#81b64c] transition-all duration-150"
                style={{
                  width: `${
                    scanProgress.total > 0
                      ? (scanProgress.current / scanProgress.total) * 100
                      : 0
                  }%`,
                }}
              />
            </div>
            <button
              onClick={handleStopScan}
              className="w-full py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" /> Stop Scan ({scanProgress.current}/
              {scanProgress.total})
            </button>
          </div>
        ) : (
          <button
            onClick={handleScanPgn}
            className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Scan Game With Stockfish 19
          </button>
        )}

        {/* Accuracy Cards */}
        {(whiteAcc !== null || blackAcc !== null) && (
          <div className="space-y-2.5 pt-2 border-t border-white/[0.07]">
            <div className="grid grid-cols-2 gap-2">
              <div className="p-2.5 rounded-xl bg-[#252420] border border-white/[0.06] text-center">
                <div className="text-[10px] uppercase font-bold text-zinc-400">White Acc</div>
                <div className="text-xl font-black font-mono text-white mt-0.5">
                  {whiteAcc !== null ? `${whiteAcc}%` : '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-[#252420] border border-white/[0.06] text-center">
                <div className="text-[10px] uppercase font-bold text-zinc-400">Black Acc</div>
                <div className="text-xl font-black font-mono text-white mt-0.5">
                  {blackAcc !== null ? `${blackAcc}%` : '—'}
                </div>
              </div>
            </div>

            {/* Classification Breakdown for User */}
            <div className="rounded-xl bg-[#22211d] border border-white/[0.05] p-2.5 space-y-1 text-[11px]">
              <div className="text-[10px] font-bold uppercase text-zinc-400 mb-1">
                Your Moves ({userColor === 'w' ? 'White' : 'Black'})
              </div>
              <div className="flex justify-between">
                <span className="text-sky-400 font-semibold">! Great Only-Moves</span>
                <span className="font-mono font-bold">{counts.great}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#81b64c] font-semibold">★ Best Moves</span>
                <span className="font-mono font-bold">{counts.best}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-amber-300 font-semibold">?! Inaccuracies</span>
                <span className="font-mono font-bold">{counts.inaccuracy}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-orange-400 font-semibold">? Mistakes</span>
                <span className="font-mono font-bold">{counts.mistake}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-rose-400 font-semibold">?? Blunders</span>
                <span className="font-mono font-bold">{counts.blunder}</span>
              </div>
            </div>

            <button
              onClick={handleImportBlundersToNemesis}
              className="w-full py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Flame className="w-4 h-4 text-rose-400" /> Send Blunders to Nemesis Deck
            </button>
            {savedNotice && (
              <div className="text-[11px] text-emerald-300 flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{savedNotice}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Center Board Stage */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(74vh,640px)] flex flex-col gap-2.5">
          {/* Active Move / Sandbox Commentary Strip */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07]">
            {sandboxFen ? (
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 font-bold flex items-center gap-1">
                  <GitBranch className="w-3.5 h-3.5" /> What-If Sandbox
                </span>
                <span className="text-zinc-300 text-[11px]">
                  Drag any piece to test variations live
                </span>
                <button
                  onClick={() => {
                    setSandboxFen(null);
                    setSandboxLastMove(null);
                  }}
                  className="ml-1 px-2 py-0.5 rounded bg-[#2e2c28] hover:bg-[#3c3934] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" /> Return to Game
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
                    style={{
                      color: getClassificationMeta(activeMove.classification).color,
                      backgroundColor: getClassificationMeta(activeMove.classification).bg,
                    }}
                  >
                    {getClassificationMeta(activeMove.classification).label}
                  </span>
                )}
                {activeMove.bestMoveSan &&
                  activeMove.bestMoveUci !== activeMove.uci &&
                  (activeMove.winProbDrop ?? 0) >= 6 && (
                    <span className="text-[11px] text-zinc-300">
                      • Best was <strong className="text-[#9ad163]">{activeMove.bestMoveSan}</strong>{' '}
                      (-{Math.round(activeMove.winProbDrop ?? 0)}%)
                    </span>
                  )}
              </div>
            ) : (
              <span className="text-xs text-zinc-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#81b64c]" />
                Scan a game to inspect every move & arrow comparison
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
                interactive={!scanning}
                allowedColor="both"
                onMove={handleSandboxMove}
                lastMove={
                  sandboxFen
                    ? sandboxLastMove
                    : activeMove
                    ? [activeMove.uci.slice(0, 2), activeMove.uci.slice(2, 4)]
                    : null
                }
                showBoardVision={showBoardVision}
                showPawnGeometry={showPawnGeometry}
                customArrows={reviewArrows}
              />
            </div>
          </div>

          {/* Scrub & Overlay Controls */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setSandboxFen(null);
                  setViewPly((p) => Math.max(0, p - 1));
                }}
                className="p-1.5 rounded-lg bg-[#262522] hover:bg-[#32302c] text-zinc-200 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setSandboxFen(null);
                  setViewPly((p) => Math.min(moves.length, p + 1));
                }}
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
        </div>
      </div>

      {/* Right Eval Graph + Move List */}
      <div className="w-[330px] xl:w-[360px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col">
        {/* Interactive Win% Advantage Sparkline */}
        <div className="p-3 border-b border-white/[0.07] bg-[#22211d]">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-2">
            <span>Advantage Graph (Click to jump)</span>
            <span>White ▲ / Black ▼</span>
          </div>
          <div
            className="relative h-16 w-full rounded-lg bg-[#161512] border border-white/[0.06] overflow-hidden cursor-pointer"
            onClick={(e) => {
              if (moves.length === 0) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
              setSandboxFen(null);
              setViewPly(Math.max(1, Math.round(ratio * moves.length)));
            }}
          >
            <svg viewBox="0 0 300 64" preserveAspectRatio="none" className="w-full h-full">
              <line x1="0" y1="32" x2="300" y2="32" stroke="#3f3f46" strokeDasharray="4 4" strokeWidth="1" />
              {chartPoints && (
                <polyline
                  fill="none"
                  stroke="#81b64c"
                  strokeWidth="2"
                  points={chartPoints}
                />
              )}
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
              Live Stockfish 19 MultiPV Lines
            </div>
            {sandboxLines.length === 0 ? (
              <div className="text-[11px] text-zinc-500 animate-pulse">Calculating top 3 lines...</div>
            ) : (
              sandboxLines.map((ln) => (
                <div
                  key={ln.multipv}
                  className="flex items-center gap-2 text-[11px] font-mono bg-[#23221e] px-2 py-1 rounded-md border border-white/[0.05]"
                >
                  <span className="font-bold text-[#9ad163] w-11 shrink-0">
                    {formatEvalScore(ln.score)}
                  </span>
                  <span className="text-zinc-200 truncate">
                    {formatPvToSan(sandboxFen, ln.pv)}
                  </span>
                </div>
              ))
            )}
          </div>
        )}

        <MoveListPanel
          moves={moves}
          activePly={viewPly}
          onSelectPly={(p) => {
            setSandboxFen(null);
            setViewPly(p);
          }}
        />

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
    </div>
  );
};
