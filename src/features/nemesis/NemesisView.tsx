import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import {
  ArrowRight,
  BookmarkCheck,
  CheckCircle2,
  FileSearch,
  Trash2,
  Lightbulb,
  RotateCcw,
  Play,
  Swords,
} from 'lucide-react';
import { db, logDailyActivity } from '../../db/database';
import type { MistakeTag, NemesisCard } from '../../types/chess';
import { TAG_LABEL } from '../review/gameStats';
import { describeRefutation, nextTimeTip } from '../../analysis/mistakeCoach';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import type { MoveToExplain } from '../../analysis/consequences';
import { MistakeNote } from '../../components/training/MistakeNote';
import { createPlayOut } from '../situations/playOut';
import { isDue, nextDueCard, nextReviewAt } from './session';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { MobileTopBar, ResponsiveSidebar } from '../../components/layout/MobileDrawer';
import { playMoveSound, tryMove, tryMoveUci, uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import {
  formatDueRelative,
  scheduleNextReview, relearnTomorrow,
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
  const { boardTheme, setActiveTab } = useAppStore();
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
  const [wrongSan, setWrongSan] = useState<string | null>(null);
  const [wrongWhy, setWrongWhy] = useState<string | null>(null);
  const [wrongMove, setWrongMove] = useState<MoveToExplain | null>(null);
  // Once the due cards are finished: a summary, unless the player asks to practise ahead.
  const [finished, setFinished] = useState(false);
  const [session, setSession] = useState({ done: 0, clean: 0 });
  const [grading, setGrading] = useState(false);
  const [filter, setFilter] = useState<MistakeTag | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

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

  useEffect(
    () => () => {
      stopReplay();
      tokenRef.current += 1;
      stockfishEngine.stop();
    },
    [stopReplay]
  );

  useEffect(() => {
    if (initialFilter) {
      setFilter(initialFilter.tag);
      if (initialFilter.tag) setFinished(false);
    }
  }, [initialFilter]);

  const loadCards = useCallback(async () => {
    const all = await db.nemesisCards.orderBy('dueAt').toArray();
    setCards(all);
    setSelectedId((cur) => {
      if (all.length === 0) return null;
      return cur && all.some((c) => c.id === cur) ? cur : all[0].id;
    });
    onNemesisUpdated();
    return all;
  }, [onNemesisUpdated]);

  useEffect(() => {
    void loadCards().then((all) => setFinished(all.length > 0 && !all.some((c) => isDue(c))));
  }, [loadCards]);

  const tagsPresent = Array.from(new Set(cards.flatMap((c) => c.tags ?? []))) as MistakeTag[];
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
      setWrongSan(null);
      setMessage(
        card.yourBadMoveSan === 'missed'
          ? 'You missed this one before. Find the best move.'
          : `Last time you played ${card.yourBadMoveSan}. Find a stronger move.`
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
      try {
        const res = await stockfishEngine.analyze({ fen: afterBad.fen(), depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        replyLine = res.lines[0]?.pv.slice(0, 4) ?? [];
      } catch {
        if (myTok !== tokenRef.current) return;
        setMessage('Stockfish is not available right now, so only the move itself can be shown.');
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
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
    if (!activeCard || !onJumpToSituation || checking) return;
    stopReplay();
    const myTok = ++tokenRef.current;
    setChecking(true);
    const missedBefore = activeCard.yourBadMoveSan === 'missed';
    try {
      const newId = await createPlayOut('nem-spar', {
        title: `Play it out: ${activeCard.sourceTitle}`,
        fen: activeCard.fen,
        playerColor: activeCard.playerColor,
        structureTag: 'From My Mistakes',
        description: missedBefore
          ? 'You missed the best move here before. Play the position out against Stockfish.'
          : `Earlier you played ${activeCard.yourBadMoveSan} here. Play the position out against Stockfish.`,
        planPoints: [
          `Start with ${activeCard.bestMoveSan} or an equally strong move.`,
          activeCard.why ?? 'Keep your pieces protected and look for your opponent’s threats.',
        ],
      });
      if (myTok === tokenRef.current) onJumpToSituation(newId);
    } finally {
      if (myTok === tokenRef.current) setChecking(false);
    }
  };

  const finishSolved = (card: NemesisCard, notePrefix: string) => {
    soundFX.playSuccess();
    setSolved(true);
    setHintArrow(null);
    setMessage(notePrefix);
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
    let refutation: string | null = null;
    let replyPv: string[] = [];

    if (!accepted) {
      setChecking(true);
      try {
        const pre = await stockfishEngine.analyze({ fen: fenBefore, depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        const post = await stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 1 });
        if (myTok !== tokenRef.current) return;
        const sBefore = pre.lines[0]?.score;
        const sAfter = post.lines[0]?.score;
        replyPv = post.lines[0]?.pv ?? [];
        refutation = describeRefutation(fenBefore, uci, replyPv, sAfter);
        if (sBefore && sAfter) {
          const wBefore = evalToPlayerWinPercent(sBefore, activeCard.playerColor);
          const wAfter = evalToPlayerWinPercent(sAfter, activeCard.playerColor);
          if (wBefore - wAfter <= 3.5) {
            accepted = true;
            const topSan = uciToSan(fenBefore, expectedUci);
            altNote = `${mv.san} works cleanly too! (Engine #1 was ${topSan}.)`;
          }
        }
      } catch {
        if (myTok !== tokenRef.current) return;
        setMessage('Stockfish could not evaluate that move right now. Try again or choose Show answer.');
        return;
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
    }

    if (!accepted) {
      soundFX.playError();
      setFailedAttempt(true);
      setWrongSan(mv.san);
      setWrongWhy(refutation);
      setWrongMove({ fen: fenBefore, playedUci: uci, replyPv });
      setMessage('Not that one. Have another look, or show the answer.');
      return;
    }

    // Move is accepted!
    playMoveSound(mv, chess.inCheck());
    setFen(fenAfter);
    setLastMove([mv.from, mv.to]);
    setHintArrow(null);
    setWrongSan(null);

    if (chess.isGameOver()) {
      finishSolved(activeCard, altNote || `${mv.san} finishes it.`);
      return;
    }

    // Multi-move follow-up on step 0 if there is a forcing tactical continuation!
    if (stepCount === 0) {
      setChecking(true);
      try {
        const replyRes = await stockfishEngine.analyze({ fen: fenAfter, depth: 11, multipv: 2 });
        if (myTok !== tokenRef.current) return;
        const oppUci = replyRes.bestMove;
        if (oppUci) {
          const ch2 = new Chess(fenAfter);
          const oppMv = tryMoveUci(ch2, oppUci);
          if (oppMv && !ch2.isGameOver()) {
            const followRes = await stockfishEngine.analyze({ fen: ch2.fen(), depth: 11, multipv: 2 });
            if (myTok !== tokenRef.current) return;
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
                `${altNote || `Good find (${mv.san})!`} Your opponent answers ${oppMv.san}. Now finish it.`
              );
              return;
            }
          }
        }
      } catch {
        // Accept solved first move if follow-up check fails
      } finally {
        if (myTok === tokenRef.current) setChecking(false);
      }
    }

    finishSolved(
      activeCard,
      altNote || (stepCount > 0 ? 'You found the whole sequence.' : `${mv.san} is the best move.`)
    );
  };

  const schedule = (card: NemesisCard, grade: ReviewGrade | 'tomorrow', now = Date.now()) =>
    grade === 'tomorrow' ? relearnTomorrow(card, now) : scheduleNextReview(card, grade, now);

  const handleGrade = async (grade: ReviewGrade | 'tomorrow') => {
    if (!activeCard || grading) return;
    setGrading(true);
    try {
      const now = Date.now();
      await db.nemesisCards.put({
        ...activeCard,
        ...schedule(activeCard, grade, now),
        firstTrainedAt: activeCard.firstTrainedAt ?? now,
        lastTrainedAt: now,
      });
      await logDailyActivity(1);
      setSession((prev) => ({ done: prev.done + 1, clean: prev.clean + (failedAttempt ? 0 : 1) }));
      const all = await loadCards();
      const next = nextDueCard(all, activeCard.id, filter);
      if (next) setSelectedId(next.id);
      else setFinished(true);
    } finally {
      setGrading(false);
    }
  };

  /** Practise a card before it is due. */
  const practiseAhead = () => {
    const first = visible.find((c) => c.id !== selectedId) ?? visible[0];
    if (first) setSelectedId(first.id);
    setFinished(false);
  };

  const handleDeleteCard = async (id: string) => {
    await db.nemesisCards.delete(id);
    await loadCards();
  };

  if (!activeCard) {
    return (
      <div className="h-full overflow-y-auto flex items-center justify-center p-5 bg-[#161512]">
        <div className="max-w-md space-y-4">
          <BookmarkCheck className="w-9 h-9 text-[#81b64c]" aria-hidden="true" />
          <h2 className="text-xl font-extrabold text-white">No mistakes to practise yet</h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            When you miss a puzzle, slip in a drill, or review one of your games, the position is saved here. It comes
            back after a day, then a few days, then weeks, until you stop making the mistake.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setActiveTab('review')}
              className="px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-sm font-extrabold flex items-center gap-2 cursor-pointer"
            >
              <FileSearch className="w-4 h-4" /> Review a game
            </button>
            <button
              onClick={() => setActiveTab('tactics')}
              className="px-4 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-sm font-bold cursor-pointer"
            >
              Solve puzzles
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (finished) {
    const nextAt = nextReviewAt(cards);
    return (
      <div className="h-full overflow-y-auto flex items-center justify-center p-5 bg-[#161512]">
        <div className="max-w-md w-full space-y-4" role="status">
          <CheckCircle2 className="w-9 h-9 text-[#81b64c]" aria-hidden="true" />
          <h2 className="text-xl font-extrabold text-white">
            {session.done > 0 ? `Done. ${session.done} mistake${session.done === 1 ? '' : 's'} practised` : 'Nothing due right now'}
          </h2>
          <p className="text-sm text-zinc-300 leading-relaxed">
            {session.done > 0 && `You found ${session.clean} of ${session.done} without help. `}
            {nextAt
              ? `The next one comes back ${formatDueRelative(nextAt)}. Waiting is what makes it stick.`
              : 'Everything is scheduled.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setActiveTab('dashboard')}
              className="px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-sm font-extrabold flex items-center gap-2 cursor-pointer"
            >
              What’s next today <ArrowRight className="w-4 h-4" />
            </button>
            <button
              onClick={practiseAhead}
              className="px-4 py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-sm font-bold cursor-pointer"
            >
              Practise ahead ({cards.length} saved)
            </button>
          </div>
        </div>
      </div>
    );
  }

  const dueLeft = visible.filter((c) => isDue(c)).length;
  const missedBefore = activeCard.yourBadMoveSan === 'missed';

  const displayFen = replaying?.fen ?? (fen || activeCard.fen);
  const displayLast = replaying ? replaying.last : lastMove;

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden relative">
      <MobileTopBar
        buttonLabel={`All (${cards.length})`}
        title={dueLeft > 0 ? `${dueLeft} due` : 'Practising ahead'}
        subtitle={activeCard.sourceTitle}
        onOpen={() => setDrawerOpen(true)}
      />

      {/* Left Queue */}
      <ResponsiveSidebar
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={`My mistakes (${cards.length})`}
        desktopWidthClass="lg:w-[280px]"
      >
        <div className="p-3.5 border-b border-white/[0.07]">
          <h2 className="hidden lg:flex text-sm font-bold text-white items-center gap-1.5">
            <BookmarkCheck className="w-4 h-4 text-[#81b64c]" /> My mistakes ({cards.length})
          </h2>
          <p className="text-xs text-zinc-400">{dueLeft > 0 ? `${dueLeft} due now` : 'Nothing due right now'}</p>
        </div>

        {tagsPresent.length > 0 && (
          <div className="flex flex-wrap gap-1 px-2 pt-2">
            {[null, ...tagsPresent].map((t) => (
              <button
                key={t ?? 'all'}
                onClick={() => setFilter(t)}
                className={`px-2 py-0.5 rounded-full text-[11px] font-bold cursor-pointer ${
                  filter === t
                    ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50'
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
                className={`flex items-start gap-1.5 p-2 rounded-xl border transition ${
                  active
                    ? 'bg-[#2a2925] border-[#81b64c]/60'
                    : 'bg-[#21201d] border-white/[0.04] hover:bg-[#262522]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    setDrawerOpen(false);
                  }}
                  className="flex-1 min-w-0 text-left cursor-pointer"
                >
                  <div className="text-xs font-semibold text-zinc-100 leading-snug">
                    {c.sourceTitle}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px]">
                    <span className="text-rose-400 font-mono">
                      {c.yourBadMoveSan === 'missed' ? 'Missed' : `Played ${c.yourBadMoveSan}`}
                    </span>
                    <span className={due ? 'text-amber-400 font-bold' : 'text-zinc-500'}>
                      {formatDueRelative(c.dueAt)}
                    </span>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Remove "${c.sourceTitle}" from My Mistakes?`)) {
                      void handleDeleteCard(c.id);
                    }
                  }}
                  className="p-1 text-zinc-500 hover:text-rose-400 cursor-pointer shrink-0"
                  title="Remove card"
                  aria-label={`Remove ${c.sourceTitle}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </ResponsiveSidebar>

      {/* Center Board */}
      <div className="shrink-0 lg:flex-1 flex flex-col items-center lg:justify-center p-2.5 sm:p-4 bg-[#161512] min-w-0">
        <div className="w-full max-w-[min(62dvh,560px)] lg:max-w-[min(74vh,620px)] space-y-2 sm:space-y-2.5">
          {replaying && (
            <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="font-bold text-rose-300 shrink-0">After {activeCard.yourBadMoveSan}:</span>
                <span className="font-mono text-zinc-100 truncate">{replaying.sans.join(' ')}</span>
              </div>
              <button
                onClick={stopReplay}
                className="px-2 py-0.5 rounded bg-[#2c2a26] hover:bg-[#383631] text-white text-[11px] font-bold cursor-pointer shrink-0"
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

      {/* Right: what happened, then schedule the next try */}
      <div className="w-full lg:w-[345px] shrink-0 bg-[#1e1d1a] border-t lg:border-t-0 lg:border-l border-white/[0.07] flex flex-col p-3.5 sm:p-4 gap-3.5 lg:overflow-y-auto">
        <div role="status">
          <h2 className="text-base font-extrabold text-white flex items-center gap-2">
            {solved && <CheckCircle2 className="w-5 h-5 text-[#9ad163]" aria-hidden="true" />}
            {solved ? (failedAttempt ? 'Got there' : 'Correct') : `${activeCard.playerColor === 'w' ? 'White' : 'Black'} to move`}
            {checking && <span className="text-xs font-semibold text-sky-300">Checking…</span>}
          </h2>
          <p className="text-sm text-zinc-300 leading-relaxed mt-1">{message}</p>
        </div>

        {solved ? (
          <>
            {activeCard.why && (
              <div className="rounded-xl bg-[#24231f] border border-white/[0.07] p-3.5 text-[13px] leading-relaxed space-y-1.5">
                <p className="text-zinc-200">
                  <b className="text-white">{missedBefore ? 'The idea: ' : `Why ${activeCard.yourBadMoveSan} was wrong: `}</b>
                  {activeCard.why}
                </p>
                {activeCard.yourBadMoveUci && (
                  <ConsequenceList
                    fen={activeCard.fen}
                    playedUci={activeCard.yourBadMoveUci}
                    replyPv={activeCard.replyPv}
                    bestUci={activeCard.bestMoveUci}
                    reason={activeCard.why}
                  />
                )}
                <p className="text-amber-100">
                  <b>Next time:</b> {nextTimeTip(activeCard.tags)}
                </p>
              </div>
            )}
            <div className="space-y-2">
              <p className="text-xs text-zinc-400">How well did you know it? This decides when it comes back.</p>
              <div className={`grid gap-2 ${failedAttempt ? 'grid-cols-2' : 'grid-cols-3'}`}>
                {(failedAttempt
                  ? ([
                      ['again', 'Show again'],
                      ['tomorrow', 'I get it now'],
                    ] as const)
                  : ([
                      ['hard', 'Hard'],
                      ['good', 'Good'],
                      ['easy', 'Easy'],
                    ] as const)
                ).map(([grade, label], i) => {
                  const main = failedAttempt ? i === 1 : grade === 'good';
                  return (
                    <button
                      key={grade}
                      disabled={grading}
                      autoFocus={main}
                      onClick={() => void handleGrade(grade)}
                      className={`py-2.5 rounded-xl text-sm font-extrabold cursor-pointer disabled:opacity-60 ${
                        main ? 'bg-[#81b64c] hover:bg-[#95c961] text-[#161512]' : 'bg-[#2c2a26] hover:bg-[#383631] text-zinc-100'
                      }`}
                    >
                      {label}
                      <span className="block text-xs font-semibold opacity-80">
                        {formatDueRelative(schedule(activeCard, grade).dueAt)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </>
        ) : (
          <>
            {wrongSan && (
              <MistakeNote
                title={`${wrongSan} is not strong enough`}
                why={wrongWhy}
                move={wrongMove}
                nextTime={nextTimeTip(activeCard.tags)}
              />
            )}
            <button
              onClick={() => {
                const target = expectedUci || activeCard.bestMoveUci;
                setHintArrow({ from: target.slice(0, 2), to: target.slice(2, 4), color: '#81b64c', label: '★' });
                // Seeing the answer is not remembering it.
                setFailedAttempt(true);
                setWrongSan(null);
                setMessage(`${uciToSan(fen || activeCard.fen, target)} is best. Play it on the board to continue.`);
              }}
              className="w-full py-2.5 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Lightbulb className="w-4 h-4 text-amber-400" /> Show answer
            </button>
          </>
        )}

        <div className="space-y-2 pt-3 border-t border-white/[0.06]">
          {!missedBefore && (
            <button
              onClick={() => void handleWatchRefutation()}
              className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current text-rose-300" /> Watch what happens after {activeCard.yourBadMoveSan}
            </button>
          )}
          {onJumpToSituation && (
            <button
              onClick={() => void handleSparPosition()}
              className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-200 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Swords className="w-3.5 h-3.5 text-[#81b64c]" /> Play it out against Stockfish
            </button>
          )}
          <button
            onClick={() => {
              const failed = failedAttempt;
              resetCard(activeCard);
              setFailedAttempt(failed); // a reset does not undo a failed try
            }}
            className="w-full py-2 rounded-xl bg-[#24231f] hover:bg-[#2c2a26] text-zinc-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset board
          </button>
        </div>
      </div>
    </div>
  );
};
