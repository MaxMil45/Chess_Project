import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Compass,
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
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { playMoveSound, uciToSan, tryMove } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { MistakeNote } from '../../components/training/MistakeNote';
import { addNemesisMistake, db, recordDrillAttempt } from '../../db/database';

const OUTCOME_TEXT: Record<PawnRaceOutcome, string> = {
  'white-wins': 'White wins',
  draw: 'it is a draw',
  'black-wins': 'Black wins',
};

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
  const [showGeometry, setShowGeometry] = useState(false);
  const [mistake, setMistake] = useState<{ played: string; best: string; why: string } | null>(null);
  const [predictions, setPredictions] = useState({ right: 0, total: 0 });
  const [botThinking, setBotThinking] = useState(false);
  const [solved, setSolved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // Predict the result before the board unlocks.
  const [calcLockEnabled, setCalcLockEnabled] = useState(true);
  const [calcUnlocked, setCalcUnlocked] = useState(false);
  const [predictedOutcome, setPredictedOutcome] = useState<PawnRaceOutcome | null>(null);
  const [ghostStartSquare, setGhostStartSquare] = useState<string | null>(null);
  const [ghostMoves, setGhostMoves] = useState<{ from: string; to: string }[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const sessionTokenRef = useRef(0);
  const activeCalcLock = calcLockEnabled && !calcUnlocked;

  useEffect(
    () => () => {
      sessionTokenRef.current += 1;
      stockfishEngine.stop();
    },
    []
  );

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
    setMistake(null);
    setHintArrow(null);
    setCalcUnlocked(false);
    setPredictedOutcome(null);
    setGhostStartSquare(null);
    setGhostMoves([]);
    setFeedback(null);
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
        text: 'Choose a result first.',
      });
      return;
    }
    const rightPrediction = predictedOutcome === puzzle.expectedOutcome;
    setCalcUnlocked(true);
    setGhostStartSquare(null);
    setPredictions((n) => ({ right: n.right + (rightPrediction ? 1 : 0), total: n.total + 1 }));
    const task = `${puzzle.goal === 'win' ? 'Win' : 'Hold the draw'} as ${puzzle.playerColor === 'w' ? 'White' : 'Black'}.`;

    if (rightPrediction) {
      soundFX.playSuccess();
      setFeedback({
        type: 'success',
        text: `Right: ${OUTCOME_TEXT[puzzle.expectedOutcome]}. Now prove it on the board. ${task}`,
      });
    } else {
      soundFX.playError();
      setFeedback({
        type: 'warning',
        text: `Not quite: with best play ${OUTCOME_TEXT[puzzle.expectedOutcome]}. Play it out to see why. ${task}`,
      });
    }
  };

  const handlePlayerMove = async (from: string, to: string, promotion?: string) => {
    if (botThinking || solved || viewPly !== moves.length) return;
    const fenBefore = fen;
    const chess = new Chess(fenBefore);
    const mv = tryMove(chess, from, to, promotion);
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

    try {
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
        setFeedback({
          type: 'error',
          text: `${mv.san} threw away the ${puzzle.goal}.`,
        });
        const bestPv = preEval.lines[0].pv.slice(0, 6);
        const replyPv = postEval.lines[0].pv.slice(0, 6);
        const outcome = winAfter < 25 ? 'a loss' : 'a draw';
        const reply = replyPv[0] ? ` Your opponent answers ${uciToSan(fenAfter, replyPv[0])}.` : '';
        const why = `${mv.san} turns a ${puzzle.goal} into ${outcome}.${reply}`;
        setMistake({ played: mv.san, best: bestSan, why });
        await addNemesisMistake({
          fen: fenBefore,
          playerColor: puzzle.playerColor,
          bestMoveUci: bestUci,
          bestMoveSan: bestSan,
          yourBadMoveSan: mv.san,
          yourBadMoveUci: uci,
          bestPv,
          replyPv,
          why: `${why} ${puzzle.tempoLesson}`,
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
          text: `Solved. ${puzzle.explanation}`,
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

      // Reuse depth-14 postEval.bestMove instead of running a duplicate depth-14 search!
      const replyBestMove = postEval.bestMove ?? postEval.lines[0]?.uciMove ?? null;
      if (replyBestMove) {
        const botChess = new Chess(fenAfter);
        const bFrom = replyBestMove.slice(0, 2);
        const bTo = replyBestMove.slice(2, 4);
        const bPromo = replyBestMove.length === 5 ? (replyBestMove[4] as any) : undefined;
        const bMove = tryMove(botChess, bFrom, bTo, bPromo);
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
              uci: replyBestMove,
              fenBefore: fenAfter,
              fenAfter: bFen,
              color: bMove.color,
            },
          ]);
          setViewPly(bPly);

          if (botChess.isDraw() && puzzle.goal === 'draw') {
            soundFX.playSuccess();
            setSolved(true);
            setFeedback({ type: 'success', text: `Draw held. ${puzzle.explanation}` });
            await recordDrillAttempt({ drillId: puzzle.id, module: 'pawn-races', solved: true });
            loadSolved();
          }
        }
      }
    } catch {
      if (token === sessionTokenRef.current) {
        setFeedback({ type: 'error', text: 'Stockfish could not evaluate this move right now. Choose Start again.' });
      }
    } finally {
      if (token === sessionTokenRef.current) setBotThinking(false);
    }
  };

  const handleHint = async () => {
    if (botThinking || generating || activeCalcLock) return;
    const token = sessionTokenRef.current;
    try {
      const res = await stockfishEngine.analyze({ fen: displayedFen, depth: 15, multipv: 1 });
      if (token !== sessionTokenRef.current) return;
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
          text: `${puzzle.hintText} Try ${san}.`,
        });
      }
    } catch {
      if (token === sessionTokenRef.current) {
        setFeedback({ type: 'error', text: 'Could not compute a hint right now.' });
      }
    }
  };

  const handleGenerateFresh = async () => {
    if (generating) return;
    const token = ++sessionTokenRef.current;
    setGenerating(true);
    setFeedback({
      type: 'info',
      text: 'Making a new pawn race and checking it with Stockfish…',
    });
    try {
      const fresh = await generateVerifiedPawnRace(() => token !== sessionTokenRef.current);
      if (token !== sessionTokenRef.current) return;
      if (!fresh) {
        setFeedback({ type: 'warning', text: 'No good position turned up this time. Try again.' });
        return;
      }
      setGeneratedPuzzles((prev) => [fresh, ...prev.slice(0, 9)]);
      setSelectedId(fresh.id);
    } catch {
      if (token === sessionTokenRef.current) {
        setFeedback({ type: 'error', text: 'Stockfish is not available, so a new race could not be checked. Try again.' });
      }
    } finally {
      if (token === sessionTokenRef.current) setGenerating(false);
    }
  };

  /** Back to the start. The result is known by now, so there is nothing left to predict. */
  const restart = () => {
    resetPuzzle(puzzle);
    if (calcUnlocked) setCalcUnlocked(true);
  };

  const handleNextPuzzle = () => {
    const idx = allPuzzles.findIndex((p) => p.id === puzzle.id);
    const next = allPuzzles[(idx + 1) % allPuzzles.length];
    setSelectedId(next.id);
  };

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
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative">
      <MobileTopBar
        buttonLabel="Studies"
        title={puzzle.title}
        subtitle={`${puzzle.category} · ${solvedIds.size}/${PAWN_RACE_PUZZLES.length} solved`}
        onOpen={() => setDrawerOpen(true)}
        rightSlot={
          <button
            onClick={handleGenerateFresh}
            disabled={generating}
            className="px-2 py-1 rounded-lg bg-[#81b64c] disabled:opacity-60 text-[#161512] font-extrabold text-xs flex items-center gap-1 cursor-pointer"
          >
            <Shuffle className={`w-3 h-3 ${generating ? 'animate-spin' : ''}`} /> Fresh
          </button>
        }
      />

      {/* Left Puzzle Pack Drawer */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Pawn Races"
        desktopWidthClass="lg:w-[270px] xl:w-[295px]"
      >
        <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
          <div>
            <h2 className="hidden lg:block text-sm font-bold text-white tracking-tight">Pawn Races</h2>
            <p className="text-xs text-zinc-400">
              {solvedIds.size} / {PAWN_RACE_PUZZLES.length} studies solved
            </p>
          </div>
          <button
            onClick={() => {
              setDrawerOpen(false);
              void handleGenerateFresh();
            }}
            disabled={generating}
            className="w-full py-2 px-3 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-60 text-[#161512] font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Shuffle className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
            {generating ? 'Checking with Stockfish…' : 'New random race'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {allPuzzles.map((p) => {
            const active = p.id === puzzle.id;
            const isSolved = solvedIds.has(p.id);
            return (
              <button
                key={p.id}
                onClick={() => {
                  setSelectedId(p.id);
                  setDrawerOpen(false);
                }}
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
                    <span className="text-[11px] font-mono text-zinc-500">
                      {'★'.repeat(p.difficulty)}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>{p.category}</span>
                  <span className="uppercase font-bold text-zinc-500">{isSolved ? p.goal : ''}</span>
                </div>
              </button>
            );
          })}
        </div>
      </ResponsiveSidebar>

      {/* Center Stage */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,640px)] flex flex-col gap-2 sm:gap-2.5">
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07]" role="status">
            <span className="text-[13px] font-bold text-white">
              {activeCalcLock
                ? `${puzzle.playerColor === 'w' ? 'White' : 'Black'} to move. Who wins?`
                : botThinking
                ? 'Stockfish is thinking…'
                : solved
                ? 'Solved'
                : `${puzzle.goal === 'win' ? 'Win' : 'Hold the draw'} as ${puzzle.playerColor === 'w' ? 'White' : 'Black'}`}
            </span>
            {!activeCalcLock && (
              <button
                aria-pressed={showGeometry}
                onClick={() => setShowGeometry((s) => !s)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  showGeometry ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40' : 'bg-[#2a2925] text-zinc-300'
                }`}
              >
                <Compass className="w-3.5 h-3.5" /> Show the count
              </button>
            )}
          </div>

          {/* Eval + Board */}
          <div className="flex gap-1.5 sm:gap-2.5 items-stretch">
            <div className="self-stretch flex">
              <EvalBar
                score={evalScore}
                orientation={puzzle.playerColor === 'w' ? 'white' : 'black'}
                hidden={!showEvalBar || activeCalcLock}
              />
            </div>
            <div className="flex-1 min-w-0">
              <ChessBoardStage
                fen={displayedFen}
                orientation={puzzle.playerColor === 'w' ? 'white' : 'black'}
                theme={boardTheme}
                interactive={!botThinking && !solved && !failed && !activeCalcLock && viewPly === moves.length}
                allowedColor={puzzle.playerColor}
                lastMove={lastMovePair}
                onMove={handlePlayerMove}
                showPawnGeometry={showGeometry && !activeCalcLock}
                customArrows={boardArrows}
                highlightedSquares={
                  ghostStartSquare ? [{ square: ghostStartSquare, color: '#38bdf8' }] : []
                }
                onSquareClick={handleSquareClick}
                calculationLockMode={activeCalcLock}
              />
            </div>
          </div>

          {!activeCalcLock && (showGeometry || evalScore) && (
            <div className="text-xs text-zinc-400 px-1 flex items-center justify-between gap-2">
              <span>
                {showGeometry &&
                  `Moves to queen: White ${geo.fastestWhiteTempo ?? '–'}, Black ${geo.fastestBlackTempo ?? '–'}, if the kings stay out of it.`}
              </span>
              <span className="font-mono shrink-0">{evalScore ? formatEvalScore(evalScore) : ''}</span>
            </div>
          )}
        </div>
      </div>

      {/* Right Control Panel */}
      <div className="w-full lg:w-[345px] xl:w-[380px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col lg:min-h-0">
        {activeCalcLock ? (
          <div className="p-3.5 border-b border-white/[0.07] bg-[#23221e] space-y-3">
            <div>
              <h2 className="text-base font-extrabold text-white">Predict the result</h2>
              <p className="text-[13px] text-zinc-300 leading-relaxed mt-1">
                Count it out in your head before touching a pawn. To mark a planned move, tap the square it starts on,
                then the square it goes to.
              </p>
            </div>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Your prediction">
              {(
                [
                  { id: 'white-wins', label: 'White wins' },
                  { id: 'draw', label: 'Draw' },
                  { id: 'black-wins', label: 'Black wins' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  aria-pressed={predictedOutcome === opt.id}
                  onClick={() => setPredictedOutcome(opt.id)}
                  className={`py-2.5 rounded-lg text-[13px] font-bold border transition cursor-pointer ${
                    predictedOutcome === opt.id
                      ? 'bg-[#81b64c]/25 border-[#81b64c] text-white'
                      : 'bg-[#181714] border-white/10 text-zinc-300 hover:text-white'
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
                  className="px-3 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-[13px] flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear arrows
                </button>
              )}
              <button
                onClick={handleCommitCalculation}
                disabled={!predictedOutcome}
                className="flex-1 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-40 text-[#161512] font-extrabold text-sm transition cursor-pointer"
              >
                Check my answer
              </button>
            </div>
            <button
              onClick={() => {
                setCalcLockEnabled(false);
                setGhostMoves([]);
              }}
              className="text-xs text-zinc-400 hover:text-white underline underline-offset-2 cursor-pointer"
            >
              Skip predicting and just play
            </button>
          </div>
        ) : (
          (predictions.total > 0 || !calcLockEnabled) && (
            <div className="px-3.5 py-2 border-b border-white/[0.07] flex items-center justify-between text-xs text-zinc-400">
              <span>{predictions.total > 0 ? `Predictions right: ${predictions.right} of ${predictions.total}` : 'Predicting is off'}</span>
              {!calcLockEnabled && (
                <button
                  onClick={() => {
                    setCalcLockEnabled(true);
                    resetPuzzle(puzzle);
                  }}
                  className="text-[#9ad163] font-bold cursor-pointer"
                >
                  Predict first
                </button>
              )}
            </div>
          )
        )}

        {mistake && (
          <div className="p-3.5 border-b border-white/[0.07]">
            <MistakeNote
              played={mistake.played}
              best={mistake.best}
              why={mistake.why}
              nextTime={puzzle.tempoLesson}
              saved
            >
              <button
                onClick={restart}
                className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-sm font-extrabold cursor-pointer"
              >
                Try again
              </button>
            </MistakeNote>
          </div>
        )}

        {/* Feedback Banner */}
        {feedback && !mistake && (
          <div
            role="status"
            className={`px-3.5 py-2.5 text-[13px] border-b border-white/[0.06] flex items-start gap-2 ${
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
        {solved && (
          <div className="p-3.5 border-b border-white/[0.07] bg-[#252420]">
            <div className="text-xs font-bold text-amber-300 mb-1">
              Remember
            </div>
            <p className="text-[13px] text-zinc-200 leading-relaxed">{puzzle.tempoLesson}</p>
          </div>
        )}

        {/* Move History */}
        <MoveListPanel moves={moves} activePly={viewPly} onSelectPly={setViewPly} className="max-h-52 lg:max-h-none" />

        {/* Footer Controls */}
        <div className="p-3 border-t border-white/[0.07] bg-[#22211d] space-y-2">
          {solved && (
            <button
              onClick={handleNextPuzzle}
              className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              Next pawn race <ArrowRight className="w-4 h-4" />
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleHint}
              disabled={activeCalcLock || botThinking || solved || failed}
              className="disabled:opacity-40 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> Hint
            </button>
            <button
              onClick={restart}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Start again
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
