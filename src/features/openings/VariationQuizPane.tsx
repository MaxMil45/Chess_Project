import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowLeft,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Eye,
  EyeOff,
  Flame,
  Lightbulb,
  Play,
  RotateCcw,
  Sparkles,
  Swords,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import type { Color } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import type { MoveToExplain } from '../../analysis/consequences';
import { describeRefutation } from '../../analysis/mistakeCoach';
import { playMoveSound, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { logDailyActivity } from '../../db/database';
import { SOUND_TOLERANCE_CP } from './openingStats';
import { sideName, type VariationDeck, type VariationLine } from './learn';
import { recordVariationQuizRun, type VariationMastery } from './mastery';

const START_FEN = new Chess().fen();

interface Props {
  deck: VariationDeck;
  /** Initial ordered list of variations to drill (from Move 1). */
  variations: VariationLine[];
  mastery: Record<string, VariationMastery>;
  onMasteryChange: (next: Record<string, VariationMastery>) => void;
  onExit: () => void;
  onPlayFullGame: () => void;
}

interface MistakeFeedback {
  playedSan: string;
  playedUci: string;
  fenAfterWrong: string;
  expectedSan: string;
  expectedUci: string;
  coachText: string;
  isSoundAlt: boolean;
  punishmentUci: string | null;
  punishmentSan: string | null;
  checkingEngine: boolean;
}

interface RunResult {
  variationId: string;
  title: string;
  clean: boolean;
  mistakes: number;
  hintsUsed: number;
  accuracy: number;
}

export const VariationQuizPane: React.FC<Props> = ({
  deck,
  variations,
  mastery,
  onMasteryChange,
  onExit,
  onPlayFullGame,
}) => {
  const { boardTheme } = useAppStore();
  const color: Color = deck.color;

  // Queue of variations for this session; lines with mistakes get re-queued so the player finishes clean!
  const [queue, setQueue] = useState<VariationLine[]>(() => [...variations]);
  const [queueIdx, setQueueIdx] = useState(0);
  const [plyIdx, setPlyIdx] = useState(0); // number of moves played so far (0 = Move 1 start)
  const [reviewIdx, setReviewIdx] = useState<number | null>(null); // when scrubbing back with ← / →

  const [blindMode, setBlindMode] = useState(false);
  const [showCoachArrows, setShowCoachArrows] = useState(true);
  const [showHint, setShowHint] = useState(false);

  const [lineMistakes, setLineMistakes] = useState(0);
  const [lineHints, setLineHints] = useState(0);
  const [lineFirstTry, setLineFirstTry] = useState(0);
  const [hadSlipOnThisPly, setHadSlipOnThisPly] = useState(false);

  const [moveStreak, setMoveStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [totalRight, setTotalRight] = useState(0);
  const [totalAttempts, setTotalAttempts] = useState(0);
  const [results, setResults] = useState<RunResult[]>([]);
  const [requeuedIds, setRequeuedIds] = useState<Set<string>>(() => new Set());

  const [coachBanner, setCoachBanner] = useState<{
    tone: 'info' | 'good' | 'bad';
    headline: string;
    text: string;
    move?: MoveToExplain;
  } | null>(null);
  const [mistake, setMistake] = useState<MistakeFeedback | null>(null);
  const [showingPunishment, setShowingPunishment] = useState(false);
  const [punishmentFen, setPunishmentFen] = useState<string | null>(null);
  const [punishmentLast, setPunishmentLast] = useState<[string, string] | null>(null);
  const [punishmentArrow, setPunishmentArrow] = useState<BoardArrow | null>(null);

  const finishedSession = queueIdx >= queue.length;
  const currentVar: VariationLine | null = finishedSession ? null : queue[queueIdx] ?? null;
  const steps = currentVar?.steps ?? [];
  const lineDone = currentVar !== null && plyIdx >= steps.length;
  const nextStep = !lineDone ? steps[plyIdx] : null;
  const awaitingUser = !finishedSession && !lineDone && !!nextStep?.mine && reviewIdx === null && !showingPunishment;

  // Displayed position (supports arrow-key scrubbing and punishment animation).
  const displayIdx = reviewIdx !== null ? reviewIdx : plyIdx;
  const displayStep = displayIdx > 0 ? steps[displayIdx - 1] : null;
  const displayFen = showingPunishment && punishmentFen ? punishmentFen : displayStep ? displayStep.fenAfter : START_FEN;
  const displayLast: [string, string] | null =
    showingPunishment && punishmentLast
      ? punishmentLast
      : displayStep
      ? [displayStep.uci.slice(0, 2), displayStep.uci.slice(2, 4)]
      : null;

  const myMovesInLine = useMemo(() => steps.filter((s) => s.mine).length, [steps]);
  const masteredCount = useMemo(
    () => deck.variations.filter((v) => mastery[v.id]?.status === 'mastered').length,
    [deck.variations, mastery]
  );

  // Guard so we record mastery once per completed variation.
  const recordedKeyRef = useRef<string | null>(null);
  const punishmentTimerRef = useRef<number | null>(null);
  const quizTokenRef = useRef(0);

  const clearPunishment = useCallback(() => {
    if (punishmentTimerRef.current !== null) {
      window.clearTimeout(punishmentTimerRef.current);
      punishmentTimerRef.current = null;
    }
    setShowingPunishment(false);
    setPunishmentFen(null);
    setPunishmentLast(null);
    setPunishmentArrow(null);
  }, []);

  useEffect(
    () => () => {
      quizTokenRef.current += 1;
      clearPunishment();
      stockfishEngine.stop();
    },
    [clearPunishment]
  );

  const startVariationAt = useCallback(
    (idx: number) => {
      quizTokenRef.current += 1;
      clearPunishment();
      setQueueIdx(idx);
      setPlyIdx(0);
      setReviewIdx(null);
      setShowHint(false);
      setLineMistakes(0);
      setLineHints(0);
      setLineFirstTry(0);
      setHadSlipOnThisPly(false);
      setMistake(null);
      setCoachBanner({
        tone: 'info',
        headline: 'Starting from Move 1',
        text: 'Watch the opponent’s replies closely and play your opening moves from memory.',
      });
    },
    [clearPunishment]
  );

  // Auto-play opponent moves smoothly when it is the opponent's turn.
  useEffect(() => {
    if (finishedSession || lineDone || !nextStep || nextStep.mine || reviewIdx !== null || showingPunishment) {
      return;
    }
    const delay = plyIdx === 0 ? 350 : 480;
    const t = window.setTimeout(() => {
      const m = tryMoveUci(new Chess(nextStep.fenBefore), nextStep.uci);
      if (m) playMoveSound(m, m.san.includes('+') || m.san.includes('#'));
      else soundFX.playMove();
      setPlyIdx((p) => p + 1);
      setCoachBanner({
        tone: 'info',
        headline: `Opponent played ${nextStep.san}`,
        text: nextStep.text || `Your turn — how do you answer ${nextStep.san}?`,
      });
    }, delay);
    return () => window.clearTimeout(t);
  }, [finishedSession, lineDone, nextStep, plyIdx, reviewIdx, showingPunishment]);

  // When a variation finishes, record mastery + queue a clean re-run if there were slips!
  useEffect(() => {
    if (!currentVar || !lineDone) return;
    const key = `${queueIdx}:${currentVar.id}`;
    if (recordedKeyRef.current === key) return;
    recordedKeyRef.current = key;

    const clean = lineMistakes === 0 && lineHints === 0;
    const accuracy = myMovesInLine > 0 ? Math.round((lineFirstTry / myMovesInLine) * 100) : 100;
    if (clean) soundFX.playSuccess();
    const updated = recordVariationQuizRun({ id: currentVar.id, clean, accuracy });
    onMasteryChange(updated);
    void logDailyActivity(1);

    setResults((prev) => [
      ...prev,
      {
        variationId: currentVar.id,
        title: currentVar.title,
        clean,
        mistakes: lineMistakes,
        hintsUsed: lineHints,
        accuracy,
      },
    ]);

    // If the player slipped on this line, add it once more to the end of the queue for spaced recall!
    if (!clean && !requeuedIds.has(currentVar.id)) {
      setRequeuedIds((prev) => new Set(prev).add(currentVar.id));
      setQueue((prev) => [...prev, currentVar]);
    }
  }, [
    currentVar,
    lineDone,
    queueIdx,
    lineMistakes,
    lineHints,
    lineFirstTry,
    myMovesInLine,
    onMasteryChange,
    requeuedIds,
  ]);

  const advanceToNextVariation = useCallback(() => {
    startVariationAt(queueIdx + 1);
  }, [queueIdx, startVariationAt]);

  // Keyboard navigation: ← / → / Home / End to inspect moves, Enter / Space when variation complete.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;

      if (e.key === 'ArrowLeft') {
        if (plyIdx === 0) return;
        clearPunishment();
        setReviewIdx((cur) => Math.max(0, (cur ?? plyIdx) - 1));
        e.preventDefault();
      } else if (e.key === 'ArrowRight') {
        if (reviewIdx === null) return;
        clearPunishment();
        setReviewIdx((cur) => {
          if (cur === null) return null;
          const next = cur + 1;
          return next >= plyIdx ? null : next;
        });
        e.preventDefault();
      } else if (e.key === 'Home') {
        if (plyIdx === 0) return;
        clearPunishment();
        setReviewIdx(0);
        e.preventDefault();
      } else if (e.key === 'End') {
        if (reviewIdx === null) return;
        clearPunishment();
        setReviewIdx(null);
        e.preventDefault();
      } else if ((e.key === 'Enter' || e.key === ' ') && lineDone && !finishedSession) {
        advanceToNextVariation();
        e.preventDefault();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [plyIdx, reviewIdx, lineDone, finishedSession, clearPunishment, advanceToNextVariation]);

  const handleMove = async (from: string, to: string, promotion?: string) => {
    if (!awaitingUser || !nextStep) return;
    const uci = `${from}${to}${promotion ?? ''}`;
    const ch = new Chess(nextStep.fenBefore);
    const played = tryMoveUci(ch, uci);
    if (!played) return;

    setTotalAttempts((n) => n + 1);

    if (uci === nextStep.uci) {
      playMoveSound(played, played.san.includes('+') || played.san.includes('#'));
      setTotalRight((n) => n + 1);
      setMoveStreak((s) => {
        const next = s + 1;
        setBestStreak((b) => Math.max(b, next));
        return next;
      });
      if (!hadSlipOnThisPly) setLineFirstTry((n) => n + 1);
      setHadSlipOnThisPly(false);
      setShowHint(false);
      setMistake(null);
      setCoachBanner({
        tone: 'good',
        headline: `${nextStep.san} — ${nextStep.headline || 'Spot on!'}`,
        text: nextStep.text || 'Right on book.',
      });
      setPlyIdx((p) => p + 1);
      return;
    }

    // Wrong move (or sound alternative): activate local Coach Bot!
    const alt = nextStep.alternatives.find((a) => a.uci === uci);
    const isBookSoundAlt = Boolean(alt && alt.delta >= -SOUND_TOLERANCE_CP);

    if (isBookSoundAlt) {
      soundFX.playMove();
      setCoachBanner({
        tone: 'info',
        headline: `${played.san} is playable too`,
        text: `${played.san}${alt?.name ? ` (${alt.name})` : ''} is a sound book alternative, but this variation trains ${nextStep.san}. Try ${nextStep.san}!`,
      });
      setMistake({
        playedSan: played.san,
        playedUci: uci,
        fenAfterWrong: ch.fen(),
        expectedSan: nextStep.san,
        expectedUci: nextStep.uci,
        coachText: nextStep.text,
        isSoundAlt: true,
        punishmentUci: null,
        punishmentSan: null,
        checkingEngine: false,
      });
      return;
    }

    // Real deviation/mistake: play error sound, track slip, and ask Stockfish 19 for the refutation!
    soundFX.playError();
    setMoveStreak(0);
    setLineMistakes((n) => n + 1);
    setHadSlipOnThisPly(true);
    const fenAfterWrong = ch.fen();
    const expectedUci = nextStep.uci;
    const expectedSan = nextStep.san;
    const fenBefore = nextStep.fenBefore;

    const initialMistake: MistakeFeedback = {
      playedSan: played.san,
      playedUci: uci,
      fenAfterWrong,
      expectedSan,
      expectedUci,
      coachText: nextStep.text,
      isSoundAlt: false,
      punishmentUci: null,
      punishmentSan: null,
      checkingEngine: true,
    };
    setMistake(initialMistake);
    setCoachBanner({
      tone: 'bad',
      headline: `Not ${played.san} — try again`,
      text: 'Coach is checking how the opponent punishes that move…',
      move: { fen: fenBefore, playedUci: uci },
    });

    const token = ++quizTokenRef.current;
    try {
      const pre = await stockfishEngine.analyze({ fen: fenBefore, depth: 11, multipv: 1 });
      if (token !== quizTokenRef.current) return;
      const post = await stockfishEngine.analyze({ fen: fenAfterWrong, depth: 11, multipv: 1 });
      if (token !== quizTokenRef.current) return;
      const s1 = pre.lines[0]?.score;
      const s2 = post.lines[0]?.score;
      const drop = s1 && s2 ? evalToPlayerWinPercent(s1, color) - evalToPlayerWinPercent(s2, color) : 10;
      const replyUci = post.bestMove ?? post.lines[0]?.uciMove ?? null;
      const replySan = replyUci ? uciToSan(fenAfterWrong, replyUci) : null;
      const engineSound = drop <= 3.5;

      setMistake((cur) => {
        if (!cur || cur.playedUci !== uci) return cur;
        return {
          ...cur,
          isSoundAlt: engineSound,
          punishmentUci: replyUci,
          punishmentSan: replySan,
          checkingEngine: false,
        };
      });

      setCoachBanner({
        tone: engineSound ? 'info' : 'bad',
        headline: engineSound
          ? `${played.san} is okay, but aim for ${expectedSan}`
          : `${played.san} lets the opponent punish with ${replySan ?? 'a strong reply'}`,
        text: engineSound
          ? `Stockfish likes ${played.san} too, though this variation practices ${expectedSan}. ${nextStep.text}`
          : `${describeRefutation(fenBefore, uci, post.lines[0]?.pv ?? [], s2) ?? `After ${played.san}, the opponent has a strong reply.`} Click "Show punishment" to see it on the board, or play ${expectedSan}.`,
        move: engineSound ? undefined : { fen: fenBefore, playedUci: uci, replyPv: post.lines[0]?.pv },
      });
    } catch {
      if (token !== quizTokenRef.current) return;
      setMistake((cur) => (cur ? { ...cur, checkingEngine: false } : null));
      setCoachBanner({
        tone: 'bad',
        headline: `Not ${played.san}`,
        text: `This line calls for ${expectedSan}. ${nextStep.text}`,
      });
    }
  };

  /** Animates the player's mistake followed by Stockfish's refutation right on the board! */
  const playPunishmentAnimation = () => {
    if (!mistake || !mistake.punishmentUci) return;
    clearPunishment();
    const wrongUci = mistake.playedUci;
    const punUci = mistake.punishmentUci;
    const afterWrong = mistake.fenAfterWrong;

    setShowingPunishment(true);
    setPunishmentFen(afterWrong);
    setPunishmentLast([wrongUci.slice(0, 2), wrongUci.slice(2, 4)]);
    setPunishmentArrow({
      from: punUci.slice(0, 2),
      to: punUci.slice(2, 4),
      color: '#ef4444',
      label: '!',
    });

    punishmentTimerRef.current = window.setTimeout(() => {
      const ch = new Chess(afterWrong);
      const mv = tryMoveUci(ch, punUci);
      if (mv) {
        playMoveSound(mv, mv.san.includes('+') || mv.san.includes('#'));
        setPunishmentFen(ch.fen());
        setPunishmentLast([mv.from, mv.to]);
        setPunishmentArrow({
          from: mv.from,
          to: mv.to,
          color: '#ef4444',
        });
      }
      punishmentTimerRef.current = window.setTimeout(() => {
        clearPunishment();
      }, 1800);
    }, 650);
  };

  // Visual arrows on the board (hint arrow, punishment arrow, or coach explanation arrows).
  const arrows: BoardArrow[] = useMemo(() => {
    if (showingPunishment && punishmentArrow) return [punishmentArrow];
    const out: BoardArrow[] = [];
    if (awaitingUser && showHint && nextStep) {
      out.push({
        from: nextStep.uci.slice(0, 2),
        to: nextStep.uci.slice(2, 4),
        color: '#f59e0b',
        label: '?',
      });
    } else if (showCoachArrows && displayStep && (reviewIdx !== null || lineDone || !awaitingUser)) {
      for (const a of displayStep.arrows) {
        out.push({ from: a.from, to: a.to, color: a.color });
      }
    }
    return out;
  }, [showingPunishment, punishmentArrow, awaitingUser, showHint, nextStep, showCoachArrows, displayStep, reviewIdx, lineDone]);

  // ── Session complete screen ──
  if (finishedSession) {
    const cleanCount = results.filter((r) => r.clean).length;
    const overallAcc = totalAttempts > 0 ? Math.round((totalRight / totalAttempts) * 100) : 100;
    const weakIds = new Set(results.filter((r) => !r.clean).map((r) => r.variationId));
    const weakVariations = variations.filter((v) => weakIds.has(v.id));

    return (
      <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
        <div className="max-w-4xl mx-auto p-4 lg:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <button
              onClick={onExit}
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to Deck
            </button>
            <div>
              <h2 className="text-lg font-extrabold text-white">{deck.name} — Drill Complete!</h2>
              <p className="text-xs text-zinc-400">
                {masteredCount} of {deck.variations.length} variations mastered
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-[#81b64c]/15 to-[#1e1d1a] border border-[#81b64c]/35 p-5">
            <div className="flex flex-wrap items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-[#81b64c]/20 border border-[#81b64c]/40 flex items-center justify-center shrink-0">
                <Trophy className="w-6 h-6 text-[#9ad163]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-base font-extrabold text-white">
                  {cleanCount} clean run{cleanCount === 1 ? '' : 's'} · {overallAcc}% move accuracy
                </div>
                <p className="text-xs text-zinc-300 mt-0.5">
                  Best streak: <span className="font-mono font-bold text-amber-300">{bestStreak} moves</span>.{' '}
                  {masteredCount === deck.variations.length
                    ? 'You have mastered every variation in this opening — time to test it in a full game!'
                    : 'Keep drilling until every variation turns green.'}
                </p>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex justify-between text-xs text-zinc-400 mb-1">
                <span>Opening Mastery</span>
                <span className="font-mono text-[#9ad163] font-bold">
                  {masteredCount}/{deck.variations.length}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#161512] overflow-hidden">
                <div
                  className="h-full bg-[#81b64c] transition-all duration-500"
                  style={{ width: `${Math.round((masteredCount / Math.max(1, deck.variations.length)) * 100)}%` }}
                />
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">Session breakdown</div>
            {results.map((r, i) => (
              <div
                key={`${r.variationId}-${i}`}
                className="rounded-xl bg-[#1e1d1a] border border-white/[0.07] px-3.5 py-2.5 flex items-center gap-3 text-xs"
              >
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-extrabold shrink-0 ${
                    r.clean
                      ? 'bg-[#81b64c]/20 text-[#9ad163]'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {r.clean ? 'Mastered ✓' : `${r.mistakes} slip${r.mistakes === 1 ? '' : 's'}`}
                </span>
                <span className="font-semibold text-zinc-100 truncate flex-1">{r.title}</span>
                <span className="font-mono text-zinc-400 shrink-0">{r.accuracy}%</span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            {weakVariations.length > 0 && (
              <button
                onClick={() => {
                  setQueue(weakVariations);
                  setResults([]);
                  setRequeuedIds(new Set());
                  recordedKeyRef.current = null;
                  startVariationAt(0);
                }}
                className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] flex items-center gap-1.5 cursor-pointer"
              >
                <Target className="w-3.5 h-3.5" /> Retry {weakVariations.length} weak line{weakVariations.length === 1 ? '' : 's'}
              </button>
            )}
            <button
              onClick={() => {
                setQueue([...variations]);
                setResults([]);
                setRequeuedIds(new Set());
                recordedKeyRef.current = null;
                startVariationAt(0);
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#262522] hover:bg-[#33312d] text-zinc-100 flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Run all again
            </button>
            <button
              onClick={onPlayFullGame}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#262522] hover:bg-[#33312d] text-zinc-100 flex items-center gap-1.5 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5" /> Play full game vs Bot
            </button>
            <button
              onClick={onExit}
              className="px-3.5 py-2 rounded-xl text-xs font-bold bg-[#262522] hover:bg-[#33312d] text-zinc-300 cursor-pointer"
            >
              Back to deck
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-[#e8e6e1]">
      <div className="max-w-6xl mx-auto p-4 lg:p-6">
        {/* Top bar */}
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <button
            onClick={onExit}
            className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Deck
          </button>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-extrabold text-white truncate">
              {deck.name} · Move-1 Drill
            </h2>
            <p className="text-xs text-zinc-400 truncate">
              Variation {queueIdx + 1} of {queue.length}
              {!blindMode && currentVar ? ` · ${currentVar.title}` : ' · Blind mode (read the board!)'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className="px-2.5 py-1 rounded-lg bg-[#1e1d1a] border border-white/[0.08] text-xs font-mono font-bold text-amber-300 flex items-center gap-1"
              title="Consecutive correct moves"
            >
              <Flame className="w-3.5 h-3.5 text-amber-400" /> {moveStreak}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-[#1e1d1a] border border-white/[0.08] text-xs font-mono text-[#9ad163] font-bold">
              {masteredCount}/{deck.variations.length} mastered
            </span>
          </div>
        </div>

        {/* Session progress bar */}
        <div className="h-1.5 rounded-full bg-[#24231f] overflow-hidden mb-4">
          <div
            className="h-full bg-[#81b64c] transition-all duration-300"
            style={{ width: `${Math.round(((queueIdx + (lineDone ? 1 : 0)) / Math.max(1, queue.length)) * 100)}%` }}
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] gap-5 items-start">
          {/* Board column */}
          <div className="w-full max-w-[520px] mx-auto lg:mx-0 space-y-2.5">
            <ChessBoardStage
              fen={displayFen}
              orientation={color === 'w' ? 'white' : 'black'}
              theme={boardTheme}
              allowedColor={color}
              lastMove={displayLast}
              onMove={handleMove}
              customArrows={arrows}
              interactive={awaitingUser}
            />

            {/* Step controls (always usable with mouse OR ← → arrow keys!) */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                onClick={() => {
                  clearPunishment();
                  setReviewIdx(0);
                }}
                disabled={plyIdx === 0 || displayIdx === 0}
                title="Start (Home)"
                aria-label="Go to start"
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <ChevronsLeft className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  clearPunishment();
                  setReviewIdx(Math.max(0, displayIdx - 1));
                }}
                disabled={displayIdx === 0}
                title="Previous move (←)"
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" /> Back
              </button>
              <button
                onClick={() => {
                  clearPunishment();
                  if (reviewIdx === null) return;
                  const next = reviewIdx + 1;
                  setReviewIdx(next >= plyIdx ? null : next);
                }}
                disabled={reviewIdx === null}
                title="Next move (→)"
                aria-label="Next move"
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  clearPunishment();
                  setReviewIdx(null);
                }}
                disabled={reviewIdx === null}
                title="Return to live move (End)"
                aria-label="Return to live move"
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-40"
              >
                <ChevronsRight className="w-4 h-4" />
              </button>

              {awaitingUser && (
                <button
                  onClick={() => {
                    if (!showHint) {
                      setShowHint(true);
                      setLineHints((n) => n + 1);
                      setHadSlipOnThisPly(true);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-amber-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Lightbulb className="w-3.5 h-3.5" /> Hint
                </button>
              )}

              <button
                onClick={() => startVariationAt(queueIdx)}
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-zinc-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" /> Restart line
              </button>

              {reviewIdx !== null && (
                <button
                  onClick={() => setReviewIdx(null)}
                  className="ml-auto px-2.5 py-1.5 rounded-lg bg-[#81b64c] text-[#161512] text-xs font-bold cursor-pointer"
                >
                  Resume move
                </button>
              )}
            </div>
            <p className="text-[11px] text-zinc-500">
              Tip: press <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">←</kbd>{' '}
              <kbd className="px-1 py-0.5 rounded bg-[#262522] text-zinc-300 font-mono">→</kbd> anytime to inspect earlier moves.
            </p>
          </div>

          {/* Coach & Variation Side Panel */}
          <div className="space-y-3 min-w-0">
            {/* Toggles row */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                onClick={() => setBlindMode((v) => !v)}
                className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer border ${
                  blindMode
                    ? 'bg-sky-500/15 border-sky-500/35 text-sky-200'
                    : 'bg-[#1e1d1a] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
                title="Hide variation names so you practice reacting purely to the board"
              >
                {blindMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {blindMode ? 'Blind mode: ON' : 'Hide line names'}
              </button>
              <button
                onClick={() => setShowCoachArrows((v) => !v)}
                className={`px-2.5 py-1 rounded-lg font-bold flex items-center gap-1.5 cursor-pointer border ${
                  showCoachArrows
                    ? 'bg-[#81b64c]/15 border-[#81b64c]/35 text-[#9ad163]'
                    : 'bg-[#1e1d1a] border-white/[0.08] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" /> Coach arrows: {showCoachArrows ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Coach Card */}
            <div
              className={`rounded-2xl border p-4 space-y-2.5 ${
                lineDone
                  ? lineMistakes === 0 && lineHints === 0
                    ? 'bg-emerald-500/10 border-emerald-500/35'
                    : 'bg-amber-500/10 border-amber-500/35'
                  : coachBanner?.tone === 'bad'
                  ? 'bg-rose-500/10 border-rose-500/35'
                  : coachBanner?.tone === 'good'
                  ? 'bg-emerald-500/10 border-emerald-500/30'
                  : 'bg-[#1e1d1a] border-white/[0.08]'
              }`}
            >
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-[#81b64c]/20 border border-[#81b64c]/35 flex items-center justify-center shrink-0">
                  <Bot className="w-4 h-4 text-[#9ad163]" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Opening Coach</div>
                  <div className="text-sm font-extrabold text-white truncate">
                    {reviewIdx !== null
                      ? displayStep
                        ? `Reviewing ${Math.ceil(displayStep.ply / 2)}.${displayStep.color === 'b' ? '..' : ''}${displayStep.san}`
                        : 'Starting position'
                      : lineDone
                      ? lineMistakes === 0 && lineHints === 0
                        ? 'Variation Mastered!'
                        : 'Variation Complete — Re-queued for a clean run'
                      : coachBanner?.headline ?? `Your move as ${sideName(color)}`}
                  </div>
                </div>
                {lineDone && lineMistakes === 0 && lineHints === 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#81b64c] text-[#161512] text-[11px] font-extrabold flex items-center gap-1">
                    <Check className="w-3 h-3" /> Clean
                  </span>
                )}
              </div>

              <p className="text-xs text-zinc-200 leading-relaxed">
                {reviewIdx !== null
                  ? displayStep?.text || 'Use → to step forward or click Resume move to continue drilling.'
                  : lineDone
                  ? currentVar?.subtitle
                  : coachBanner?.text || 'Drag your piece on the board to play the opening from Move 1.'}
              </p>

              {!lineDone && reviewIdx === null && coachBanner?.move && <ConsequenceList {...coachBanner.move} />}

              {/* Punishment replay & Hint controls when the user makes a mistake */}
              {mistake && !lineDone && reviewIdx === null && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {mistake.punishmentUci && !mistake.isSoundAlt && (
                    <button
                      onClick={playPunishmentAnimation}
                      disabled={showingPunishment}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {showingPunishment
                        ? 'Showing punishment…'
                        : `Show punishment (${mistake.punishmentSan})`}
                    </button>
                  )}
                  <button
                    onClick={() => {
                      if (!showHint) {
                        setShowHint(true);
                        setLineHints((n) => n + 1);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-amber-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Lightbulb className="w-3.5 h-3.5" /> Show move ({mistake.expectedSan})
                  </button>
                </div>
              )}

              {/* Next Variation CTA when line is finished */}
              {lineDone && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    onClick={advanceToNextVariation}
                    className="px-3.5 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
                  >
                    {queueIdx + 1 < queue.length ? 'Next variation' : 'See session results'}
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => startVariationAt(queueIdx)}
                    className="px-3 py-2 rounded-xl bg-[#262522] hover:bg-[#33312d] text-zinc-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Drill this line again
                  </button>
                  <span className="text-[11px] text-zinc-400">or press Enter</span>
                </div>
              )}
            </div>

            {/* Played moves strip (clickable to inspect any earlier move!) */}
            <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Moves so far ({plyIdx}/{steps.length})
                </span>
                {currentVar && !blindMode && (
                  <span className="text-[11px] font-bold text-[#9ad163]">{currentVar.tag}</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {steps.map((s, i) => {
                  const revealed = i < plyIdx;
                  const active = i === displayIdx - 1;
                  if (!revealed) {
                    return (
                      <span
                        key={i}
                        className="px-1.5 py-0.5 rounded text-xs font-mono text-zinc-600 bg-[#161512]/60"
                      >
                        {s.color === 'w' && `${Math.ceil(s.ply / 2)}.`}
                        {s.mine ? '?' : '…'}
                      </span>
                    );
                  }
                  return (
                    <button
                      key={i}
                      onClick={() => {
                        clearPunishment();
                        setReviewIdx(i + 1 === plyIdx ? null : i + 1);
                      }}
                      className={`px-1.5 py-0.5 rounded text-xs font-mono cursor-pointer transition ${
                        active
                          ? 'bg-[#81b64c] text-[#161512] font-bold'
                          : 'text-zinc-200 hover:bg-white/10'
                      }`}
                    >
                      {s.color === 'w' && <span className="opacity-60 mr-0.5">{Math.ceil(s.ply / 2)}.</span>}
                      {s.san}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Variation Queue Tracker */}
            <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-3.5 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                Variations in this session
              </div>
              <div className="space-y-1 max-h-52 overflow-y-auto pr-1">
                {queue.map((v, i) => {
                  const isCurrent = i === queueIdx;
                  const doneRun = results[i];
                  return (
                    <button
                      key={`${v.id}-${i}`}
                      onClick={() => startVariationAt(i)}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-2 cursor-pointer transition ${
                        isCurrent
                          ? 'bg-[#2c2a26] text-white ring-1 ring-[#81b64c]/50'
                          : 'text-zinc-400 hover:bg-white/[0.04] hover:text-zinc-200'
                      }`}
                    >
                      <span className="w-4 h-4 rounded-full flex items-center justify-center shrink-0">
                        {doneRun ? (
                          doneRun.clean ? (
                            <Check className="w-3.5 h-3.5 text-[#9ad163]" />
                          ) : (
                            <X className="w-3.5 h-3.5 text-amber-400" />
                          )
                        ) : isCurrent ? (
                          <span className="w-2 h-2 rounded-full bg-[#81b64c]" />
                        ) : (
                          <span className="w-1.5 h-1.5 rounded-full bg-zinc-600" />
                        )}
                      </span>
                      <span className="truncate flex-1">
                        {blindMode && !doneRun && i >= queueIdx ? `Variation ${i + 1}` : v.title}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
