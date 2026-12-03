import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Compass,
  Lock,
  Unlock,
  RotateCcw,
  Lightbulb,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  ArrowRight,
  Trash2,
  Shuffle,
} from 'lucide-react';
import { PAWN_RACE_PUZZLES } from '../../data/pawnRaces';
import { generateVerifiedPawnRace } from '../../analysis/pawnRaceGenerator';
import type {
  AnalyzedMove,
  EvalScore,
  PawnRaceOutcome,
  PawnRacePuzzle,
} from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { analyzePawnGeometry } from '../../analysis/pawnGeometry';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  classifyMove,
  computeSharpness,
  evalToPlayerWinPercent,
  formatEvalScore,
} from '../../engine/moveClassifier';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { playMoveSound, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { addNemesisMistake, db, recordDrillAttempt } from '../../db/database';

interface PawnRacesViewProps {
  initialPuzzleId?: string | null;
  onNemesisUpdated: () => void;
}

export const PawnRacesView: React.FC<PawnRacesViewProps> = ({
  initialPuzzleId,
  onNemesisUpdated,
}) => {
  const { boardTheme, showEvalBar } = useAppStore();

  const [generatedPuzzles, setGeneratedPuzzles] = useState<PawnRacePuzzle[]>([]);
  const [generating, setGenerating] = useState(false);
  const allPuzzles = useMemo(
    () => [...generatedPuzzles, ...PAWN_RACE_PUZZLES],
    [generatedPuzzles]
  );

  const [selectedId, setSelectedId] = useState<string>(
    initialPuzzleId || PAWN_RACE_PUZZLES[0].id
  );
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set());

  const puzzle = useMemo(
    () => allPuzzles.find((p) => p.id === selectedId) || PAWN_RACE_PUZZLES[0],
    [allPuzzles, selectedId]
  );

  const [fen, setFen] = useState(puzzle.fen);
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [evalScore, setEvalScore] = useState<EvalScore | null>(null);
  const [showGeometry, setShowGeometry] = useState(true);
  const [botThinking, setBotThinking] = useState(false);
  const [solved, setSolved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // Novel Feature: Calculation Lock-In Mode!
  const [calcLockEnabled, setCalcLockEnabled] = useState(true);
  const [calcUnlocked, setCalcUnlocked] = useState(false);
  const [predictedOutcome, setPredictedOutcome] = useState<PawnRaceOutcome | null>(null);
  const [ghostStartSquare, setGhostStartSquare] = useState<string | null>(null);
  const [ghostMoves, setGhostMoves] = useState<{ from: string; to: string }[]>([]);

  const sessionTokenRef = useRef(0);

  const loadSolved = useCallback(async () => {
    const rows = await db.drillProgress.where('module').equals('pawn-races').toArray();
    setSolvedIds(new Set(rows.filter((r) => r.solves > 0).map((r) => r.drillId)));
  }, []);

  useEffect(() => {
    loadSolved();
  }, [loadSolved]);

  const resetPuzzle = useCallback((target: PawnRacePuzzle) => {
    sessionTokenRef.current += 1;
    stockfishEngine.stop();
    setFen(target.fen);
    setMoves([]);
    setViewPly(0);
    setEvalScore(null);
    setBotThinking(false);
    setSolved(false);
    setFailed(false);
    setHintArrow(null);
    setCalcUnlocked(false);
    setPredictedOutcome(null);
    setGhostStartSquare(null);
    setGhostMoves([]);
    setFeedback({
      type: 'info',
      text: `Objective: ${target.goal === 'win' ? 'Win the pawn race' : 'Hold the draw'} as ${
        target.playerColor === 'w' ? 'White' : 'Black'
      }.`,
    });
  }, []);

  useEffect(() => {
    resetPuzzle(puzzle);
  }, [puzzle, resetPuzzle]);

  const displayedFen = viewPly === 0 ? puzzle.fen : moves[viewPly - 1]?.fenAfter ?? fen;
  const geo = useMemo(() => analyzePawnGeometry(displayedFen), [displayedFen]);

  // Square clicks during Calculation Lock-In build numbered visualization ghost arrows!
  const handleSquareClick = (sq: string) => {
    if (!calcLockEnabled || calcUnlocked) return;
    if (!ghostStartSquare) {
      setGhostStartSquare(sq);
    } else if (ghostStartSquare === sq) {
      setGhostStartSquare(null);
    } else {
      setGhostMoves((prev) => [...prev.slice(-4), { from: ghostStartSquare, to: sq }]);
      setGhostStartSquare(null);
    }
  };

  const handleCommitCalculation = () => {
    if (!predictedOutcome) {
      setFeedback({
        type: 'warning',
        text: 'Select who wins (or Draw) first before unlocking the board!',
      });
      return;
    }
    const rightPrediction = predictedOutcome === puzzle.expectedOutcome;
    setCalcUnlocked(true);
    setGhostStartSquare(null);

    if (rightPrediction) {
      soundFX.playSuccess();
      setFeedback({
        type: 'success',
        text: `Spot-on evaluation! Now execute your calculated line on the board.`,
      });
    } else {
      soundFX.playError();
      setFeedback({
        type: 'warning',
        text: `Recheck the tempos! True evaluation is "${puzzle.expectedOutcome.replace(
          '-',
          ' '
        )}". Board unlocked — play it out to see why!`,
      });
    }
  };

  const handlePlayerMove = async (from: string, to: string, promotion?: string) => {
    if (botThinking || solved || viewPly !== moves.length) return;
    const fenBefore = fen;
    const chess = new Chess(fenBefore);
    const mv = chess.move({ from, to, promotion: promotion as any });
    if (!mv) return;

    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const fenAfter = chess.fen();
    playMoveSound(mv, chess.inCheck());
    setHintArrow(null);
    setGhostMoves([]);

    const newPly = moves.length + 1;
    const nextMoves: AnalyzedMove[] = [
      ...moves,
      { ply: newPly, san: mv.san, uci, fenBefore, fenAfter, color: puzzle.playerColor },
    ];
    setFen(fenAfter);
    setMoves(nextMoves);
    setViewPly(newPly);

    const token = sessionTokenRef.current;
    setBotThinking(true);

    // Evaluate with Stockfish 19 depth 14 for pure K+P accuracy
    const preEval = await stockfishEngine.analyze({ fen: fenBefore, depth: 14, multipv: 2 });
    if (token !== sessionTokenRef.current) return;

    const postEval = await stockfishEngine.analyze({ fen: fenAfter, depth: 14, multipv: 1 });
    if (token !== sessionTokenRef.current) return;

    const scoreAfter = postEval.lines[0]?.score ?? null;
    if (scoreAfter) setEvalScore(scoreAfter);

    if (preEval.lines[0] && postEval.lines[0]) {
      const winBefore = evalToPlayerWinPercent(preEval.lines[0].score, puzzle.playerColor);
      const winAfter = evalToPlayerWinPercent(postEval.lines[0].score, puzzle.playerColor);
      const sharp = computeSharpness(preEval.lines, puzzle.playerColor);
      const bestUci = preEval.lines[0].uciMove;
      const bestSan = uciToSan(fenBefore, bestUci);
      const { classification, drop } = classifyMove({
        winProbBefore: winBefore,
        winProbAfter: winAfter,
        playedUci: uci,
        bestUci,
        sharpness: sharp,
      });

      setMoves((prev) =>
        prev.map((m) =>
          m.ply === newPly
            ? {
                ...m,
                classification,
                winProbDrop: drop,
                bestMoveUci: bestUci,
                bestMoveSan: bestSan,
                evalAfter: scoreAfter ?? undefined,
              }
            : m
        )
      );

      // Did the player blow the pawn race by losing a tempo?
      const blewWin = puzzle.goal === 'win' && winAfter < 65 && drop >= 14;
      const blewDraw = puzzle.goal === 'draw' && winAfter < 30 && drop >= 14;

      if (blewWin || blewDraw) {
        soundFX.playError();
        setFailed(true);
        setHintArrow({
          from: bestUci.slice(0, 2),
          to: bestUci.slice(2, 4),
          color: '#81b64c',
          label: '★',
        });
        setFeedback({
          type: 'error',
          text: `Tempo lost! ${mv.san} threw away the ${puzzle.goal} (Best was ${bestSan}). Saved to Nemesis Deck!`,
        });
        await addNemesisMistake({
          fen: fenBefore,
          playerColor: puzzle.playerColor,
          bestMoveUci: bestUci,
          bestMoveSan: bestSan,
          yourBadMoveSan: mv.san,
          winProbDrop: drop,
          sourceModule: 'pawn-races',
          sourceTitle: puzzle.title,
        });
        onNemesisUpdated();
        setBotThinking(false);
        return;
      }

      // Check victory condition!
      const playerMovesPlayed = nextMoves.filter((m) => m.color === puzzle.playerColor).length;
      const promoted = Boolean(mv.promotion);
      const winningThresholdMet =
        puzzle.goal === 'win' &&
        (chess.isCheckmate() || (promoted && winAfter >= 90) || (playerMovesPlayed >= 4 && winAfter >= 93));
      const drawingThresholdMet =
        puzzle.goal === 'draw' &&
        (chess.isDraw() || (playerMovesPlayed >= 4 && winAfter >= 44));

      if (winningThresholdMet || drawingThresholdMet) {
        soundFX.playSuccess();
        setSolved(true);
        setFeedback({
          type: 'success',
          text: `Puzzle Solved! ${puzzle.explanation}`,
        });
        await recordDrillAttempt({
          drillId: puzzle.id,
          module: 'pawn-races',
          solved: true,
        });
        loadSolved();
        setBotThinking(false);
        return;
      }
    }

    // Stockfish plays optimal defensive reply!
    const reply = await stockfishEngine.analyze({ fen: fenAfter, depth: 14, multipv: 1 });
    if (token !== sessionTokenRef.current) return;

    if (reply.bestMove) {
      const botChess = new Chess(fenAfter);
      const bFrom = reply.bestMove.slice(0, 2);
      const bTo = reply.bestMove.slice(2, 4);
      const bPromo = reply.bestMove.length === 5 ? (reply.bestMove[4] as any) : undefined;
      const bMove = botChess.move({ from: bFrom, to: bTo, promotion: bPromo });
      if (bMove) {
        playMoveSound(bMove, botChess.inCheck());
        const bFen = botChess.fen();
        const bPly = newPly + 1;
        setFen(bFen);
        setMoves((prev) => [
          ...prev,
          {
            ply: bPly,
            san: bMove.san,
            uci: reply.bestMove!,
            fenBefore: fenAfter,
            fenAfter: bFen,
            color: bMove.color,
          },
        ]);
        setViewPly(bPly);

        if (botChess.isDraw() && puzzle.goal === 'draw') {
          soundFX.playSuccess();
          setSolved(true);
          setFeedback({ type: 'success', text: `Draw secured! ${puzzle.explanation}` });
          await recordDrillAttempt({ drillId: puzzle.id, module: 'pawn-races', solved: true });
          loadSolved();
        }
      }
    }

    setBotThinking(false);
  };

  const handleHint = async () => {
    const res = await stockfishEngine.analyze({ fen: displayedFen, depth: 15, multipv: 1 });
    if (res.bestMove) {
      const san = uciToSan(displayedFen, res.bestMove);
      setHintArrow({
        from: res.bestMove.slice(0, 2),
        to: res.bestMove.slice(2, 4),
        color: '#81b64c',
        label: '★',
      });
      setFeedback({
        type: 'info',
        text: `Hint: ${puzzle.hintText} (Engine best: ${san})`,
      });
    }
  };

  const handleGenerateFresh = async () => {
    if (generating) return;
    setGenerating(true);
    setFeedback({
      type: 'info',
      text: 'Generating & verifying a fresh sharp pawn race with Stockfish 19...',
    });
    try {
      const fresh = await generateVerifiedPawnRace();
      setGeneratedPuzzles((prev) => [fresh, ...prev.slice(0, 9)]);
      setSelectedId(fresh.id);
    } finally {
      setGenerating(false);
    }
  };

  const handleNextPuzzle = () => {
    const idx = allPuzzles.findIndex((p) => p.id === puzzle.id);
    const next = allPuzzles[(idx + 1) % allPuzzles.length];
    setSelectedId(next.id);
  };

  const activeCalcLock = calcLockEnabled && !calcUnlocked;
  const inspectedMove = viewPly > 0 ? moves[viewPly - 1] : null;
  const tempoDiffArrows: BoardArrow[] = useMemo(() => {
    if (
      !inspectedMove ||
      !inspectedMove.bestMoveUci ||
      inspectedMove.bestMoveUci === inspectedMove.uci ||
      (inspectedMove.winProbDrop ?? 0) < 10
    ) {
      return [];
    }
    return [
      {
        from: inspectedMove.uci.slice(0, 2),
        to: inspectedMove.uci.slice(2, 4),
        color: '#ef4444',
        label: '?',
      },
      {
        from: inspectedMove.bestMoveUci.slice(0, 2),
        to: inspectedMove.bestMoveUci.slice(2, 4),
        color: '#81b64c',
        label: '★',
      },
    ];
  }, [inspectedMove]);

  const boardArrows: BoardArrow[] = [
    ...(hintArrow ? [hintArrow] : []),
    ...tempoDiffArrows,
    ...ghostMoves.map((gm, i) => ({
      from: gm.from,
      to: gm.to,
      color: '#38bdf8',
      label: String(i + 1),
    })),
  ];

  const lastMovePair: [string, string] | null =
    viewPly > 0 && moves[viewPly - 1]
      ? [moves[viewPly - 1].uci.slice(0, 2), moves[viewPly - 1].uci.slice(2, 4)]
      : null;

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Puzzle Pack Drawer */}
      <div className="w-[270px] xl:w-[295px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col">
        <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
          <div>
            <h2 className="text-sm font-bold text-white tracking-tight">Pawn Race Lab</h2>
            <p className="text-[11px] text-zinc-400">
              {solvedIds.size} / {PAWN_RACE_PUZZLES.length} curated + infinite generator
            </p>
          </div>
          <button
            onClick={handleGenerateFresh}
            disabled={generating}
            className="w-full py-2 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-60 text-[#161512] font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Shuffle className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            {generating ? 'Verifying w/ Stockfish 19...' : 'Generate Fresh Pawn Race'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {allPuzzles.map((p) => {
            const active = p.id === puzzle.id;
            const isSolved = solvedIds.has(p.id);
            return (
              <button
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#2a2925] border-[#81b64c]/60'
                    : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100 leading-snug">
                    {p.title}
                  </span>
                  {isSolved ? (
                    <CheckCircle2 className="w-4 h-4 text-[#81b64c] shrink-0" />
                  ) : (
                    <span className="text-[10px] font-mono text-zinc-500">
                      {'★'.repeat(p.difficulty)}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-zinc-400">
                  <span>{p.category}</span>
                  <span className="uppercase font-bold text-zinc-500">{p.goal}</span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Center Stage */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(74vh,640px)] flex flex-col gap-2.5">
          {/* Live Pawn Geometry & Race Tempo HUD */}
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07]">
            <div className="flex items-center gap-3 text-xs">
              <span className="font-bold text-white flex items-center gap-1.5">
                <Compass className="w-4 h-4 text-emerald-400" />
                Race HUD
              </span>
              <span className="text-zinc-300 font-mono text-[11px]">
                W: {geo.fastestWhiteTempo !== null ? `${geo.fastestWhiteTempo}t` : '—'} | B:{' '}
                {geo.fastestBlackTempo !== null ? `${geo.fastestBlackTempo}t` : '—'}
              </span>
              {geo.opposition && geo.opposition.type !== 'none' && (
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                  {geo.opposition.type} opp ({geo.opposition.holder === 'w' ? 'White' : 'Black'})
                </span>
              )}
            </div>
            <button
              onClick={() => setShowGeometry((s) => !s)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                showGeometry
                  ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                  : 'bg-[#2a2925] text-zinc-400'
              }`}
            >
              {showGeometry ? 'Rule of Square: ON' : 'Rule of Square: OFF'}
            </button>
          </div>

          {/* Eval + Board */}
          <div className="flex gap-2.5 items-stretch">
            <div className="self-stretch flex">
              <EvalBar
                score={evalScore}
                orientation={puzzle.playerColor === 'w' ? 'white' : 'black'}
                hidden={!showEvalBar || activeCalcLock}
              />
            </div>
            <div className="flex-1">
              <ChessBoardStage
                fen={displayedFen}
                orientation={puzzle.playerColor === 'w' ? 'white' : 'black'}
                theme={boardTheme}
                interactive={!botThinking && !solved && !failed && !activeCalcLock && viewPly === moves.length}
                allowedColor={puzzle.playerColor}
                lastMove={lastMovePair}
                onMove={handlePlayerMove}
                showPawnGeometry={showGeometry}
                customArrows={boardArrows}
                highlightedSquares={
                  ghostStartSquare ? [{ square: ghostStartSquare, color: '#38bdf8' }] : []
                }
                onSquareClick={handleSquareClick}
                calculationLockMode={activeCalcLock}
              />
            </div>
          </div>

          <div className="text-[11px] text-zinc-400 px-1 flex items-center justify-between">
            <span>{geo.raceSummary}</span>
            <span className="font-mono text-zinc-500">
              {evalScore && !activeCalcLock ? `SF19: ${formatEvalScore(evalScore)}` : ''}
            </span>
          </div>
        </div>
      </div>

      {/* Right Control Panel */}
      <div className="w-[345px] xl:w-[380px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col">
        {/* Calculation Lock-In Card (Novel Feature!) */}
        <div className="p-3.5 border-b border-white/[0.07] bg-[#23221e]">
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5 text-xs font-bold text-white">
              {activeCalcLock ? (
                <Lock className="w-3.5 h-3.5 text-sky-400" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-[#81b64c]" />
              )}
              <span>Calculation Lock-In</span>
            </div>
            <button
              onClick={() => {
                setCalcLockEnabled((v) => !v);
                setCalcUnlocked(false);
                setGhostMoves([]);
              }}
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full cursor-pointer ${
                calcLockEnabled
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-zinc-700 text-zinc-300'
              }`}
            >
              {calcLockEnabled ? 'ACTIVE' : 'OFF'}
            </button>
          </div>

          {activeCalcLock ? (
            <div className="space-y-2.5">
              <p className="text-[11px] text-zinc-300 leading-relaxed">
                Calculate <strong>before</strong> moving! Click two squares on the board to draw numbered ghost arrows for your planned line, predict the outcome, then commit.
              </p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'white-wins', label: 'White Wins' },
                    { id: 'draw', label: 'Draw' },
                    { id: 'black-wins', label: 'Black Wins' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setPredictedOutcome(opt.id)}
                    className={`py-1.5 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                      predictedOutcome === opt.id
                        ? 'bg-sky-500/25 border-sky-400 text-white'
                        : 'bg-[#181714] border-white/10 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                {ghostMoves.length > 0 && (
                  <button
                    onClick={() => setGhostMoves([])}
                    className="px-2.5 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-300 text-xs flex items-center gap-1 cursor-pointer"
                    title="Clear planned arrows"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> {ghostMoves.length}
                  </button>
                )}
                <button
                  onClick={handleCommitCalculation}
                  className="flex-1 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs transition cursor-pointer"
                >
                  Commit Calculation & Unlock Board
                </button>
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-zinc-400">
              Board unlocked — prove your line cleanly against Stockfish 19!
            </div>
          )}
        </div>

        {/* Feedback Banner */}
        {feedback && (
          <div
            className={`px-3.5 py-2.5 text-xs border-b border-white/[0.06] flex items-start gap-2 ${
              feedback.type === 'success'
                ? 'bg-emerald-500/15 text-emerald-200'
                : feedback.type === 'error'
                ? 'bg-rose-500/15 text-rose-200'
                : feedback.type === 'warning'
                ? 'bg-amber-500/15 text-amber-200'
                : 'bg-sky-500/10 text-sky-200'
            }`}
          >
            {feedback.type === 'error' || feedback.type === 'warning' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{feedback.text}</span>
          </div>
        )}

        {/* Tempo Lesson Card (revealed on solve or failure) */}
        {(solved || failed) && (
          <div className="p-3.5 border-b border-white/[0.07] bg-[#252420]">
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-400 mb-1">
              Tempo Principle
            </div>
            <p className="text-xs text-zinc-200 leading-relaxed">{puzzle.tempoLesson}</p>
          </div>
        )}

        {/* Move History */}
        <MoveListPanel moves={moves} activePly={viewPly} onSelectPly={setViewPly} />

        {/* Footer Controls */}
        <div className="p-3 border-t border-white/[0.07] bg-[#22211d] space-y-2">
          {solved && (
            <button
              onClick={handleNextPuzzle}
              className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              Next Pawn Race Study <ArrowRight className="w-4 h-4" />
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleHint}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> Hint
            </button>
            <button
              onClick={() => resetPuzzle(puzzle)}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Retry
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
