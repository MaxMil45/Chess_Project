import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  Flame,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Lightbulb,
  RotateCcw,
  Play,
  Swords,
} from 'lucide-react';
import { db, logDailyActivity } from '../../db/database';
import type { MistakeTag, NemesisCard } from '../../types/chess';
import { TAG_LABEL } from '../review/gameStats';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { playMoveSound, tryMove, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import {
  formatDueRelative,
  scheduleNextReview,
  type ReviewGrade,
} from '../../analysis/spacedRepetition';

interface NemesisViewProps {
  onNemesisUpdated: () => void;
  initialFilter?: { tag: MistakeTag | null; nonce: number } | null;
  onJumpToSituation?: (drillId: string) => void;
}

export const NemesisView: React.FC<NemesisViewProps> = ({
  onNemesisUpdated,
  initialFilter,
  onJumpToSituation,
}) => {
  const { boardTheme } = useAppStore();
  const [cards, setCards] = useState<NemesisCard[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [fen, setFen] = useState<string>('');
  const [lastMove, setLastMove] = useState<[string, string] | null>(null);
  const [solved, setSolved] = useState(false);
  const [failedAttempt, setFailedAttempt] = useState(false);
  const [checking, setChecking] = useState(false);
  const [stepCount, setStepCount] = useState(0); // 0 = first move, 1 = follow-up move
  const [expectedUci, setExpectedUci] = useState<string>('');
  const [hintArrow, setHintArrow] = useState<BoardArrow | null>(null);
  const [message, setMessage] = useState<string>('');
  const [filter, setFilter] = useState<MistakeTag | null>(null);

  // Refutation replay animation state
  const [replaying, setReplaying] = useState<{
    fen: string;
    last: [string, string] | null;
    sans: string[];
  } | null>(null);
  const replayTimerRef = useRef<number | null>(null);
  const tokenRef = useRef(0);

  const stopReplay = useCallback(() => {
    if (replayTimerRef.current) {
      window.clearTimeout(replayTimerRef.current);
      replayTimerRef.current = null;
    }
    setReplaying(null);
  }, []);

  useEffect(() => () => stopReplay(), [stopReplay]);

  useEffect(() => {
    if (initialFilter) {
      setFilter(initialFilter.tag);
    }
  }, [initialFilter]);

  const loadCards = useCallback(async () => {
    const all = await db.nemesisCards.orderBy('dueAt').toArray();
    setCards(all);
    if (all.length > 0 && (!selectedId || !all.some((c) => c.id === selectedId))) {
      setSelectedId(all[0].id);
    } else if (all.length === 0) {
      setSelectedId(null);
    }
    onNemesisUpdated();
  }, [selectedId, onNemesisUpdated]);

  useEffect(() => {
    loadCards();
  }, [loadCards]);

  const tagsPresent = Array.from(new Set(cards.flatMap((c) => c.tags ?? []))).filter(
    (t) => t !== 'positional'
  ) as MistakeTag[];
  const visible = filter ? cards.filter((c) => c.tags?.includes(filter)) : cards;
  useEffect(() => {
    if (filter && !cards.some((c) => c.tags?.includes(filter))) setFilter(null);
  }, [cards, filter]);
  const activeCard = visible.find((c) => c.id === selectedId) || visible[0] || null;

  const resetCard = useCallback(
    (card: NemesisCard) => {
      tokenRef.current += 1;
      stopReplay();
      setFen(card.fen);
      setLastMove(null);
      setSolved(false);
      setFailedAttempt(false);
      setChecking(false);
      setStepCount(0);
      setExpectedUci(card.bestMoveUci);
      setHintArrow(null);
      setMessage(
        `Earlier in "${card.sourceTitle}", you played ${card.yourBadMoveSan} (-${card.winProbDrop}% win chance). Find the stronger move!`
      );
    },
    [stopReplay]
  );

  useEffect(() => {
    if (activeCard) resetCard(activeCard);
  }, [activeCard, resetCard]);

  /** Plays out your bad move + opponent's punishment line so you see WHY it lost. */
  const handleWatchRefutation = async () => {
    if (!activeCard) return;
    stopReplay();
    const myTok = ++tokenRef.current;

    // Resolve bad move UCI if older card only stored SAN
    let badUci = activeCard.yourBadMoveUci;
    if (!badUci) {
      try {
        const ch = new Chess(activeCard.fen);
        const m = ch.move(activeCard.yourBadMoveSan);
        if (m) badUci = `${m.from}${m.to}${m.promotion ?? ''}`;
      } catch {
        /* ignore */
      }
    }
    if (!badUci) return;

    const afterBad = new Chess(activeCard.fen);
    const badMv = tryMoveUci(afterBad, badUci);
    if (!badMv) return;

    let replyLine = activeCard.replyPv ?? [];
    if (replyLine.length === 0) {
      setChecking(true);
      const res = await stockfishEngine.analyze({ fen: afterBad.fen(), depth: 11, multipv: 1 });
      if (myTok !== tokenRef.current) return;
      setChecking(false);
      replyLine = res.lines[0]?.pv.slice(0, 4) ?? [];
    }

    const seq = [badUci, ...replyLine.slice(0, 4)];
    const frames: { fen: string; last: [string, string] | null; sans: string[] }[] = [];
    const ch = new Chess(activeCard.fen);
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
      if (myTok !== tokenRef.current) return;
      const fr = frames[idx];
      soundFX.playMove();
      setReplaying(fr);
      idx++;
      if (idx < frames.length) {
        replayTimerRef.current = window.setTimeout(tick, 900);
      } else {
        replayTimerRef.current = null;
      }
    };
    tick();
  };

  const handleSparPosition = async () => {
    if (!activeCard || !onJumpToSituation) return;
    const newId = `nem-spar-${Date.now()}`;
    await db.customSituations.put({
      id: newId,
      title: `Nemesis Spar: ${activeCard.sourceTitle}`,
      category: 'Custom',
      difficulty: 2,
      fen: activeCard.fen,
      playerColor: activeCard.playerColor,
      goal: 'win',
      structureTag: 'Nemesis Blunder Replay',
      description: `Earlier you played ${activeCard.yourBadMoveSan} here. Play out the position against Stockfish 19 and prove you can handle it cleanly!`,
      planPoints: [
        `Start with ${activeCard.bestMoveSan} or an equally strong move.`,
        activeCard.why ?? 'Keep your pieces protected and convert your advantage.',
      ],
    });
    onJumpToSituation(newId);
  };

  const finishSolved = (card: NemesisCard, notePrefix: string) => {
    soundFX.playSuccess();
    setSolved(true);
    setHintArrow(null);
    setMessage(
      `${notePrefix}${card.why ? ` Why it matters: ${card.why}` : ''} Grade your recall below to schedule your next spaced review.`
    );
  };

  const handleMove = async (from: string, to: string, promotion?: string) => {
    if (!activeCard || solved || checking || replaying) return;
    const fenBefore = fen || activeCard.fen;
    const chess = new Chess(fenBefore);
    const mv = tryMove(chess, from, to, promotion);
    if (!mv) return;
    const uci = `${mv.from}${mv.to}${mv.promotion ?? ''}`;
    const fenAfter = chess.fen();

    const myTok = ++tokenRef.current;

    // 1. Check if move matches exact expected best move OR is Stockfish-verified equivalent (<= 3.5% win% drop)!
    let accepted = uci === expectedUci || chess.isCheckmate();
    let altNote = '';

    if (!accepted) {
      setChecking(true);
      try {
        const [pre, post] = await Promise.all([
          stockfishEngine.analyze({ fen: fenBefore, depth: 11, multipv: 1 }),
          stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 1 }),
        ]);
        if (myTok !== tokenRef.current) return;
        const sBefore = pre.lines[0]?.score;
        const sAfter = post.lines[0]?.score;
        if (sBefore && sAfter) {
          const wBefore = evalToPlayerWinPercent(sBefore, activeCard.playerColor);
          const wAfter = evalToPlayerWinPercent(sAfter, activeCard.playerColor);
          if (wBefore - wAfter <= 3.5) {
            accepted = true;
            const topSan = uciToSan(fenBefore, expectedUci);
            altNote = `${mv.san} works cleanly too! (Engine #1 was ${topSan}.)`;
          }
        }
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
    }

    if (!accepted) {
      soundFX.playError();
      setFailedAttempt(true);
      const bestSanNow = uciToSan(fenBefore, expectedUci);
      setMessage(
        `${mv.san} isn’t strong enough here. Hint: look for a ${bestSanNow[0] === bestSanNow[0].toUpperCase() ? 'piece' : 'pawn'} move starting with ${bestSanNow[0]}… or click Show Best Move.`
      );
      return;
    }

    // Move is accepted!
    playMoveSound(mv, chess.inCheck());
    setFen(fenAfter);
    setLastMove([mv.from, mv.to]);
    setHintArrow(null);

    if (chess.isGameOver()) {
      finishSolved(activeCard, altNote || `Nailed it! ${mv.san} finishes the position.`);
      return;
    }

    // Multi-move follow-up on step 0 if there is a forcing tactical continuation!
    if (stepCount === 0) {
      setChecking(true);
      const replyRes = await stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 2 });
      if (myTok !== tokenRef.current) return;
      const oppUci = replyRes.bestMove;
      if (oppUci) {
        const ch2 = new Chess(fenAfter);
        const oppMv = tryMoveUci(ch2, oppUci);
        if (oppMv && !ch2.isGameOver()) {
          const followRes = await stockfishEngine.analyze({ fen: ch2.fen(), depth: 11, multipv: 2 });
          if (myTok !== tokenRef.current) return;
          setChecking(false);
          // Only require a 2nd move if the follow-up is sharp (>= 12% win gap between PV1 and PV2)
          const l1 = followRes.lines[0];
          const l2 = followRes.lines[1];
          const gap =
            l1 && l2
              ? evalToPlayerWinPercent(l1.score, activeCard.playerColor) -
                evalToPlayerWinPercent(l2.score, activeCard.playerColor)
              : 0;
          if (l1 && gap >= 12) {
            playMoveSound(oppMv, ch2.inCheck());
            setFen(ch2.fen());
            setLastMove([oppMv.from, oppMv.to]);
            setStepCount(1);
            setExpectedUci(l1.uciMove);
            setMessage(
              `${altNote || `Good find (${mv.san})!`} Opponent replied ${oppMv.san} — now finish the tactic!`
            );
            return;
          }
        }
      }
      setChecking(false);
    }

    finishSolved(
      activeCard,
      altNote || `Nailed it! ${stepCount > 0 ? 'You nailed the full tactical sequence!' : `${activeCard.bestMoveSan} is Stockfish 19’s best move.`}`
    );
  };

  const handleGrade = async (grade: ReviewGrade) => {
    if (!activeCard) return;
    const nextSrs = scheduleNextReview(
      {
        intervalDays: activeCard.intervalDays,
        easeFactor: activeCard.easeFactor,
        reps: activeCard.reps,
        lapses: activeCard.lapses,
      },
      grade
    );
    await db.nemesisCards.put({ ...activeCard, ...nextSrs });
    await logDailyActivity(1);
    await loadCards();
  };

  const handleDeleteCard = async (id: string) => {
    await db.nemesisCards.delete(id);
    await loadCards();
  };

  if (!activeCard) {
    return (
      <div className="h-full flex items-center justify-center p-8 bg-[#161512]">
        <div className="max-w-md text-center p-8 rounded-2xl bg-[#1e1d1a] border border-white/[0.07]">
          <div className="w-14 h-14 mx-auto mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center">
            <Flame className="w-7 h-7 text-rose-400" />
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Your Nemesis Deck is Clean!</h2>
          <p className="text-xs text-zinc-400 leading-relaxed">
            Whenever you drop more than 12% win probability during <strong>Game Review</strong>,{' '}
            <strong>Situations</strong>, <strong>Pawn Races</strong>, or <strong>Openings</strong>,
            KnightForge automatically captures that exact position here and schedules spaced-repetition
            reviews so you never repeat the same blunder twice.
          </p>
        </div>
      </div>
    );
  }

  const displayFen = replaying?.fen ?? (fen || activeCard.fen);
  const displayLast = replaying ? replaying.last : lastMove;

  return (
    <div className="h-full flex overflow-hidden">
      {/* Left Queue */}
      <div className="w-[280px] shrink-0 bg-[#1d1c19] border-r border-white/[0.07] flex flex-col">
        <div className="p-3.5 border-b border-white/[0.07]">
          <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
            <Flame className="w-4 h-4 text-rose-400" /> Nemesis Deck ({cards.length})
          </h2>
          <p className="text-[11px] text-zinc-400">Your personal auto-captured blind spots</p>
        </div>

        {tagsPresent.length > 0 && (
          <div className="flex flex-wrap gap-1 px-2 pt-2">
            {[null, ...tagsPresent].map((t) => (
              <button
                key={t ?? 'all'}
                onClick={() => setFilter(t)}
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold cursor-pointer ${
                  filter === t
                    ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/50'
                    : 'bg-[#2a2925] text-zinc-400'
                }`}
              >
                {t ? TAG_LABEL[t] : 'All'}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {visible.map((c) => {
            const active = c.id === activeCard.id;
            const due = c.dueAt <= Date.now();
            return (
              <div
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`p-2.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? 'bg-[#2a2925] border-rose-500/50'
                    : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100 leading-snug">
                    {c.sourceTitle}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteCard(c.id);
                    }}
                    className="text-zinc-500 hover:text-rose-400 cursor-pointer"
                    title="Remove card"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[10px]">
                  <span className="text-rose-400 font-mono">
                    Played {c.yourBadMoveSan} (-{c.winProbDrop}%)
                  </span>
                  <span className={due ? 'text-amber-400 font-bold' : 'text-zinc-500'}>
                    {formatDueRelative(c.dueAt)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Center Board */}
      <div className="flex-1 flex flex-col items-center justify-center p-4 bg-[#161512]">
        <div className="w-full max-w-[min(74vh,620px)] space-y-2.5">
          {replaying && (
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-bold text-rose-300 shrink-0">Why {activeCard.yourBadMoveSan} lost:</span>
                <span className="font-mono text-zinc-100 truncate">{replaying.sans.join(' ')}</span>
              </div>
              <button
                onClick={stopReplay}
                className="px-2 py-0.5 rounded bg-[#2c2a26] hover:bg-[#383631] text-white text-[10px] font-bold cursor-pointer shrink-0"
              >
                Back to puzzle
              </button>
            </div>
          )}

          <ChessBoardStage
            fen={displayFen}
            orientation={activeCard.playerColor === 'w' ? 'white' : 'black'}
            theme={boardTheme}
            interactive={!solved && !checking && !replaying}
            allowedColor={activeCard.playerColor}
            lastMove={displayLast}
            onMove={handleMove}
            customArrows={hintArrow ? [hintArrow] : []}
          />
        </div>
      </div>

      {/* Right Spaced Repetition Grader */}
      <div className="w-[345px] shrink-0 bg-[#1e1d1a] border-l border-white/[0.07] flex flex-col p-4 gap-3.5 overflow-y-auto">
        <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-rose-400 mb-1">
            <span>
              Blunder Replay • {activeCard.sourceModule === 'review' ? 'game review' : activeCard.sourceModule}
            </span>
            {checking && <span className="text-sky-400 animate-pulse">Checking…</span>}
          </div>
          <div className="text-sm font-bold text-white mb-2">{activeCard.sourceTitle}</div>
          <p className="text-xs text-zinc-300 leading-relaxed">{message}</p>
        </div>

        {solved ? (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-3">
            <div className="flex items-center gap-2 text-emerald-300 font-bold text-xs">
              <CheckCircle2 className="w-4 h-4" />
              Schedule Next Review (SM-2)
            </div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { g: 'again', label: 'Again (15m)', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
                  { g: 'hard', label: 'Hard', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
                  { g: 'good', label: 'Good', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
                  { g: 'easy', label: 'Easy', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
                ] as const
              ).map((btn) => (
                <button
                  key={btn.g}
                  onClick={() => handleGrade(btn.g)}
                  className={`py-2.5 rounded-lg border text-xs font-bold transition cursor-pointer hover:brightness-110 ${btn.cls}`}
                >
                  {btn.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {failedAttempt && (
              <div className="p-3 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Avoid {activeCard.yourBadMoveSan} — any equally strong winning move is accepted!</span>
              </div>
            )}
            <button
              onClick={() => {
                const target = expectedUci || activeCard.bestMoveUci;
                const san = uciToSan(fen || activeCard.fen, target);
                setHintArrow({
                  from: target.slice(0, 2),
                  to: target.slice(2, 4),
                  color: '#81b64c',
                  label: '★',
                });
                if (activeCard.why) setMessage(`${san} was best. ${activeCard.why}`);
              }}
              className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lightbulb className="w-4 h-4 text-amber-400" /> Show Best Move (
              {uciToSan(fen || activeCard.fen, expectedUci || activeCard.bestMoveUci)})
            </button>
          </div>
        )}

        {/* Always-available learning actions */}
        <div className="space-y-2 pt-2 border-t border-white/[0.06]">
          <button
            onClick={() => void handleWatchRefutation()}
            className="w-full py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Watch Why {activeCard.yourBadMoveSan} Lost
          </button>
          {onJumpToSituation && (
            <button
              onClick={() => void handleSparPosition()}
              className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5 text-[#81b64c]" /> Play Out vs Stockfish
            </button>
          )}
          <button
            onClick={() => resetCard(activeCard)}
            className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-400 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset Board
          </button>
        </div>
      </div>
    </div>
  );
};
