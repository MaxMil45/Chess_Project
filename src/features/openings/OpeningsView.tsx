import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { liveQuery } from 'dexie';
import {
  BookOpen,
  Zap,
  Plus,
  RotateCcw,
  Lightbulb,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  X,
  Swords,
  Star,
} from 'lucide-react';
import { STARTER_REPERTOIRES } from '../../data/openings';
import type {
  AnalyzedMove,
  EvalScore,
  OpeningLine,
  OpeningRepertoire,
} from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { EvalBar } from '../../components/board/EvalBar';
import { MoveListPanel } from '../../components/board/MoveListPanel';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { parsePgnToMoves, playMoveSound, uciToSan, tryMove, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { addNemesisMistake, db, recordDrillAttempt } from '../../db/database';
import { formatDueRelative, scheduleNextReview } from '../../analysis/spacedRepetition';

interface OpeningsViewProps {
  active: boolean;
  onNemesisUpdated: () => void;
  /** Jump straight into a line (used by the Opening Explorer's "Train this" button). */
  initialLine?: { repId: string; lineId: string } | null;
}

export const OpeningsView: React.FC<OpeningsViewProps> = ({ active, onNemesisUpdated, initialLine }) => {
  const { boardTheme, showEvalBar } = useAppStore();

  const [customRepertoires, setCustomRepertoires] = useState<OpeningRepertoire[]>([]);
  const [progressMap, setProgressMap] = useState<Record<string, { solves: number; dueAt?: number }>>({});

  // Openings saved from the Courses tab come first, then the starter repertoires, then imported lines.
  const allRepertoires = useMemo(() => {
    const mine = customRepertoires.filter((r) => r.saved).sort((a, b) => b.saved!.savedAt - a.saved!.savedAt);
    const other = customRepertoires.filter((r) => !r.saved);
    return [...mine, ...STARTER_REPERTOIRES, ...other];
  }, [customRepertoires]);
  const allLines = useMemo(
    () => allRepertoires.flatMap((r) => r.lines),
    [allRepertoires]
  );

  const [selectedRepId, setSelectedRepId] = useState<string>(STARTER_REPERTOIRES[0].id);
  const [selectedLineId, setSelectedLineId] = useState<string>(STARTER_REPERTOIRES[0].lines[0].id);
  const appliedInitialRef = useRef<unknown>(null);
  const [gauntletFilter, setGauntletFilter] = useState<'all' | 'deviations'>('all');

  const line: OpeningLine = useMemo(
    () => allLines.find((l) => l.id === selectedLineId) || STARTER_REPERTOIRES[0].lines[0],
    [allLines, selectedLineId]
  );

  const [fen, setFen] = useState<string>(new Chess().fen());
  const [moves, setMoves] = useState<AnalyzedMove[]>([]);
  const [viewPly, setViewPly] = useState(0);
  const [bookPly, setBookPly] = useState(0);
  const [phase, setPhase] = useState<'book' | 'prove-vs-stockfish' | 'completed'>('book');
  const [proveMovesLeft, setProveMovesLeft] = useState(0);
  const [mistakesInAttempt, setMistakesInAttempt] = useState(0);
  const [evalScore, setEvalScore] = useState<EvalScore | null>(null);
  const [botThinking, setBotThinking] = useState(false);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);

  // PGN Importer Modal
  const [showPgnModal, setShowPgnModal] = useState(false);
  const [pgnTitle, setPgnTitle] = useState('');
  const [pgnColor, setPgnColor] = useState<'w' | 'b'>('w');
  const [pgnKeyIdea, setPgnKeyIdea] = useState('');
  const [pgnText, setPgnText] = useState('');
  const [pgnError, setPgnError] = useState('');

  const tokenRef = useRef(0);

  const playLiveBotReply = useCallback(async (fenBefore: string, ply: number, token: number) => {
    const botRes = await stockfishEngine.getBotMove({
      fen: fenBefore,
      elo: 1650,
      style: 'standard',
      movetimeMs: 400,
    });
    if (token !== tokenRef.current) return;
    if (botRes.move) {
      const bChess = new Chess(fenBefore);
      const bMv = tryMoveUci(bChess, botRes.move);
      if (bMv) {
        playMoveSound(bMv, bChess.inCheck());
        setFen(bChess.fen());
        setMoves((prev) => [
          ...prev,
          {
            ply,
            san: bMv.san,
            uci: botRes.move!,
            fenBefore,
            fenAfter: bChess.fen(),
            color: bMv.color,
          },
        ]);
        setViewPly(ply);
      }
    }
    setBotThinking(false);
  }, []);

  useEffect(() => {
    if (!active) {
      tokenRef.current += 1;
      stockfishEngine.stop();
      setBotThinking(false);
      return;
    }
    if (phase !== 'prove-vs-stockfish' || new Chess(fen).turn() === line.playerColor) return;
    const token = tokenRef.current;
    if (proveMovesLeft <= 0) {
      void finishOpeningDrill(line, mistakesInAttempt > 0);
      return;
    }
    setBotThinking(true);
    void playLiveBotReply(fen, moves.length + 1, token);
  }, [active]);

  const refreshDb = useCallback(async () => {
    const [reps, prog] = await Promise.all([
      db.customRepertoires.toArray(),
      db.drillProgress.where('module').equals('openings').toArray(),
    ]);
    setCustomRepertoires(reps);
    const map: Record<string, { solves: number; dueAt?: number }> = {};
    for (const p of prog) map[p.drillId] = { solves: p.solves, dueAt: p.dueAt };
    setProgressMap(map);
  }, []);

  useEffect(() => {
    refreshDb();
  }, [refreshDb]);

  // Saving or removing an opening elsewhere (Courses, Play, Study) updates this list immediately.
  useEffect(() => {
    const sub = liveQuery(() => db.customRepertoires.toArray()).subscribe({
      next: setCustomRepertoires,
      error: (err) => console.error(err),
    });
    return () => sub.unsubscribe();
  }, []);

  // Auto-play opponent's opening move when it's opponent's turn in book
  const playOpponentBookMove = useCallback(
    (currentChess: Chess, currentPly: number, targetLine: OpeningLine, currentMoves: AnalyzedMove[]) => {
      if (currentPly >= targetLine.movesUci.length) return;
      const oppUci = targetLine.movesUci[currentPly];
      const fenBefore = currentChess.fen();
      const from = oppUci.slice(0, 2);
      const to = oppUci.slice(2, 4);
      const promo = oppUci.length === 5 ? (oppUci[4] as any) : undefined;
      const mv = tryMove(currentChess, from, to, promo);
      if (!mv) return;

      playMoveSound(mv, currentChess.inCheck());
      const fenAfter = currentChess.fen();
      const nextPly = currentPly + 1;
      const entry: AnalyzedMove = {
        ply: nextPly,
        san: mv.san,
        uci: oppUci,
        fenBefore,
        fenAfter,
        color: mv.color,
        classification: 'book',
      };

      setFen(fenAfter);
      setMoves([...currentMoves, entry]);
      setViewPly(nextPly);
      setBookPly(nextPly);

      if (targetLine.isDeviationTrap && targetLine.deviationPly === nextPly) {
        setFeedback({
          type: 'warning',
          text: `Opponent deviated with ${mv.san}! Find the punishing refutation!`,
        });
      }
    },
    []
  );

  const startLine = useCallback(
    (target: OpeningLine) => {
      tokenRef.current += 1;
      stockfishEngine.stop();

      const chess = new Chess();
      setFen(chess.fen());
      setMoves([]);
      setViewPly(0);
      setBookPly(0);
      setPhase('book');
      setProveMovesLeft(target.isDeviationTrap ? 3 : 0);
      setMistakesInAttempt(0);
      setEvalScore(null);
      setBotThinking(false);
      setHintArrow(null);
      setFeedback({
        type: 'info',
        text: target.isDeviationTrap
          ? `Punish-the-Deviation Gauntlet: Play ${target.playerColor === 'w' ? 'White' : 'Black'}, refute the sideline, then prove it for 3 moves vs Stockfish 19!`
          : `Drill the line as ${target.playerColor === 'w' ? 'White' : 'Black'}. Key idea: ${target.keyIdea}`,
      });

      // If player is Black, opponent plays move 1 automatically after short delay
      if (target.playerColor === 'b' && target.movesUci.length > 0) {
        const myToken = tokenRef.current;
        window.setTimeout(() => {
          if (myToken !== tokenRef.current) return;
          playOpponentBookMove(chess, 0, target, []);
        }, 380);
      }
    },
    [playOpponentBookMove]
  );

  // Key on the line *id*: custom lines are re-read from the DB (new object identity) after
  // every refresh, which used to reset the board and wipe the "Line mastered" state.
  useEffect(() => {
    startLine(line);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line.id, startLine]);

  // Apply an externally requested line once (e.g. from the Opening Explorer).
  useEffect(() => {
    if (!initialLine || appliedInitialRef.current === initialLine) return;
    if (allLines.some((l) => l.id === initialLine.lineId)) {
      appliedInitialRef.current = initialLine;
      setSelectedRepId(initialLine.repId);
      setSelectedLineId(initialLine.lineId);
      setGauntletFilter('all');
    }
  }, [initialLine, allLines]);

  const finishOpeningDrill = useCallback(
    async (targetLine: OpeningLine, hadMistakes: boolean) => {
      setPhase('completed');
      soundFX.playSuccess();
      setFeedback({
        type: 'success',
        text: `Line mastered! ${targetLine.keyIdea}`,
      });

      const existing = await db.drillProgress.get(targetLine.id);
      const srs = scheduleNextReview(
        {
          intervalDays: existing?.intervalDays ?? 0,
          easeFactor: existing?.easeFactor ?? 2.5,
          reps: existing?.reps ?? 0,
          lapses: 0,
        },
        hadMistakes ? 'hard' : 'good'
      );

      await recordDrillAttempt({
        drillId: targetLine.id,
        module: 'openings',
        solved: true,
      });
      const latest = await db.drillProgress.get(targetLine.id);
      if (latest) {
        await db.drillProgress.put({
          ...latest,
          dueAt: srs.dueAt,
          intervalDays: srs.intervalDays,
          easeFactor: srs.easeFactor,
          reps: srs.reps,
        });
      }
      refreshDb();
    },
    [refreshDb]
  );

  const handlePlayerMove = async (from: string, to: string, promotion?: string) => {
    if (botThinking || phase === 'completed' || viewPly !== moves.length) return;
    const fenBefore = fen;
    const chess = new Chess(fenBefore);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;

    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;

    // PHASE 1: Repertoire Book Verification
    if (phase === 'book') {
      const expectedUci = line.movesUci[bookPly];
      if (uci !== expectedUci) {
        soundFX.playError();
        setMistakesInAttempt((m) => m + 1);
        const expectedSan = uciToSan(fenBefore, expectedUci);
        setHintArrow({
          from: expectedUci.slice(0, 2),
          to: expectedUci.slice(2, 4),
          color: '#f59e0b',
          label: '!',
        });
        setFeedback({
          type: 'error',
          text: `Not our repertoire move! You played ${mv.san} — try ${expectedSan} instead.`,
        });
        return;
      }

      // Correct book move!
      playMoveSound(mv, chess.inCheck());
      setHintArrow(null);
      const fenAfter = chess.fen();
      const nextPly = bookPly + 1;
      const newEntry: AnalyzedMove = {
        ply: nextPly,
        san: mv.san,
        uci,
        fenBefore,
        fenAfter,
        color: mv.color,
        classification: 'book',
      };
      const updatedMoves = [...moves, newEntry];
      setFen(fenAfter);
      setMoves(updatedMoves);
      setViewPly(nextPly);
      setBookPly(nextPly);

      // Reached end of book sequence?
      if (nextPly >= line.movesUci.length) {
        if (line.isDeviationTrap) {
          // Enter live Stockfish "Prove the Advantage" phase!
          setPhase('prove-vs-stockfish');
          setFeedback({
            type: 'info',
            text: `Refutation found! Now play 3 live moves vs Stockfish 19 (1650) to prove you can maintain the advantage!`,
          });
          // If it's opponent's turn, have Stockfish reply immediately
          if (chess.turn() !== line.playerColor) {
            const myToken = tokenRef.current;
            setBotThinking(true);
            const botRes = await stockfishEngine.getBotMove({
              fen: fenAfter,
              elo: 1650,
              style: 'standard',
              movetimeMs: 400,
            });
            if (myToken !== tokenRef.current) return;
            if (botRes.move) {
              const bChess = new Chess(fenAfter);
              const bMv = tryMoveUci(bChess, botRes.move);
              if (bMv) {
                playMoveSound(bMv, bChess.inCheck());
                setFen(bChess.fen());
                setMoves((prev) => [
                  ...prev,
                  {
                    ply: nextPly + 1,
                    san: bMv.san,
                    uci: botRes.move!,
                    fenBefore: fenAfter,
                    fenAfter: bChess.fen(),
                    color: bMv.color,
                  },
                ]);
                setViewPly(nextPly + 1);
              }
            }
            setBotThinking(false);
          }
          return;
        }
        await finishOpeningDrill(line, mistakesInAttempt > 0);
        return;
      }

      // Opponent plays next book response
      const myToken = tokenRef.current;
      window.setTimeout(() => {
        if (myToken !== tokenRef.current) return;
        playOpponentBookMove(chess, nextPly, line, updatedMoves);
        // Check if opponent's move ended the line
        if (nextPly + 1 >= line.movesUci.length && !line.isDeviationTrap) {
          finishOpeningDrill(line, mistakesInAttempt > 0);
        }
      }, 360);
      return;
    }

    // PHASE 2: Prove the Deviation Refutation vs Live Stockfish 19!
    if (phase === 'prove-vs-stockfish') {
      playMoveSound(mv, chess.inCheck());
      setHintArrow(null);
      const fenAfter = chess.fen();
      const nextPly = moves.length + 1;
      setFen(fenAfter);
      setMoves((prev) => [
        ...prev,
        { ply: nextPly, san: mv.san, uci, fenBefore, fenAfter, color: mv.color },
      ]);
      setViewPly(nextPly);
      const remaining = proveMovesLeft - 1;
      setProveMovesLeft(remaining);

      const myToken = tokenRef.current;
      setBotThinking(true);

      const preEval = await stockfishEngine.analyze({ fen: fenBefore, depth: 11, multipv: 1 });
      if (myToken !== tokenRef.current) return;
      const postEval = await stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 1 });
      if (myToken !== tokenRef.current) return;

      if (postEval.lines[0]) setEvalScore(postEval.lines[0].score);

      if (preEval.lines[0] && postEval.lines[0]) {
        const wBefore = evalToPlayerWinPercent(preEval.lines[0].score, line.playerColor);
        const wAfter = evalToPlayerWinPercent(postEval.lines[0].score, line.playerColor);
        const drop = Math.max(0, wBefore - wAfter);
        if (drop >= 14) {
          const bestUci = preEval.lines[0].uciMove;
          const bestSan = uciToSan(fenBefore, bestUci);
          await addNemesisMistake({
            fen: fenBefore,
            playerColor: line.playerColor,
            bestMoveUci: bestUci,
            bestMoveSan: bestSan,
            yourBadMoveSan: mv.san,
            winProbDrop: drop,
            sourceModule: 'openings',
            sourceTitle: line.name,
          });
          onNemesisUpdated();
          setFeedback({
            type: 'warning',
            text: `Careful! ${mv.san} gave away some edge (Best: ${bestSan}). Saved to Nemesis Deck!`,
          });
        }
      }

      if (remaining <= 0) {
        setBotThinking(false);
        await finishOpeningDrill(line, mistakesInAttempt > 0);
        return;
      }

      await playLiveBotReply(fenAfter, nextPly + 1, myToken);
    }
  };

  const handleHint = async () => {
    if (phase === 'book' && bookPly < line.movesUci.length) {
      const expected = line.movesUci[bookPly];
      const san = uciToSan(fen, expected);
      setHintArrow({
        from: expected.slice(0, 2),
        to: expected.slice(2, 4),
        color: '#81b64c',
        label: '📖',
      });
      setFeedback({ type: 'info', text: `Repertoire move: ${san}` });
      return;
    }
    const res = await stockfishEngine.analyze({ fen, depth: 12, multipv: 1 });
    if (res.bestMove) {
      setHintArrow({
        from: res.bestMove.slice(0, 2),
        to: res.bestMove.slice(2, 4),
        color: '#81b64c',
        label: '★',
      });
    }
  };

  // The line is finished - keep playing the position out as a real game against Stockfish.
  const handlePlayItOut = async () => {
    const myToken = tokenRef.current;
    setPhase('prove-vs-stockfish');
    setProveMovesLeft(9999);
    setHintArrow(null);
    setFeedback({
      type: 'info',
      text: 'Playing on against Stockfish 19 (1650) — finish the game. Pick another line whenever you want to stop.',
    });
    const chess = new Chess(fen);
    if (chess.turn() === line.playerColor || chess.isGameOver()) return;
    setBotThinking(true);
    const botRes = await stockfishEngine.getBotMove({ fen, elo: 1650, style: 'standard', movetimeMs: 400 });
    if (myToken !== tokenRef.current) return;
    if (botRes.move) {
      const bMv = tryMoveUci(chess, botRes.move);
      if (bMv) {
        playMoveSound(bMv, chess.inCheck());
        const bFen = chess.fen();
        setFen(bFen);
        setMoves((prev) => [
          ...prev,
          {
            ply: prev.length + 1,
            san: bMv.san,
            uci: botRes.move!,
            fenBefore: fen,
            fenAfter: bFen,
            color: bMv.color,
          },
        ]);
        setViewPly(moves.length + 1);
      }
    }
    setBotThinking(false);
  };

  const handleImportPgn = async () => {
    setPgnError('');
    const parsed = parsePgnToMoves(pgnText);
    if (!parsed) {
      setPgnError('Could not parse PGN. Paste moves like: 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');
      return;
    }
    const repId = `custom-rep-${Date.now()}`;
    const lineId = `custom-line-${Date.now()}`;
    const newRep: OpeningRepertoire = {
      id: repId,
      name: pgnTitle.trim() || 'Imported PGN Study',
      color: pgnColor,
      ecoRange: 'Custom',
      description: 'Imported from your personal PGN study.',
      lines: [
        {
          id: lineId,
          repertoireId: repId,
          name: pgnTitle.trim() || 'Imported Line',
          eco: 'PGN',
          playerColor: pgnColor,
          movesUci: parsed.movesUci,
          movesSan: parsed.movesSan,
          keyIdea: pgnKeyIdea.trim() || 'Custom imported repertoire line.',
        },
      ],
    };
    await db.customRepertoires.put(newRep);
    await refreshDb();
    setSelectedRepId(repId);
    setSelectedLineId(lineId);
    setShowPgnModal(false);
    setPgnTitle('');
    setPgnText('');
    setPgnKeyIdea('');
  };

  const selectedRep = allRepertoires.find((r) => r.id === selectedRepId) || allRepertoires[0];
  const visibleLines =
    gauntletFilter === 'deviations'
      ? allLines.filter((l) => l.isDeviationTrap)
      : selectedRep.lines;

  const displayedFen = viewPly === 0 ? new Chess().fen() : moves[viewPly - 1]?.fenAfter ?? fen;
  const lastMovePair: [string, string] | null =
    viewPly > 0 && moves[viewPly - 1]
      ? [moves[viewPly - 1].uci.slice(0, 2), moves[viewPly - 1].uci.slice(2, 4)]
      : null;

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Repertoire Drawer */}
      <div className="w-[280px] xl:w-[305px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col">
        <div className="p-3.5 border-b border-white/[0.07] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-bold text-white tracking-tight">Openings Lab</h2>
            <p className="text-[11px] text-zinc-400">Repertoires & Deviation Traps</p>
          </div>
          <button
            onClick={() => setShowPgnModal(true)}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-xs transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> PGN
          </button>
        </div>

        {/* Mode Toggle: Repertoires vs Punish-the-Deviation Gauntlet */}
        <div className="p-2.5 border-b border-white/[0.06] grid grid-cols-2 gap-1.5">
          <button
            onClick={() => setGauntletFilter('all')}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer ${
              gauntletFilter === 'all'
                ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 text-[#81b64c]" /> Repertoires
          </button>
          <button
            onClick={() => setGauntletFilter('deviations')}
            className={`py-1.5 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 transition cursor-pointer ${
              gauntletFilter === 'deviations'
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-amber-400" /> Punish Traps
          </button>
        </div>

        {/* Repertoire Picker */}
        {gauntletFilter === 'all' && (
          <div className="px-2.5 py-2 border-b border-white/[0.05] space-y-1 max-h-56 overflow-y-auto">
            {allRepertoires.map((rep) => (
              <button
                key={rep.id}
                onClick={() => {
                  setSelectedRepId(rep.id);
                  if (rep.lines[0]) setSelectedLineId(rep.lines[0].id);
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-between transition cursor-pointer ${
                  rep.id === selectedRep.id
                    ? 'bg-[#81b64c]/20 text-white ring-1 ring-[#81b64c]/40'
                    : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                }`}
              >
                <span className="truncate flex items-center gap-1.5">
                  {rep.saved && <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />}
                  {rep.name}
                </span>
                <span
                  className={`w-3 h-3 rounded-full shrink-0 border ${
                    rep.color === 'w'
                      ? 'bg-zinc-100 border-zinc-400'
                      : 'bg-zinc-900 border-zinc-500'
                  }`}
                />
              </button>
            ))}
          </div>
        )}

        {/* Lines List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {visibleLines.map((ln) => {
            const active = ln.id === line.id;
            const prog = progressMap[ln.id];
            return (
              <button
                key={ln.id}
                onClick={() => setSelectedLineId(ln.id)}
                className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#2a2925] border-[#81b64c]/60'
                    : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100 leading-snug">
                    {ln.name}
                  </span>
                  {ln.isDeviationTrap && (
                    <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                      TRAP
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-zinc-400">
                  <span className="font-mono">
                    {ln.eco} • {Math.ceil(ln.movesUci.length / 2)} moves
                  </span>
                  <span>
                    {prog?.dueAt ? formatDueRelative(prog.dueAt) : 'New'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Center Stage */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 min-w-0 bg-[#161512]">
        <div className="w-full max-w-[min(74vh,640px)] flex flex-col gap-2.5">
          {/* Progress Header */}
          <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07]">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              {phase === 'prove-vs-stockfish' ? (
                <>
                  <Swords className="w-4 h-4 text-amber-400" />
                  <span>Prove Advantage vs Stockfish ({proveMovesLeft} moves left)</span>
                </>
              ) : (
                <>
                  <BookOpen className="w-4 h-4 text-[#81b64c]" />
                  <span>
                    Book Progress: {Math.min(bookPly, line.movesUci.length)} / {line.movesUci.length} plies
                  </span>
                </>
              )}
            </div>
            <span className="text-[11px] font-mono text-zinc-400">
              Playing {line.playerColor === 'w' ? 'White' : 'Black'}
            </span>
          </div>

          <div className="flex gap-2.5 items-stretch">
            <div className="self-stretch flex">
              <EvalBar
                score={evalScore}
                orientation={line.playerColor === 'w' ? 'white' : 'black'}
                hidden={!showEvalBar || phase === 'book'}
              />
            </div>
            <div className="flex-1">
              <ChessBoardStage
                fen={displayedFen}
                orientation={line.playerColor === 'w' ? 'white' : 'black'}
                theme={boardTheme}
                interactive={!botThinking && phase !== 'completed' && viewPly === moves.length}
                allowedColor={line.playerColor}
                lastMove={lastMovePair}
                onMove={handlePlayerMove}
                customArrows={hintArrow ? [hintArrow] : []}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Right Briefing & Move Panel */}
      <div className="w-[340px] xl:w-[375px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col">
        <div className="p-3.5 border-b border-white/[0.07] bg-[#22211d]">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#2e2c28] text-zinc-300">
              {line.eco}
            </span>
            {line.isDeviationTrap && (
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                Punish-the-Deviation
              </span>
            )}
          </div>
          <div className="text-xs font-bold text-white mb-1">{line.name}</div>
          <p className="text-[11px] text-zinc-300 leading-relaxed">{line.keyIdea}</p>
        </div>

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
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span className="leading-relaxed">{feedback.text}</span>
          </div>
        )}

        <MoveListPanel moves={moves} activePly={viewPly} onSelectPly={setViewPly} />

        <div className="p-3 border-t border-white/[0.07] bg-[#22211d] space-y-2">
          {phase === 'completed' && (
            <button
              onClick={handlePlayItOut}
              className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer ring-1 ring-[#81b64c]/40"
            >
              <Swords className="w-4 h-4 text-[#81b64c]" /> Play it out vs Stockfish
            </button>
          )}
          {phase === 'completed' && (
            <button
              onClick={() => {
                const idx = visibleLines.findIndex((l) => l.id === line.id);
                const next = visibleLines[(idx + 1) % visibleLines.length];
                if (next) setSelectedLineId(next.id);
              }}
              className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              Next Opening Line <ArrowRight className="w-4 h-4" />
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleHint}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-400" /> Show Move
            </button>
            <button
              onClick={() => startLine(line)}
              className="py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Restart
            </button>
          </div>
        </div>
      </div>

      {/* PGN Import Modal */}
      {showPgnModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#22211d] border border-white/15 p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold text-white">Import PGN Opening Line</h3>
              <button
                onClick={() => setShowPgnModal(false)}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">Line Title</label>
                <input
                  value={pgnTitle}
                  onChange={(e) => setPgnTitle(e.target.value)}
                  placeholder="e.g. London System vs ...c5"
                  className="w-full rounded-lg bg-[#161512] border border-white/10 px-3 py-2 text-sm text-white focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">
                  Your Side
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['w', 'b'] as const).map((c) => (
                    <button
                      key={c}
                      onClick={() => setPgnColor(c)}
                      className={`py-2 rounded-lg text-xs font-bold border cursor-pointer ${
                        pgnColor === c
                          ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                          : 'bg-[#161512] border-white/10 text-zinc-400'
                      }`}
                    >
                      {c === 'w' ? 'White' : 'Black'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">
                  PGN Moves
                </label>
                <textarea
                  value={pgnText}
                  onChange={(e) => setPgnText(e.target.value)}
                  rows={3}
                  placeholder="1. d4 d5 2. Bf4 Nf6 3. e3 c5 4. c3 Nc6"
                  className="w-full rounded-lg bg-[#161512] border border-white/10 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1">
                  Key Plan / Idea (optional)
                </label>
                <input
                  value={pgnKeyIdea}
                  onChange={(e) => setPgnKeyIdea(e.target.value)}
                  placeholder="Control e5 and castle safely"
                  className="w-full rounded-lg bg-[#161512] border border-white/10 px-3 py-2 text-sm text-white focus:outline-none focus:border-[#81b64c]"
                />
              </div>
              {pgnError && <p className="text-xs text-rose-400">{pgnError}</p>}
              <button
                onClick={handleImportPgn}
                className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-bold text-sm transition cursor-pointer"
              >
                Import & Start Drilling
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
