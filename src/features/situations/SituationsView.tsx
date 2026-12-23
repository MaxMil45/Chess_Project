import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { shortcutBlocked } from '../../utils/shortcuts';
import { Chess } from 'chess.js';
import {
  RotateCcw,
  FlipVertical2,
  Eye,
  Compass,
  Lightbulb,
  Plus,
  Trophy,
  Zap,
  Shield,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Undo2,
  X,
} from 'lucide-react';
import { SITUATION_DRILLS } from '../../data/situations';
import {
  MASTERY_TIERS,
  type AnalyzedMove,
  type EvalScore,
  type MasteryTier,
  type SituationDrill,
} from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import {
  classifyMove,
  computeAverageAccuracy,
  computeSharpness,
  evalToPlayerWinPercent,
  formatEvalScore,
} from '../../engine/moveClassifier';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { computeMaterialDiff, formatClock, playMoveSound, uciToSan, tryMove } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { coachMistake, type MistakeCoaching } from '../../analysis/mistakeCoach';
import type { MoveToExplain } from '../../analysis/consequences';
import { MistakeNote } from '../../components/training/MistakeNote';
import { addNemesisMistake, db, recordDrillAttempt } from '../../db/database';
import { analyzeBoardVision } from '../../analysis/boardVision';
import { detectImmediateThreats } from '../../analysis/tacticalMotifs';

interface SituationsViewProps {
  initialDrillId?: string | null;
  onNemesisUpdated: () => void;
}

