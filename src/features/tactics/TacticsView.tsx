import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Zap,
  Heart,
  Trophy,
  Lightbulb,
  RotateCcw,
  ArrowRight,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  FileSearch,
} from 'lucide-react';
import { TACTIC_PUZZLES } from '../../data/tactics';
import type { TacticMotif, TacticPuzzle } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { playMoveSound, tryMove, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { coachMistake, describeRefutation, type MistakeCoaching } from '../../analysis/mistakeCoach';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import type { MoveToExplain } from '../../analysis/consequences';
import { soundFX } from '../../utils/sound';
import {
  addNemesisMistake,
  db,
  recordDrillAttempt,
  recordTacticsSurvivalScore,
} from '../../db/database';
import { collectPuzzleSources, gamePuzzleMotif } from '../review/progress';

const MOTIFS: ('All' | TacticMotif)[] = [
  'All',
  'Fork',
  'Pin',
  'Skewer',
  'Discovered Attack',
  'Back-Rank Mate',
  'Removing the Defender',
  'Mate in 1',
  'Mate in 2+',
];

type Mode = 'trainer' | 'survival' | 'my-games';

interface TacticsViewProps {
  followUp?: (source: TacticPuzzle) => React.ReactNode;
  onNemesisUpdated: () => void;
}

export const TacticsView: React.FC<TacticsViewProps> = ({ onNemesisUpdated, followUp }) => {
  const { boardTheme } = useAppStore();
  const [mode, setMode] = useState<Mode>('trainer');
  const [motifFilter, setMotifFilter] = useState<'All' | TacticMotif>('All');
  const [solvedIds, setSolvedIds] = useState<Set<string>>(new Set());
  const [myGamePuzzles, setMyGamePuzzles] = useState<TacticPuzzle[]>([]);
  const [survivalBest, setSurvivalBest] = useState(0);

  // Survival state (3 strikes, escalating difficulty)
  const [survivalQueue, setSurvivalQueue] = useState<TacticPuzzle[]>([]);
  const [survivalIdx, setSurvivalIdx] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [survivalScore, setSurvivalScore] = useState(0);
  const [survivalOver, setSurvivalOver] = useState(false);

  const [selectedId, setSelectedId] = useState<string>(TACTIC_PUZZLES[0].id);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const loadProgress = useCallback(async () => {
    const [prog, reviewed, act] = await Promise.all([
      db.drillProgress.where('module').equals('tactics').toArray(),
      db.reviewedGames.orderBy('playedAt').reverse().toArray(),
      db.activityLog.toArray(),
    ]);
    setSolvedIds(new Set(prog.filter((p) => p.solves > 0).map((p) => p.drillId)));
    setSurvivalBest(Math.max(0, ...act.map((a) => a.tacticsBestSurvival ?? 0)));

    // Extract tactical puzzles directly from user's own reviewed games!
    const sources = collectPuzzleSources(reviewed, ['missed-win', 'missed-mate', 'missed-forcing', 'hung-piece']);
    const extracted: TacticPuzzle[] = sources.slice(0, 40).map(({ game, move }, i) => {
      const opp = game.userColor === 'w' ? game.black : game.white;
      return {
        id: `game-tac-${game.id}-${move.ply}-${i}`,
        title: `vs ${opp} (Move ${reviewMoveNumber(move)})`,
        motif: gamePuzzleMotif(move),
        difficulty: (move.winProbDrop ?? 0) >= 25 ? 1 : 2,
        fen: move.fenBefore,
        playerColor: move.color,
        solutionUci: move.bestPv?.length ? move.bestPv.slice(0, 4) : [move.bestMoveUci!],
        hint: `You played ${move.san} here — scan checks, captures, and threats!`,
        explanation: move.reason ?? `Best was ${move.bestMoveSan ?? move.bestMoveUci}.`,
      };
    });
    setMyGamePuzzles(extracted);
  }, []);

  useEffect(() => {
    loadProgress();
  }, [loadProgress]);

  const filteredList = useMemo(() => {
    if (mode === 'my-games') return myGamePuzzles;
    return TACTIC_PUZZLES.filter((p) => motifFilter === 'All' || p.motif === motifFilter);
  }, [mode, motifFilter, myGamePuzzles]);

  const puzzle: TacticPuzzle | null = useMemo(() => {
    if (mode === 'survival') return survivalQueue[survivalIdx] ?? null;
    if (filteredList.length === 0) return null;
    return filteredList.find((p) => p.id === selectedId) || filteredList[0];
  }, [mode, survivalQueue, survivalIdx, filteredList, selectedId]);

  const [fen, setFen] = useState(puzzle?.fen ?? '');
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [step, setStep] = useState(0);
  const [expectedUci, setExpectedUci] = useState(puzzle?.solutionUci[0] ?? '');
  const [checking, setChecking] = useState(false);
  const [solved, setSolved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'info' | 'success' | 'error';
    text: string;
    move?: MoveToExplain;
  } | null>(null);
  const advanceTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      tokenRef.current += 1;
      if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
      stockfishEngine.stop();
    },
    []
  );

  const tokenRef = useRef(0);

  const resetPuzzle = useCallback((target: TacticPuzzle | null) => {
    tokenRef.current += 1;
    if (!target) return;
    setFen(target.fen);
    setLastMove(null);
    setStep(0);
    setExpectedUci(target.solutionUci[0] ?? '');
    setChecking(false);
    setSolved(false);
    setFailed(false);
    setHintArrow(null);
    setFeedback({
      type: 'info',
      text: `${target.playerColor === 'w' ? 'White' : 'Black'} to move — find the winning tactic!`,
    });
  }, []);

  useEffect(() => {
    resetPuzzle(puzzle);
  }, [puzzle, resetPuzzle]);

  const startSurvival = () => {
    // Sort by escalating difficulty, shuffled within each tier
    const shuffle = <T,>(arr: T[]) => [...arr].sort(() => Math.random() - 0.5);
    const pool = [
      ...shuffle(TACTIC_PUZZLES.filter((p) => p.difficulty === 1)),
      ...shuffle(TACTIC_PUZZLES.filter((p) => p.difficulty === 2)),
      ...shuffle(TACTIC_PUZZLES.filter((p) => p.difficulty === 3)),
      ...shuffle(myGamePuzzles),
    ];
    setMode('survival');
    setSurvivalQueue(pool);
    setSurvivalIdx(0);
    setStrikes(0);
    setSurvivalScore(0);
    setSurvivalOver(false);
  };

  const handleMove = async (from: string, to: string, promotion?: string) => {
    if (!puzzle || solved || checking || (mode === 'survival' && survivalOver)) return;
    const fenBefore = fen || puzzle.fen;
    const chess = new Chess(fenBefore);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const fenAfter = chess.fen();
    const myTok = ++tokenRef.current;

    // Verify with Stockfish 19 so ANY winning/mate-forcing alternative is accepted!
    let ok = uci === expectedUci || chess.isCheckmate();
    let bestUciNow = expectedUci;
    let replyPv: string[] = [];
    let coaching: MistakeCoaching | null = null;
    let refutation: string | null = null;

    if (!ok) {
      setChecking(true);
      try {
        const pre = await stockfishEngine.analyze({ fen: fenBefore, depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        const post = await stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        const sPre = pre.lines[0]?.score;
        const sPost = post.lines[0]?.score;
        if (pre.bestMove) bestUciNow = pre.bestMove;
        replyPv = post.lines[0]?.pv.slice(0, 6) ?? [];
        refutation = describeRefutation(fenBefore, uci, replyPv, sPost);
        coaching = coachMistake({
          fen: fenBefore,
          playedUci: uci,
          bestUci: bestUciNow,
          bestPv: pre.lines[0]?.pv.slice(0, 6),
          replyPv,
          evalBefore: sPre,
          evalAfter: sPost,
        });
        if (sPre && sPost) {
          const wPre = evalToPlayerWinPercent(sPre, puzzle.playerColor);
          const wPost = evalToPlayerWinPercent(sPost, puzzle.playerColor);
          const bothForcedMate =
            sPre.type === 'mate' &&
            sPost.type === 'mate' &&
            (puzzle.playerColor === 'w' ? sPost.value > 0 : sPost.value < 0);
          if (bothForcedMate || wPre - wPost <= 3.5) {
            ok = true;
          }
        }
      } catch {
        if (myTok !== tokenRef.current) return;
        setFeedback({ type: 'error', text: 'Stockfish engine error while verifying move. Please try again.' });
        return;
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
    }

    if (!ok) {
      soundFX.playError();
      setFailed(true);
      const bestSan = uciToSan(fenBefore, bestUciNow);
      if (mode === 'survival') {
        const nextStrikes = strikes + 1;
        setStrikes(nextStrikes);
        setHintArrow({
          from: bestUciNow.slice(0, 2),
          to: bestUciNow.slice(2, 4),
          color: '#81b64c',
          label: '★',
        });
        if (nextStrikes >= 3) {
          setSurvivalOver(true);
          setFeedback({
            type: 'error',
            text: `3 strikes! Best was ${bestSan}. Final Survival score: ${survivalScore}.`,
          });
          await recordTacticsSurvivalScore(survivalScore);
          loadProgress();
        } else {
          setFeedback({
            type: 'error',
            text: `${mv.san} missed the tactic (Best: ${bestSan}). Strike ${nextStrikes} of 3.`,
          });
          if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
          advanceTimerRef.current = window.setTimeout(() => {
            if (myTok !== tokenRef.current) return;
            if (survivalIdx + 1 < survivalQueue.length) setSurvivalIdx((i) => i + 1);
            else {
              setSurvivalOver(true);
              void recordTacticsSurvivalScore(survivalScore).then(loadProgress);
            }
          }, 1250);
        }
      } else {
        setFeedback({
          type: 'error',
          text: `${refutation ?? `${mv.san} is not strong enough.`} Look at every check, capture and threat, then try again.`,
          move: { fen: fenBefore, playedUci: uci, replyPv },
        });
        // Saved once per try, so a second wrong guess is not counted as forgetting it twice.
        if (!failed) await addNemesisMistake({
          fen: fenBefore,
          playerColor: puzzle.playerColor,
          bestMoveUci: bestUciNow,
          bestMoveSan: bestSan,
          yourBadMoveSan: mv.san,
          yourBadMoveUci: uci,
          replyPv,
          winProbDrop: 25,
          why: coaching?.why ?? puzzle.explanation,
          tags: coaching?.tags ?? ['missed-win'],
          sourceModule: 'tactics',
          sourceTitle: puzzle.title,
        });
        onNemesisUpdated();
      }
      return;
    }

    // Correct move!
    playMoveSound(mv, chess.inCheck());
    setFen(fenAfter);
    setLastMove([mv.from, mv.to]);
    setHintArrow(null);

    // If checkmate or game over -> solved immediately!
    if (chess.isGameOver()) {
      await markSolved(puzzle);
      return;
    }

    // Check if there's a forcing follow-up move (e.g., mate-in-2 or recapture to finish fork/skewer)
    if (step < 2) {
      setChecking(true);
      try {
        const reply = await stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        if (reply.bestMove) {
          const ch2 = new Chess(fenAfter);
          const oppMv = tryMoveUci(ch2, reply.bestMove);
          if (oppMv && !ch2.isGameOver()) {
            const nextBest = await stockfishEngine.analyze({ fen: ch2.fen(), depth: 11, multipv: 2 });
            if (myTok !== tokenRef.current) return;
            const l1 = nextBest.lines[0];
            const l2 = nextBest.lines[1];
            const isMateLine =
              l1?.score.type === 'mate' &&
              (puzzle.playerColor === 'w' ? l1.score.value > 0 : l1.score.value < 0) &&
              Math.abs(l1.score.value) <= 3;
            const sharpGap =
              l1 && l2
                ? evalToPlayerWinPercent(l1.score, puzzle.playerColor) -
                  evalToPlayerWinPercent(l2.score, puzzle.playerColor)
                : 0;
            if (l1 && (isMateLine || (step === 0 && sharpGap >= 15))) {
              playMoveSound(oppMv, ch2.inCheck());
              setFen(ch2.fen());
              setLastMove([oppMv.from, oppMv.to]);
              setStep((s) => s + 1);
              setExpectedUci(l1.uciMove);
              setFeedback({
                type: 'info',
                text: `Good move, ${mv.san}. Your opponent played ${oppMv.san}. Now finish it.`,
              });
              return;
            }
          }
        }
      } catch {
        // Fallback to accepting the solved first move if engine follow-up check fails
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
    }

    await markSolved(puzzle, myTok);
  };

  const markSolved = async (target: TacticPuzzle, tok = tokenRef.current) => {
    soundFX.playSuccess();
    setSolved(true);
    setFeedback({
      type: 'success',
      text: `Solved! ${target.explanation}`,
    });
    await recordDrillAttempt({ drillId: target.id, module: 'tactics', solved: true });
    if (mode === 'survival') {
      const nextScore = survivalScore + 1;
      setSurvivalScore(nextScore);
      if (advanceTimerRef.current) window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = window.setTimeout(() => {
        if (tok !== tokenRef.current) return;
        if (survivalIdx + 1 < survivalQueue.length) {
          setSurvivalIdx((i) => i + 1);
        } else {
          setSurvivalOver(true);
          void recordTacticsSurvivalScore(nextScore).then(loadProgress);
        }
      }, 950);
    } else {
      loadProgress();
    }
  };

  const handleNext = () => {
    if (!puzzle || filteredList.length === 0) return;
    const idx = filteredList.findIndex((p) => p.id === puzzle.id);
    setSelectedId(filteredList[(idx + 1) % filteredList.length].id);
  };

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative">
      <MobileTopBar
        buttonLabel="Motifs"
        title={
          mode === 'survival'
            ? `Survival · Score ${survivalScore}`
            : puzzle?.title ?? 'Tactics & Mates'
        }
        subtitle={
          mode === 'survival'
            ? `${3 - strikes} lives left · Best ${survivalBest}`
            : puzzle?.motif ?? `${solvedIds.size}/${TACTIC_PUZZLES.length} mastered`
        }
        onOpen={() => setDrawerOpen(true)}
      />

      {/* Left Sidebar: Modes + Motif List */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title="Tactics & Mates"
        desktopWidthClass="lg:w-[280px] xl:w-[300px]"
      >
        <div className="p-3.5 border-b border-white/[0.07] space-y-2.5">
          <div>
            <h2 className="hidden lg:flex text-sm font-bold text-white items-center gap-1.5">
              <Zap className="w-4 h-4 text-amber-400" /> Tactics & Mates
            </h2>
            <p className="text-xs text-zinc-400">
              {solvedIds.size} / {TACTIC_PUZZLES.length} motifs mastered · Survival best: {survivalBest}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-[#161512]">
            {(
              [
                { id: 'trainer', label: 'Motifs' },
                { id: 'survival', label: 'Survival' },
                { id: 'my-games', label: `Games (${myGamePuzzles.length})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  if (t.id === 'survival') {
                    startSurvival();
                    setDrawerOpen(false);
                  } else {
                    setMode(t.id);
                  }
                }}
                className={`py-1.5 rounded-md text-[11px] font-bold cursor-pointer transition ${
                  mode === t.id
                    ? 'bg-[#2c2a26] text-white ring-1 ring-white/15'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {mode === 'trainer' && (
          <div className="px-3 py-2 flex flex-wrap gap-1 border-b border-white/[0.05]">
            {MOTIFS.map((m) => (
              <button
                key={m}
                onClick={() => setMotifFilter(m)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold cursor-pointer ${
                  motifFilter === m
                    ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/40'
                    : 'bg-[#262522] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        )}

        {mode === 'survival' ? (
          <div className="p-4 space-y-4">
            <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-4 text-center space-y-2">
              <div className="text-[11px] uppercase font-bold tracking-wider text-zinc-400">
                Survival Streak
              </div>
              <div className="text-4xl font-black font-mono text-[#9ad163]">{survivalScore}</div>
              <div className="flex items-center justify-center gap-1.5 pt-1">
                {[0, 1, 2].map((i) => (
                  <Heart
                    key={i}
                    className={`w-5 h-5 ${
                      i < 3 - strikes ? 'text-rose-500 fill-rose-500' : 'text-zinc-700'
                    }`}
                  />
                ))}
              </div>
              <div className="text-xs text-zinc-400 pt-1">
                Best: <strong className="text-amber-400 font-mono">{survivalBest}</strong>
              </div>
            </div>
            <button
              onClick={startSurvival}
              className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-xs cursor-pointer"
            >
              Restart Survival Run
            </button>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {filteredList.length === 0 ? (
              <div className="p-4 text-center text-xs text-zinc-400 space-y-2">
                <FileSearch className="w-6 h-6 mx-auto text-zinc-500" />
                <p>No game-extracted tactics yet. Analyse games in Review and your missed tactics appear here automatically!</p>
              </div>
            ) : (
              filteredList.map((p) => {
                const active = p.id === puzzle?.id;
                const done = solvedIds.has(p.id);
                return (
                  <button
                    key={p.id}
                    onClick={() => {
                      setSelectedId(p.id);
                      setDrawerOpen(false);
                    }}
                    className={`w-full text-left p-2.5 rounded-xl border transition cursor-pointer ${
                      active
                        ? 'bg-[#2a2925] border-amber-400/60'
                        : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100 leading-snug">
                        {p.title}
                      </span>
                      {done ? (
                        <CheckCircle2 className="w-4 h-4 text-[#81b64c] shrink-0" />
                      ) : (
                        <span className="text-[11px] font-mono text-zinc-500">
                          {'★'.repeat(p.difficulty)}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-amber-300/80 font-semibold">{p.motif}</div>
                  </button>
                );
              })
            )}
          </div>
        )}
      </ResponsiveSidebar>

      {/* Center Board Stage */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 bg-[#161512] min-w-0">
        {puzzle ? (
          <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,620px)] space-y-2 sm:space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#21201d] border border-white/[0.07] text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold text-[11px] shrink-0">
                  {mode === 'survival' ? `Puzzle #${survivalIdx + 1}` : puzzle.motif}
                </span>
                <span className="font-bold text-white truncate">
                  {mode === 'survival' ? 'Find the winning tactic' : puzzle.title}
                </span>
              </div>
              {checking && <span className="text-sky-400 font-mono text-xs animate-pulse shrink-0">Verifying…</span>}
            </div>

            <ChessBoardStage
              fen={fen || puzzle.fen}
              orientation={puzzle.playerColor === 'w' ? 'white' : 'black'}
              theme={boardTheme}
              interactive={!solved && !checking && !(mode === 'survival' && survivalOver)}
              allowedColor={puzzle.playerColor}
              lastMove={lastMove}
              onMove={handleMove}
              customArrows={hintArrow ? [hintArrow] : []}
            />
          </div>
        ) : (
          <div className="text-sm text-zinc-400 py-8">Select a tactic to begin.</div>
        )}
      </div>

      {/* Right Feedback & Controls */}
      <div className="w-full lg:w-[330px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col p-3.5 sm:p-4 gap-3.5 lg:overflow-y-auto">
        {puzzle && (
          <>
            <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                <Trophy className="w-3.5 h-3.5" />
                {mode === 'survival' ? 'Survival Mode (No Motif Spoiled)' : puzzle.motif === 'Best move' ? 'Find the best move' : `Motif: ${puzzle.motif}`}
              </div>
              <div className="text-sm font-bold text-white">
                {mode === 'survival' ? `Find the tactic (${puzzle.playerColor === 'w' ? 'White' : 'Black'} to move)` : puzzle.title}
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Any move about as good as Stockfish’s best is accepted.
              </p>
            </div>

            {feedback && (
              <div
                role="status"
                className={`rounded-xl border p-3 text-[13px] leading-relaxed flex items-start gap-2 ${
                  feedback.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-100'
                    : feedback.type === 'error'
                    ? 'bg-rose-500/15 border-rose-500/35 text-rose-100'
                    : 'bg-sky-500/10 border-sky-500/25 text-sky-100'
                }`}
              >
                {feedback.type === 'error' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <Sparkles className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 space-y-2">
                  <p>{feedback.text}</p>
                  {feedback.move && <ConsequenceList {...feedback.move} />}
                </div>
              </div>
            )}

            <div className="mt-auto space-y-2">
              {solved && mode === 'my-games' && followUp?.(puzzle)}
              {solved && mode !== 'survival' && (
                <button
                  onClick={handleNext}
                  className="w-full py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  Next Tactic <ArrowRight className="w-4 h-4" />
                </button>
              )}
              {mode !== 'survival' && !solved && (
                <button
                  onClick={() => {
                    const uci = expectedUci || puzzle.solutionUci[0];
                    setHintArrow({
                      from: uci.slice(0, 2),
                      to: uci.slice(2, 4),
                      color: '#81b64c',
                      label: '★',
                    });
                    setFeedback({ type: 'info', text: `Hint: ${puzzle.hint}` });
                  }}
                  className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Lightbulb className="w-4 h-4 text-amber-400" /> Show Hint
                </button>
              )}
              {mode !== 'survival' && (
                <button
                  onClick={() => resetPuzzle(puzzle)}
                  className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-400 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Reset Puzzle
                </button>
              )}
              {failed && mode !== 'survival' && !solved && (
                <p className="text-[11px] text-zinc-500 text-center">
                  Saved to My Mistakes, so it comes back for another try.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