export const SituationsView: React.FC<SituationsViewProps> = ({
  initialDrillId,
  onNemesisUpdated,
}) => {
  const {
    boardTheme,
    showEvalBar,
    setShowEvalBar,
    showPawnGeometry,
    setShowPawnGeometry,
    showBoardVision,
    setShowBoardVision,
  } = useAppStore();

  const [customDrills, setCustomDrills] = useState<SituationDrill[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, MasteryTier[]>>({});
  const allDrills = useMemo(() => [...SITUATION_DRILLS, ...customDrills], [customDrills]);

  const [selectedId, setSelectedId] = useState<string>(initialDrillId || SITUATION_DRILLS[0].id);
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [tier, setTier] = useState<MasteryTier>(1);

  const drill = useMemo(
    () => allDrills.find((d) => d.id === selectedId) || SITUATION_DRILLS[0],
    [allDrills, selectedId]
  );
  const tierConfig = MASTERY_TIERS[tier - 1];

  const [orientation, setOrientation] = useState<'white' | 'black'>(
    drill.playerColor === 'w' ? 'white' : 'black'
  );
  const [fen, setFen] = useState<string>(drill.fen);
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState<number>(0);
  const [evalScore, setEvalScore] = useState<EvalScore | null>(null);
  const [sharpness, setSharpness] = useState<number>(0);
  const [botThinking, setBotThinking] = useState(false);
  const [statusBanner, setStatusBanner] = useState<{
    type: 'info' | 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [gameOver, setGameOver] = useState(false);
  const [mistake, setMistake] = useState<{ played: string; best: string; coaching: MistakeCoaching | null; move: MoveToExplain } | null>(null);

  // Live Anti-Blunder Coach Mode (threat arrows + second-chance blunder pause)
  const [coachMode, setCoachMode] = useState(false);
  const [pendingBlunder, setPendingBlunder] = useState<{
    fenBefore: string;
    san: string;
    drop: number;
    threatHint: string;
    proceed: () => void;
  } | null>(null);

  // Clock for Tier 4 Clutch
  const [playerClock, setPlayerClock] = useState<number>(30);
  const [clockRunning, setClockRunning] = useState<boolean>(false);

  // Custom FEN creator modal
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [customTitle, setCustomTitle] = useState('');
  const [customFen, setCustomFen] = useState('');
  const [customGoal, setCustomGoal] = useState<'win' | 'draw' | 'survive'>('win');
  const [customError, setCustomError] = useState('');

  const sessionTokenRef = useRef(0);

  useEffect(
    () => () => {
      sessionTokenRef.current += 1;
      stockfishEngine.stop();
    },
    []
  );

  // Load custom drills & tier progress from IndexedDB
  const refreshDb = useCallback(async () => {
    const [customs, prog] = await Promise.all([
      db.customSituations.toArray(),
      db.drillProgress.where('module').equals('situations').toArray(),
    ]);
    setCustomDrills(customs);
    const map: Record<string, MasteryTier[]> = {};
    for (const p of prog) map[p.drillId] = p.completedTiers;
    setProgressMap(map);
  }, []);

  useEffect(() => {
    refreshDb();
  }, [refreshDb]);

  // Start / reset drill whenever drill or tier changes
  const startDrill = useCallback(
    async (targetDrill: SituationDrill, targetTier: MasteryTier) => {
      sessionTokenRef.current += 1;
      const token = sessionTokenRef.current;
      stockfishEngine.stop();

      setFen(targetDrill.fen);
      setOrientation(targetDrill.playerColor === 'w' ? 'white' : 'black');
      setMoves([]);
      setViewPly(0);
      setHintArrow(null);
      setPendingBlunder(null);
      setMistake(null);
      setGameOver(false);
      setBotThinking(false);
      setStatusBanner({
        type: 'info',
        text: `Goal: ${
          targetDrill.goal === 'win'
            ? 'Convert and win the position'
            : targetDrill.goal === 'draw'
            ? 'Hold the draw cleanly'
            : `Survive ${targetDrill.surviveMoves ?? 15} moves without collapsing`
        }`,
      });

      const cfg = MASTERY_TIERS[targetTier - 1];
      setPlayerClock(cfg.timeSeconds ?? 0);
      setClockRunning(Boolean(cfg.timeSeconds));

      // Initial background eval
      const initialEval = await stockfishEngine
        .analyze({ fen: targetDrill.fen, depth: 12, multipv: 2 })
        .catch(() => null);
      if (token !== sessionTokenRef.current) return;
      if (!initialEval) {
        setStatusBanner({ type: 'error', text: 'Stockfish did not start. Choose Start again to try once more.' });
        return;
      }
      if (initialEval.lines[0]) {
        setEvalScore(initialEval.lines[0].score);
        setSharpness(computeSharpness(initialEval.lines, targetDrill.playerColor));
      }
    },
    []
  );

  useEffect(() => {
    startDrill(drill, tier);
  }, [drill, tier, startDrill]);

  // Disable training aids automatically in Clutch Tier 4 where toggles are replaced by the clock
  useEffect(() => {
    if (tierConfig.timeSeconds) {
      setCoachMode(false);
      setShowBoardVision(false);
      setShowPawnGeometry(false);
    }
  }, [tierConfig.timeSeconds, setShowBoardVision, setShowPawnGeometry]);

  // Clock ticker for Clutch Tier 4 (no side effects inside state updater)
  useEffect(() => {
    if (!clockRunning || gameOver || !tierConfig.timeSeconds) return;
    const turn = fen.split(' ')[1];
    if (turn !== drill.playerColor) return;

    const timer = window.setInterval(() => {
      setPlayerClock((prev) => Math.max(0, +(prev - 0.1).toFixed(1)));
    }, 100);
    return () => window.clearInterval(timer);
  }, [clockRunning, gameOver, tierConfig.timeSeconds, fen, drill.playerColor]);

  useEffect(() => {
    if (clockRunning && !gameOver && tierConfig.timeSeconds && playerClock <= 0) {
      setClockRunning(false);
      setGameOver(true);
      soundFX.playError();
      setStatusBanner({
        type: 'error',
        text: 'Out of time. Start again and try to move faster on the easy moves.',
      });
    }
  }, [clockRunning, gameOver, tierConfig.timeSeconds, playerClock]);

  // Keyboard navigation for move list
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      if (e.key === 'ArrowLeft') setViewPly((p) => Math.max(0, p - 1));
      if (e.key === 'ArrowRight') setViewPly((p) => Math.min(moves.length, p + 1));
      if (e.key.toLowerCase() === 'f') setOrientation((o) => (o === 'white' ? 'black' : 'white'));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [moves.length]);

  const checkGoalResolution = useCallback(
    async (
      chessAfter: Chess,
      score: EvalScore | null,
      totalPlayerMoves: number,
      currentDrill: SituationDrill,
      currentTier: MasteryTier
    ): Promise<boolean> => {
      const playerCol = currentDrill.playerColor;

      if (chessAfter.isCheckmate()) {
        const winner = chessAfter.turn() === 'w' ? 'b' : 'w';
        const won = winner === playerCol;
        setGameOver(true);
        setClockRunning(false);
        if (won) {
          soundFX.playSuccess();
          setStatusBanner({
            type: 'success',
            text: `Checkmate! Level ${currentTier} (${MASTERY_TIERS[currentTier - 1].name}) done.`,
          });
          await recordDrillAttempt({
            drillId: currentDrill.id,
            module: 'situations',
            solved: true,
            tier: currentTier,
          });
          refreshDb();
        } else {
          soundFX.playError();
          setStatusBanner({
            type: 'error',
            text: 'Checkmated. Go back to a move in the list and play on from there, or start again.',
          });
          await recordDrillAttempt({
            drillId: currentDrill.id,
            module: 'situations',
            solved: false,
          });
        }
        return true;
      }

      if (chessAfter.isDraw()) {
        setGameOver(true);
        setClockRunning(false);
        if (currentDrill.goal === 'draw' || currentDrill.goal === 'survive') {
          soundFX.playSuccess();
          setStatusBanner({
            type: 'success',
            text: `Fortress held! Draw achieved. Level ${currentTier} done.`,
          });
          await recordDrillAttempt({
            drillId: currentDrill.id,
            module: 'situations',
            solved: true,
            tier: currentTier,
          });
          refreshDb();
        } else {
          soundFX.playError();
          setStatusBanner({
            type: 'warning',
            text: 'A draw, but this position was winning. Go back through the moves to see where it slipped.',
          });
        }
        return true;
      }

      // Survive N moves goal
      if (
        currentDrill.goal === 'survive' &&
        totalPlayerMoves >= (currentDrill.surviveMoves ?? 15) &&
        score
      ) {
        const winPct = evalToPlayerWinPercent(score, playerCol);
        if (winPct >= (currentDrill.surviveWinPct ?? 25)) {
          setGameOver(true);
          setClockRunning(false);
          soundFX.playSuccess();
          setStatusBanner({
            type: 'success',
            text: `Survived ${totalPlayerMoves} moves and still in the game. Level ${currentTier} done.`,
          });
          await recordDrillAttempt({
            drillId: currentDrill.id,
            module: 'situations',
            solved: true,
            tier: currentTier,
          });
          refreshDb();
          return true;
        }
      }

      // Draw-hold milestone after 12 solid moves at roughly equal eval
      if (currentDrill.goal === 'draw' && totalPlayerMoves >= 12 && score) {
        const winPct = evalToPlayerWinPercent(score, playerCol);
        if (winPct >= 42) {
          setGameOver(true);
          setClockRunning(false);
          soundFX.playSuccess();
          setStatusBanner({
            type: 'success',
            text: `Draw fortress proven over 12 moves (${formatEvalScore(score)}). Level ${currentTier} done.`,
          });
          await recordDrillAttempt({
            drillId: currentDrill.id,
            module: 'situations',
            solved: true,
            tier: currentTier,
          });
          refreshDb();
          return true;
        }
      }

      return false;
    },
    [refreshDb]
  );

  const handlePlayerMove = async (from: string, to: string, promotion?: string) => {
    if (botThinking || gameOver) return;
    // Only allow playing from the latest move
    if (viewPly !== moves.length) {
      setViewPly(moves.length);
      return;
    }

    const fenBefore = fen;
    const chess = new Chess(fenBefore);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;

    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const fenAfter = chess.fen();
    playMoveSound(mv, chess.inCheck());
    setHintArrow(null);
    setMistake(null);
    setStatusBanner(null);

    if (tierConfig.timeSeconds && tierConfig.incrementSeconds) {
      setPlayerClock((c) => c + tierConfig.incrementSeconds);
    }

    const newPly = moves.length + 1;
    const baseEntry: AnalyzedMove = {
      ply: newPly,
      san: mv.san,
      uci,
      fenBefore,
      fenAfter,
      color: drill.playerColor,
    };

    const nextMoves = [...moves, baseEntry];
    setFen(fenAfter);
    setMoves(nextMoves);
    setViewPly(newPly);

    const token = sessionTokenRef.current;
    setBotThinking(true);

    try {
      await judgeAndReply(chess, nextMoves, uci, mv.san, token);
    } catch {
      if (token !== sessionTokenRef.current) return;
      // Put the move back so the player can simply play it again.
      setFen(fenBefore);
      setMoves(moves);
      setViewPly(moves.length);
      setBotThinking(false);
      setStatusBanner({ type: 'error', text: 'Stockfish stopped answering, so your move was taken back. Play it again.' });
    }
  };

  const judgeAndReply = async (chess: Chess, nextMoves: AnalyzedMove[], uci: string, san: string, token: number) => {
    const newPly = nextMoves.length;
    const { fenBefore, fenAfter } = nextMoves[newPly - 1];
    // 1. Evaluate position BEFORE player's move (MultiPV=2) and AFTER to classify accurately
    const preAnalysis = await stockfishEngine.analyze({
      fen: fenBefore,
      depth: 11,
      multipv: 2,
    });
    if (token !== sessionTokenRef.current) return;

    const postAnalysis = await stockfishEngine.analyze({
      fen: fenAfter,
      depth: 11,
      multipv: 1,
    });
    if (token !== sessionTokenRef.current) return;

    let latestScore: EvalScore | null = postAnalysis.lines[0]?.score ?? null;
    if (latestScore) setEvalScore(latestScore);

    if (preAnalysis.lines[0] && postAnalysis.lines[0]) {
      const winBefore = evalToPlayerWinPercent(preAnalysis.lines[0].score, drill.playerColor);
      const winAfter = evalToPlayerWinPercent(postAnalysis.lines[0].score, drill.playerColor);
      const sharp = computeSharpness(preAnalysis.lines, drill.playerColor);
      const bestUci = preAnalysis.lines[0].uciMove;
      const bestSan = uciToSan(fenBefore, bestUci);
      const { classification, drop } = classifyMove({
        winProbBefore: winBefore,
        winProbAfter: winAfter,
        playedUci: uci,
        bestUci,
        sharpness: sharp,
      });

      setSharpness(sharp);

      // Update move badge
      setMoves((prev) =>
        prev.map((m) =>
          m.ply === newPly
            ? {
                ...m,
                classification,
                winProbBefore: winBefore,
                winProbAfter: winAfter,
                winProbDrop: drop,
                bestMoveUci: bestUci,
                bestMoveSan: bestSan,
                sharpness: sharp,
                evalAfter: latestScore ?? undefined,
              }
            : m
        )
      );

      // Auto-capture into My Mistakes if win% dropped >= 12%!
      if (drop >= 12 && bestUci !== uci) {
        const bestPv = preAnalysis.lines[0].pv.slice(0, 6);
        const replyPv = postAnalysis.lines[0].pv.slice(0, 6);
        const coaching = coachMistake({
          fen: fenBefore,
          playedUci: uci,
          bestUci,
          bestPv,
          replyPv,
          evalBefore: preAnalysis.lines[0].score,
          evalAfter: postAnalysis.lines[0].score,
        });
        const move: MoveToExplain = { fen: fenBefore, playedUci: uci, replyPv, bestUci };
        await addNemesisMistake({
          fen: fenBefore,
          playerColor: drill.playerColor,
          bestMoveUci: bestUci,
          bestMoveSan: bestSan,
          yourBadMoveSan: san,
          yourBadMoveUci: uci,
          bestPv,
          replyPv,
          why: coaching?.why,
          tags: coaching?.tags,
          winProbDrop: drop,
          sourceModule: 'situations',
          sourceTitle: drill.title,
        });
        onNemesisUpdated();

        // Coach Mode Second-Chance Blunder Shield!
        if (coachMode && drop >= 15) {
          soundFX.playError();
          const oppCol = drill.playerColor === 'w' ? 'b' : 'w';
          const threats = detectImmediateThreats(fenAfter, oppCol);
          const threatHint =
            threats[0]?.text ??
            `opponent can punish with ${uciToSan(fenAfter, postAnalysis.lines[0].uciMove)}`;
          setBotThinking(false);
          setPendingBlunder({
            fenBefore,
            san,
            drop: Math.round(drop),
            threatHint,
            proceed: () => {
              setPendingBlunder(null);
              setMistake({ played: san, best: bestSan, coaching, move });
              continueAfterPlayerMove(chess, latestScore, nextMoves, fenAfter, newPly, token).catch(() => {
                if (token !== sessionTokenRef.current) return;
                setBotThinking(false);
                setStatusBanner({ type: 'error', text: 'Stockfish stopped answering. Choose Start again.' });
              });
            },
          });
          return;
        }

        setMistake({ played: san, best: bestSan, coaching, move });
      } else if (classification === 'great') {
        setStatusBanner({
          type: 'success',
          text: `${san} was the only good move. Well found.`,
        });
      }
    }

    await continueAfterPlayerMove(chess, latestScore, nextMoves, fenAfter, newPly, token);
  };

  const continueAfterPlayerMove = async (
    chess: Chess,
    latestScore: EvalScore | null,
    nextMoves: AnalyzedMove[],
    fenAfter: string,
    newPly: number,
    token: number
  ) => {
    setBotThinking(true);
    const playerMoveCount = nextMoves.filter((m) => m.color === drill.playerColor).length;
    const ended = await checkGoalResolution(chess, latestScore, playerMoveCount, drill, tier);
    if (ended) {
      setBotThinking(false);
      return;
    }

    // 2. Engine responds using Tier bot persona (Standard Elo or Practical Swindler!)
    const botRes = await stockfishEngine.getBotMove({
      fen: fenAfter,
      elo: tierConfig.elo,
      style: tierConfig.botStyle,
      movetimeMs: 420,
    });
    if (token !== sessionTokenRef.current) return;

    if (botRes.move) {
      const botChess = new Chess(fenAfter);
      const bFrom = botRes.move.slice(0, 2);
      const bTo = botRes.move.slice(2, 4);
      const bPromo = botRes.move.length === 5 ? (botRes.move[4] as any) : undefined;
      const bMove = tryMove(botChess, bFrom, bTo, bPromo);
      if (bMove) {
        playMoveSound(bMove, botChess.inCheck());
        const bFenAfter = botChess.fen();
        const bPly = newPly + 1;
        const botEntry: AnalyzedMove = {
          ply: bPly,
          san: bMove.san,
          uci: botRes.move,
          fenBefore: fenAfter,
          fenAfter: bFenAfter,
          color: bMove.color,
        };
        setFen(bFenAfter);
        setMoves((prev) => [...prev, botEntry]);
        setViewPly(bPly);

        if (botRes.swindleReason && tierConfig.botStyle === 'swindler') {
          setStatusBanner({
            type: 'info',
            text: `Swindler played ${bMove.san}. ${botRes.swindleReason}`,
          });
        }

        // Quick eval after bot move
        const afterBotEval = await stockfishEngine.analyze({
          fen: bFenAfter,
          depth: 10,
          multipv: 2,
        });
        if (token === sessionTokenRef.current && afterBotEval.lines[0]) {
          setEvalScore(afterBotEval.lines[0].score);
          setSharpness(computeSharpness(afterBotEval.lines, drill.playerColor));
          await checkGoalResolution(
            botChess,
            afterBotEval.lines[0].score,
            playerMoveCount,
            drill,
            tier
          );
        }
      }
    }

    if (token === sessionTokenRef.current) setBotThinking(false);
  };

  const handleRequestHint = async () => {
    if (botThinking) return;
    if (!tierConfig.allowHints && !gameOver) {
      setStatusBanner({
        type: 'warning',
        text: 'Hints are only available on the Learn level, or after the game.',
      });
      return;
    }
    const token = sessionTokenRef.current;
    try {
      const res = await stockfishEngine.analyze({ fen: displayedFen, depth: 14, multipv: 1 });
      if (token !== sessionTokenRef.current) return;
      if (res.bestMove) {
        const san = uciToSan(displayedFen, res.bestMove);
        setHintArrow({
          from: res.bestMove.slice(0, 2),
          to: res.bestMove.slice(2, 4),
          color: '#81b64c',
          label: '★',
        });
        setStatusBanner({
          type: 'info',
          text: `Stockfish plays ${san} (${formatEvalScore(res.lines[0]?.score ?? null)})`,
        });
      }
    } catch {
      if (token === sessionTokenRef.current) {
        setStatusBanner({ type: 'error', text: 'Could not compute a hint right now.' });
      }
    }
  };

  const handleRewindToHere = () => {
    if (viewPly >= moves.length) return;
    sessionTokenRef.current += 1;
    stockfishEngine.stop();
    const targetFen = viewPly === 0 ? drill.fen : moves[viewPly - 1].fenAfter;
    setFen(targetFen);
    setMoves((prev) => prev.slice(0, viewPly));
    setGameOver(false);
    setBotThinking(false);
    setHintArrow(null);
    setStatusBanner({
      type: 'info',
      text: `Rewound to move ${Math.ceil(viewPly / 2) || 1}. Try something else here.`,
    });
  };

  const handleSaveCustomDrill = async () => {
    setCustomError('');
    try {
      const test = new Chess(customFen.trim());
      const newDrill: SituationDrill = {
        id: `custom-${Date.now()}`,
        title: customTitle.trim() || 'Custom Position Drill',
        category: 'Custom',
        difficulty: 2,
        fen: test.fen(),
        playerColor: test.turn(),
        goal: customGoal,
        surviveMoves: customGoal === 'survive' ? 15 : undefined,
        structureTag: 'Custom FEN Position',
        description: 'Your personal saved position for repeated situational sparring.',
        planPoints: ['Analyze weaknesses with X-Ray mode', 'Beat Stockfish across all 4 Mastery Tiers'],
      };
      await db.customSituations.put(newDrill);
      await refreshDb();
      setSelectedId(newDrill.id);
      setShowCustomModal(false);
      setCustomTitle('');
      setCustomFen('');
    } catch {
      setCustomError('Invalid FEN string. Paste a full FEN from Chess.com or Lichess.');
    }
  };

  const displayedFen = viewPly === 0 ? drill.fen : moves[viewPly - 1]?.fenAfter ?? fen;
  const lastMovePair: [string, string] | null =
    viewPly > 0 && moves[viewPly - 1]
      ? [moves[viewPly - 1].uci.slice(0, 2), moves[viewPly - 1].uci.slice(2, 4)]
      : null;

  const inspectedMove = viewPly > 0 ? moves[viewPly - 1] : null;
  const liveThreats = useMemo(() => {
    if (!coachMode || gameOver || viewPly !== moves.length) return [];
    const oppCol = drill.playerColor === 'w' ? 'b' : 'w';
    if (displayedFen.split(' ')[1] !== drill.playerColor) return [];
    return detectImmediateThreats(displayedFen, oppCol).filter((t) => t.severity !== 'pawn').slice(0, 2);
  }, [coachMode, gameOver, viewPly, moves.length, displayedFen, drill.playerColor]);

  const activeArrows: BoardArrow[] = useMemo(() => {
    const out: BoardArrow[] = [];
    if (hintArrow) out.push(hintArrow);
    for (const t of liveThreats) {
      out.push({ from: t.attackerSq, to: t.targetSq, color: '#ef4444', label: '!' });
    }
    if (
      inspectedMove &&
      inspectedMove.color === drill.playerColor &&
      inspectedMove.bestMoveUci &&
      inspectedMove.bestMoveUci !== inspectedMove.uci &&
      (inspectedMove.winProbDrop ?? 0) >= 8
    ) {
      out.push(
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
        }
      );
    }
    return out;
  }, [hintArrow, liveThreats, inspectedMove, drill.playerColor]);

  const sessionAccuracy = useMemo(() => {
    const drops = moves
      .filter((m) => m.color === drill.playerColor && m.winProbDrop !== undefined)
      .map((m) => m.winProbDrop!);
    return drops.length > 0 ? computeAverageAccuracy(drops) : null;
  }, [moves, drill.playerColor]);

  const material = useMemo(() => computeMaterialDiff(displayedFen), [displayedFen]);
  const visionSummary = useMemo(
    () => (showBoardVision ? analyzeBoardVision(displayedFen) : null),
    [displayedFen, showBoardVision]
  );

  const categories = ['All', 'Endgame Conversion', 'Defensive Resilience', 'Pawn Structure Plans', 'King Attack & Tactics', 'Custom'];
  const filteredDrills = allDrills.filter(
    (d) => categoryFilter === 'All' || d.category === categoryFilter
  );

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative">
      <MobileTopBar
        buttonLabel="Drills"
        title={drill.title}
        subtitle={`Level ${tier} · ${tierConfig.name} (${tierConfig.elo})`}
        onOpen={() => setDrawerOpen(true)}
        rightSlot={
          <button
            onClick={() => setShowCustomModal(true)}
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#81b64c] text-[#161512] font-bold text-xs cursor-pointer"
          >
            <Plus className="w-3 h-3" /> FEN
          </button>
        }
      />

      {/* Left Scenario Selector Drawer */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Situations"
        desktopWidthClass="lg:w-[270px] xl:w-[295px]"
      >
        <div className="p-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div>
            <h2 className="hidden lg:block text-sm font-bold text-white tracking-tight">Situations</h2>
            <p className="text-xs text-zinc-400">Play out typical positions</p>
          </div>
          <button
            onClick={() => {
              setDrawerOpen(false);
              setShowCustomModal(true);
            }}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-xs transition cursor-pointer"
            title="Create custom FEN sparring drill"
          >
            <Plus className="w-3.5 h-3.5" /> FEN
          </button>
        </div>

        {/* Category Pills */}
        <div className="px-3 py-2 flex flex-wrap gap-1 border-b border-white/[0.05]">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setCategoryFilter(cat)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                categoryFilter === cat
                  ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/40'
                  : 'bg-[#262522] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {cat === 'All' ? 'All' : cat.split(' ')[0]}
            </button>
          ))}
        </div>

        {/* Drill List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {filteredDrills.map((d) => {
            const active = d.id === drill.id;
            const tiersDone = progressMap[d.id] ?? [];
            return (
              <button
                key={d.id}
                onClick={() => {
                  setSelectedId(d.id);
                  setDrawerOpen(false);
                }}
                className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#2a2925] border-[#81b64c]/60 shadow-sm'
                    : 'bg-[#21201d] border-white/[0.04] hover:border-white/10 hover:bg-[#262522]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100 leading-snug">
                    {d.title}
                  </span>
                  <span
                    className={`shrink-0 text-[11px] font-bold uppercase px-1.5 py-0.5 rounded ${
                      d.goal === 'win'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : d.goal === 'draw'
                        ? 'bg-sky-500/15 text-sky-400'
                        : 'bg-amber-500/15 text-amber-400'
                    }`}
                  >
                    {d.goal}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-zinc-400">
                  <span>{d.structureTag}</span>
                  <div className="flex items-center gap-0.5" title="Mastery Tiers completed">
                    {([1, 2, 3, 4] as MasteryTier[]).map((t) => (
                      <span
                        key={t}
                        className={`w-2 h-2 rounded-full ${
                          tiersDone.includes(t) ? 'bg-[#81b64c]' : 'bg-zinc-700'
                        }`}
                      />
                    ))}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </ResponsiveSidebar>

      {/* Center Board Stage */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,640px)] flex flex-col gap-2">
          {/* Opponent Bar */}
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#2a2925] border border-white/10 flex items-center justify-center text-sm font-bold text-amber-400">
                {tierConfig.botStyle === 'swindler' ? <Zap className="w-4 h-4" /> : 'SF'}
              </div>
              <div>
                <div className="text-xs font-bold text-zinc-100 flex items-center gap-2">
                  <span>
                    Stockfish 19 • {tierConfig.name} ({tierConfig.elo})
                  </span>
                  {botThinking && (
                    <span className="text-[11px] font-mono text-[#81b64c] animate-pulse">
                      thinking…
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-zinc-400">
                  {tierConfig.botStyle === 'swindler'
                    ? 'Looks for tricks'
                    : 'Plays at a set strength'}
                </div>
              </div>
            </div>
            <div className="text-xs font-mono text-zinc-400">
              {orientation === 'white'
                ? material.diff < 0
                  ? `+${Math.abs(material.diff)}`
                  : ''
                : material.diff > 0
                ? `+${material.diff}`
                : ''}
            </div>
          </div>

          {/* Eval Bar + Board */}
          <div className="flex gap-1.5 sm:gap-2.5 items-stretch">
            <div className="self-stretch flex">
              <EvalBar
                score={evalScore}
                orientation={orientation}
                hidden={!showEvalBar && !gameOver}
              />
            </div>
            <div className="flex-1 min-w-0">
              <ChessBoardStage
                fen={displayedFen}
                orientation={orientation}
                theme={boardTheme}
                interactive={!botThinking && !gameOver && !pendingBlunder && viewPly === moves.length}
                allowedColor={drill.playerColor}
                lastMove={lastMovePair}
                onMove={handlePlayerMove}
                showPawnGeometry={showPawnGeometry}
                showBoardVision={showBoardVision}
                customArrows={activeArrows}
              />
            </div>
          </div>

          {/* Player Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#81b64c]/20 border border-[#81b64c]/40 flex items-center justify-center text-xs font-extrabold text-[#9ad163]">
                YOU
              </div>
              <div>
                <div className="text-xs font-bold text-white flex items-center gap-2">
                  <span>Playing {drill.playerColor === 'w' ? 'White' : 'Black'}</span>
                  {sessionAccuracy !== null && (
                    <span className="px-1.5 py-0.5 rounded bg-[#81b64c]/20 text-[#9ad163] text-[11px] font-mono font-bold">
                      {sessionAccuracy}% Acc
                    </span>
                  )}
                  {sharpness >= 12 && (
                    <span
                      className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[11px] font-semibold"
                      title="Knife-Edge Index: large win% gap between best move and 2nd-best move"
                    >
                      Knife-Edge ({sharpness}%)
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-zinc-400">
                  {orientation === 'white'
                    ? material.diff > 0
                      ? `Material +${material.diff}`
                      : 'Equal / Imbalanced'
                    : material.diff < 0
                    ? `Material +${Math.abs(material.diff)}`
                    : 'Equal / Imbalanced'}
                </div>
              </div>
            </div>

            {/* Clock badge in Clutch Tier 4 */}
            {tierConfig.timeSeconds ? (
              <div
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-mono text-sm font-bold border ${
                  playerClock <= 10
                    ? 'bg-rose-500/20 border-rose-500/50 text-rose-300 animate-pulse'
                    : 'bg-[#262522] border-white/10 text-white'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                {formatClock(playerClock)}
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  aria-pressed={showEvalBar}
                  onClick={() => setShowEvalBar(!showEvalBar)}
                  className={`px-2 py-1 rounded-md text-xs font-semibold border transition cursor-pointer ${
                    showEvalBar
                      ? 'bg-[#2b2926] border-white/15 text-zinc-200'
                      : 'bg-transparent border-white/5 text-zinc-500'
                  }`}
                >
                  Eval Bar
                </button>
                <button
                  aria-pressed={coachMode}
                  onClick={() => setCoachMode((v) => !v)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border transition cursor-pointer ${
                    coachMode
                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-200'
                      : 'bg-[#262522] border-white/10 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title="Anti-Blunder Coach Shield: highlights opponent threats and warns before you drop a piece"
                >
                  <Shield className="w-3.5 h-3.5" /> Coach
                </button>
                <button
                  aria-pressed={showBoardVision}
                  onClick={() => setShowBoardVision(!showBoardVision)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border transition cursor-pointer ${
                    showBoardVision
                      ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                      : 'bg-[#262522] border-white/10 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title="Toggle deterministic Board Vision X-Ray (loose pieces & isolated pawns)"
                >
                  <Eye className="w-3.5 h-3.5" /> X-Ray
                </button>
                <button
                  aria-pressed={showPawnGeometry}
                  onClick={() => setShowPawnGeometry(!showPawnGeometry)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-md text-xs font-semibold border transition cursor-pointer ${
                    showPawnGeometry
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : 'bg-[#262522] border-white/10 text-zinc-400 hover:text-zinc-200'
                  }`}
                  title="Toggle Rule of the Square & Opposition geometry"
                >
                  <Compass className="w-3.5 h-3.5" /> Geometry
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right Control & Move Panel */}
      <div className="w-full lg:w-[340px] xl:w-[375px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col lg:min-h-0">
        {/* Status Feedback Banner */}
        {pendingBlunder && (
          <div className="px-3.5 py-2.5 bg-amber-500/15 border-b border-amber-500/35 space-y-2">
            <div className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
              <Shield className="w-4 h-4 shrink-0" />
              {pendingBlunder.san} loses {pendingBlunder.drop}% of your winning chances
            </div>
            <p className="text-xs text-amber-100/90">{pendingBlunder.threatHint}.</p>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={() => {
                  const prevFen = pendingBlunder.fenBefore;
                  setPendingBlunder(null);
                  setFen(prevFen);
                  setMoves((prev) => prev.slice(0, -1));
                  setViewPly((p) => Math.max(0, p - 1));
                  setStatusBanner({ type: 'info', text: 'Move taken back. Look for a safer one.' });
                }}
                className="py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
              >
                Take it back
              </button>
              <button
                onClick={pendingBlunder.proceed}
                className="py-1.5 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-bold cursor-pointer"
              >
                Play it anyway
              </button>
            </div>
          </div>
        )}
        {liveThreats.length > 0 && !pendingBlunder && (
          <div className="px-3.5 py-2 bg-rose-500/10 border-b border-rose-500/25 text-xs text-rose-200 flex items-center gap-2">
            <Shield className="w-3.5 h-3.5 shrink-0 text-rose-400" />
            <span>Coach: {liveThreats[0].text}!</span>
          </div>
        )}
        {mistake && !pendingBlunder && (
          <div className="p-3.5 border-b border-white/[0.07]">
            <MistakeNote
              played={mistake.played}
              best={mistake.best}
              why={mistake.coaching?.why}
              nextTime={mistake.coaching?.nextTime}
              move={mistake.move}
              saved
            />
          </div>
        )}
        {statusBanner && (
          <div
            role="status"
            className={`px-3.5 py-2.5 text-[13px] font-medium border-b border-white/[0.06] flex items-start gap-2 ${
              statusBanner.type === 'success'
                ? 'bg-emerald-500/15 text-emerald-300'
                : statusBanner.type === 'error'
                ? 'bg-rose-500/15 text-rose-300'
                : statusBanner.type === 'warning'
                ? 'bg-amber-500/15 text-amber-200'
                : 'bg-sky-500/10 text-sky-200'
            }`}
          >
            {statusBanner.type === 'warning' || statusBanner.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>{statusBanner.text}</span>
          </div>
        )}

        {/* Escalating Pressure Ladder Selector */}
        <div className="p-3.5 border-b border-white/[0.07]">
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <Trophy className="w-3.5 h-3.5 text-[#81b64c]" /> Level
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {MASTERY_TIERS.map((t) => {
              const done = (progressMap[drill.id] ?? []).includes(t.tier);
              const active = tier === t.tier;
              return (
                <button
                  key={t.tier}
                  onClick={() => setTier(t.tier)}
                  className={`py-1.5 px-1 rounded-lg border text-center transition cursor-pointer ${
                    active
                      ? 'bg-[#81b64c]/20 border-[#81b64c] text-white'
                      : 'bg-[#252420] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <div className="text-[11px] font-bold flex items-center justify-center gap-1">
                    <span>{t.tier}</span>
                    {done && <CheckCircle2 className="w-3 h-3 text-[#81b64c]" />}
                  </div>
                  <div className="text-[11px] opacity-80 truncate">{t.name}</div>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-xs text-zinc-400">{tierConfig.description}</p>
        </div>

        {/* Drill Briefing & Strategic Plan */}
        <div className="p-3.5 border-b border-white/[0.07] bg-[#22211d]">
          <div className="text-xs font-bold text-white mb-1">{drill.title}</div>
          <p className="text-xs text-zinc-300 leading-relaxed">{drill.description}</p>
          <ul className="mt-2 space-y-1">
            {drill.planPoints.map((pt, i) => (
              <li key={i} className="text-xs text-zinc-400 flex gap-1.5">
                <span className="text-[#81b64c] font-bold">•</span>
                <span>{pt}</span>
              </li>
            ))}
          </ul>
          {visionSummary && (
            <div className="mt-2.5 p-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
              <div className="font-bold flex items-center gap-1 mb-0.5">
                <Shield className="w-3 h-3" /> X-Ray
              </div>
              <div>
                Loose pieces:{' '}
                {visionSummary.loosePieces.length > 0
                  ? visionSummary.loosePieces.map((l) => l.square).join(', ')
                  : 'None'}
                {' • '}Pawn Islands: W {visionSummary.whitePawnIslands} / B{' '}
                {visionSummary.blackPawnIslands}
              </div>
            </div>
          )}
        </div>

        {/* Interactive Move List */}
        <MoveListPanel moves={moves} activePly={viewPly} onSelectPly={setViewPly} className="max-h-52 lg:max-h-none" />

        {/* Action Controls Footer */}
        <div className="p-3 border-t border-white/[0.07] bg-[#22211d] space-y-2">
          {gameOver && (
            <div className="grid grid-cols-2 gap-2">
              {tier < 4 && (
                <button
                  onClick={() => setTier((t) => Math.min(4, t + 1) as MasteryTier)}
                  className="py-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
                >
                  Try level {tier + 1}
                </button>
              )}
              <button
                onClick={() => {
                  const idx = filteredDrills.findIndex((d) => d.id === drill.id);
                  const next = filteredDrills[(idx + 1) % Math.max(1, filteredDrills.length)];
                  if (next) setSelectedId(next.id);
                }}
                className={`${tier < 4 ? '' : 'col-span-2 '}py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold cursor-pointer`}
              >
                Next situation
              </button>
            </div>
          )}
          {viewPly < moves.length && (
            <button
              onClick={handleRewindToHere}
              className="w-full py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" /> Play on from move {Math.ceil(viewPly / 2) || 1}
            </button>
          )}
          <div className="grid grid-cols-3 gap-2">
            <button
              onClick={handleRequestHint}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> Hint
            </button>
            <button
              onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <FlipVertical2 className="w-3.5 h-3.5" /> Flip
            </button>
            <button
              onClick={() => startDrill(drill, tier)}
              className="py-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Start again
            </button>
          </div>
        </div>
      </div>

      {/* Custom FEN Modal */}
      {showCustomModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="custom-situation-title"
          onClick={() => setShowCustomModal(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setShowCustomModal(false);
          }}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#22211d] border border-white/15 p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-4">
              <h3 id="custom-situation-title" className="text-base font-bold text-white">Create Custom Situation</h3>
              <button
                onClick={() => setShowCustomModal(false)}
                aria-label="Close modal"
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label htmlFor="custom-sit-title" className="block text-xs font-semibold text-zinc-300 mb-1">
                  Scenario Title
                </label>
                <input
                  id="custom-sit-title"
                  autoFocus
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="e.g. Convert my Queen Endgame from today"
                  className="w-full rounded-lg bg-[#161512] border border-white/10 px-3 py-2 text-sm text-white focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              <div>
                <label htmlFor="custom-sit-fen" className="block text-xs font-semibold text-zinc-300 mb-1">
                  FEN String (side to move becomes your color)
                </label>
                <textarea
                  id="custom-sit-fen"
                  value={customFen}
                  onChange={(e) => setCustomFen(e.target.value)}
                  rows={2}
                  placeholder="Paste any valid FEN..."
                  className="w-full rounded-lg bg-[#161512] border border-white/10 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">Objective</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['win', 'draw', 'survive'] as const).map((g) => (
                    <button
                      key={g}
                      onClick={() => setCustomGoal(g)}
                      className={`py-2 rounded-lg text-xs font-bold uppercase border cursor-pointer ${
                        customGoal === g
                          ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                          : 'bg-[#161512] border-white/10 text-zinc-400'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>
              {customError && <p className="text-xs text-rose-400">{customError}</p>}
              <button
                onClick={handleSaveCustomDrill}
                className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-sm transition cursor-pointer"
              >
                Save & Spar Immediately
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
