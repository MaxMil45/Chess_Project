import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Square } from 'chess.js';
import { ArrowRight, Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Lightbulb, RotateCcw, Shuffle, Swords } from 'lucide-react';
import type { Color, ReplyDeckRef } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { describeRefutation } from '../../analysis/mistakeCoach';
import { playMoveSound, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { stockfishEngine } from '../../engine/stockfishController';
import { logDailyActivity } from '../../db/database';
import { sideName } from './learn';
import type { OpeningIdeas } from './openingIdeas';
import { bestReply, engineReplies, gradeMove } from './offBook';
import { cardKey, cardStatus, moveLabel, recordCardResult, type CardRecord } from './replyTrainer';
import {
  dueCards,
  pickSurprise,
  play,
  posAt,
  START,
  START_FEN,
  type Answer,
  type DeckCard,
  type DueCard,
  type Pos,
  type Prep,
  type Reply,
} from './trainerPrep';
import { FreqTag, moveInWords, StatusDot, THEIR_ARROW, YOUR_ARROW } from './trainerUi';

/** Where to begin. `nonce` changes on every request. */
export type TrainerStart = { nonce: number } & (
  | { kind: 'fresh' | 'review' }
  | { kind: 'card'; card: DeckCard }
  | { kind: 'moves'; moves: string[] }
);

interface Props {
  prep: Prep;
  color: Color;
  deckRef: ReplyDeckRef;
  /** Move lists under which this opening's progress was saved. */
  decks: string[][];
  ideas: OpeningIdeas;
  start: TrainerStart;
  progress: Record<string, CardRecord>;
  onProgress: (p: Record<string, CardRecord>) => void;
  onChoose: (fen: string, uci: string) => void;
  /** Goes on from these moves against the bot. */
  onPlayGame: (ucis: string[]) => void;
}

/**
 * lead: a move of the opponent's is about to be played · theirs: you decide what they play ·
 * checking: Stockfish is working · learn: the answer is shown · recall: from memory ·
 * wrong / alt: after another move · reviewed: a review position is finished · done: end of the line
 */
type Phase = 'lead' | 'theirs' | 'checking' | 'learn' | 'recall' | 'wrong' | 'alt' | 'reviewed' | 'stuck' | 'done';

interface Said {
  san: string;
  why: string;
  tip?: string;
  /** Answered from memory at the first try. */
  recalled: boolean;
  /** Not a position we ask again, so there is nothing to remember. */
  once: boolean;
}

/** Past this many half-moves an unprepared position ends the line; before it Stockfish keeps it going. */
const OPENING_PLIES = 12;
const FEW_REPLIES = 4;
const SHOWN_REPLIES = 6;
const SURPRISE_KEY = 'kf-opening-surprise';

const readSurprise = () => {
  try {
    return localStorage.getItem(SURPRISE_KEY) === '1';
  } catch {
    return false;
  }
};

const squares = (uci: string): [string, string] => [uci.slice(0, 2), uci.slice(2, 4)];
const PIECE_WORD: Record<string, string> = { N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king', O: 'king' };

export const OpeningTrainer: React.FC<Props> = ({
  prep,
  color,
  deckRef,
  decks,
  ideas,
  start,
  progress,
  onProgress,
  onChoose,
  onPlayGame,
}) => {
  const { boardTheme } = useAppStore();
  const them = sideName(color === 'w' ? 'b' : 'w');

  const [pos, setPos] = useState<Pos>(START);
  const [phase, setPhase] = useState<Phase>('lead');
  /** The opponent's move that led here. */
  const [faced, setFaced] = useState<{ label: string; reply: Reply } | null>(null);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const [misses, setMisses] = useState(0);
  const [hints, setHints] = useState(0);
  /** Shown instead of `pos` while a different move is being discussed. */
  const [preview, setPreview] = useState<{ fen: string; last: [string, string] } | null>(null);
  const [verdict, setVerdict] = useState('');
  const [other, setOther] = useState<{ uci: string; san: string } | null>(null);
  const [extra, setExtra] = useState<Reply[]>([]);
  const [looking, setLooking] = useState(false);
  const [allReplies, setAllReplies] = useState(false);
  const [surprise, setSurprise] = useState(readSurprise);
  const [queue, setQueue] = useState<DueCard[]>([]);
  const [run, setRun] = useState({ right: 0, fresh: 0 });
  /** Looking back: how many moves are on the board, tied to the position it started from. Any new move ends it. */
  const [look, setLook] = useState<{ ply: number; from: Pos } | null>(null);
  /** The move in the list under the pointer; its arrow is shown alone. */
  const [pointed, setPointed] = useState<string | null>(null);

  // Callbacks outlive the render that made them (timers, engine calls), so they read the latest values here.
  const live = useRef({ prep, progress });
  live.current = { prep, progress };
  const token = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  /** Set once the player chooses to go on after the end of the line. */
  const beyond = useRef(false);

  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    return ++token.current;
  }, []);
  useEffect(
    () => () => {
      cancel();
      stockfishEngine.stop();
    },
    [cancel]
  );

  const enter = useCallback(
    (next: Pos, reply: { label: string; reply: Reply } | null, forced?: string) => {
      const t = cancel();
      const { prep: p, progress: records } = live.current;
      setPos(next);
      setFaced(reply);
      setAnswer(null);
      setMisses(0);
      setHints(0);
      setPreview(null);
      setOther(null);
      setExtra([]);
      setLooking(false);
      setAllReplies(false);

      const chess = new Chess(next.fen);
      if (chess.isGameOver()) return setPhase('done');

      const theyPlay = (uci: string) => {
        const after = play(next, uci);
        const mv = tryMoveUci(new Chess(next.fen), uci);
        if (!after || !mv) return;
        playMoveSound(mv, mv.san.includes('+'));
        enter(after, { label: moveLabel(next.moves, mv.san), reply: live.current.prep.describe(next, uci) });
      };

      if (chess.turn() !== color) {
        const replies = p.repliesAt(next);
        if (forced || p.inOpening(next)) {
          setPhase('lead');
          timer.current = window.setTimeout(() => theyPlay(forced ?? replies[0].uci), next.moves.length === 0 ? 600 : 900);
          return;
        }
        if (replies.length === 0 && next.moves.length >= OPENING_PLIES && !beyond.current) return setPhase('done');
        setPhase('theirs');
        if (replies.length < FEW_REPLIES) {
          setLooking(true);
          engineReplies(next.fen, replies.map((r) => r.uci), FEW_REPLIES - replies.length)
            .then((ucis) => {
              if (t !== token.current) return;
              setExtra(ucis.map((u) => live.current.prep.describe(next, u)));
            })
            .catch(() => undefined)
            .finally(() => t === token.current && setLooking(false));
        }
        return;
      }

      const known = p.answerAt(next);
      if (known) {
        setAnswer(known);
        setPhase(cardStatus(records[cardKey(color, next.fen)]) === 'new' ? 'learn' : 'recall');
        return;
      }
      setPhase('checking');
      bestReply(next.fen)
        .then((best) => {
          if (t !== token.current) return;
          if (!best) return setPhase('stuck');
          setAnswer(live.current.prep.explain(next, best.uci, 'engine'));
          setPhase('learn');
        })
        .catch(() => t === token.current && setPhase('stuck'));
    },
    [cancel, color]
  );

  const restart = useCallback(() => {
    beyond.current = false;
    setSaid(null);
    setQueue([]);
    setRun({ right: 0, fresh: 0 });
    enter(START, null);
  }, [enter]);

  /** Opens one position a move early, so the opponent's move is seen being played. */
  const openCard = useCallback(
    (at: Pos, card: DeckCard | null) => {
      beyond.current = false;
      setSaid(null);
      if (card?.parent && card.reply) enter(card.parent, null, card.reply.uci);
      else enter(at, null);
    },
    [enter]
  );

  const review = useCallback(() => {
    const due = dueCards(live.current.prep, live.current.progress, color, decks);
    if (due.length === 0) return restart();
    setRun({ right: 0, fresh: 0 });
    setQueue(due);
    openCard(due[0].pos, due[0].card);
  }, [color, decks, openCard, restart]);

  // A new request from the page (first open, a picture, a game position, a review).
  useEffect(() => {
    if (start.kind === 'moves' || start.kind === 'card') {
      setQueue([]);
      setRun({ right: 0, fresh: 0 });
      if (start.kind === 'card') openCard(start.card.pos, start.card);
      else openCard(posAt(start.moves), null);
    } else if (start.kind === 'review') review();
    else restart();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start.nonce]);

  const replies = useMemo(
    () => (phase === 'theirs' ? [...prep.repliesAt(pos), ...extra] : []),
    [phase, prep, pos, extra]
  );

  const theirMove = useCallback(
    (uci: string) => {
      const after = play(pos, uci);
      const mv = tryMoveUci(new Chess(pos.fen), uci);
      if (!after || !mv) return;
      playMoveSound(mv, mv.san.includes('+'));
      enter(after, { label: moveLabel(pos.moves, mv.san), reply: live.current.prep.describe(pos, uci) });
    },
    [pos, enter]
  );
  const ply = look?.from === pos ? look.ply : pos.moves.length;
  const back = ply < pos.moves.length;
  const seen = useMemo(() => (back ? posAt(pos.moves.slice(0, ply), { start: pos.start, moves: [], fen: pos.start }) : null), [back, ply, pos]);
  const goTo = (n: number) => {
    const to = Math.max(0, Math.min(pos.moves.length, n));
    setLook(to === pos.moves.length ? null : { ply: to, from: pos });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // On the board itself the arrow keys move between squares.
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || el?.closest('input, textarea, select, [aria-roledescription="chess board"]')) return;
      if (e.key === 'ArrowLeft') goTo(ply - 1);
      else if (e.key === 'ArrowRight') goTo(ply + 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const surpriseMe = useCallback(() => {
    const r = pickSurprise(pos, replies, color, live.current.progress);
    if (r) theirMove(r.uci);
  }, [pos, replies, color, theirMove]);

  // In surprise mode the opponent answers by itself once you know the move; a new one waits until you have read it.
  useEffect(() => {
    if (back || phase !== 'theirs' || !surprise || !said?.recalled || replies.length === 0) return;
    const id = window.setTimeout(surpriseMe, 1200);
    return () => window.clearTimeout(id);
  }, [back, phase, surprise, said, replies.length, surpriseMe]);

  const accept = (a: Answer, fromMemory: boolean) => {
    const after = play(pos, a.uci);
    const mv = tryMoveUci(new Chess(pos.fen), a.uci);
    if (!after || !mv) return;
    playMoveSound(mv, mv.san.includes('+') || mv.san.includes('#'));
    if (fromMemory) soundFX.playSuccess();
    if (a.source !== 'engine') {
      onProgress(recordCardResult(cardKey(color, pos.fen), fromMemory, deckRef));
      void logDailyActivity(1);
    }
    setRun((r) => (fromMemory ? { ...r, right: r.right + 1 } : phase === 'learn' && misses === 0 ? { ...r, fresh: r.fresh + 1 } : r));
    setSaid({ san: mv.san, why: a.why, tip: a.tip, recalled: fromMemory, once: a.source === 'engine' });
    if (queue.length > 0) {
      cancel();
      setPos(after);
      setPreview(null);
      setPhase('reviewed');
    } else enter(after, null);
  };

  const myMove = (uci: string) => {
    if (!answer) return;
    if (uci === answer.uci) return accept(answer, phase === 'recall' && misses === 0 && hints === 0);
    const after = play(pos, uci);
    const mv = tryMoveUci(new Chess(pos.fen), uci);
    if (!after || !mv) return;
    const t = cancel();
    playMoveSound(mv, mv.san.includes('+'));
    setOther({ uci, san: mv.san });
    setPreview({ fen: after.fen, last: squares(uci) });
    setPhase('checking');
    const wrong = (text: string) => {
      soundFX.playError();
      setMisses((m) => m + 1);
      setVerdict(text);
      setPhase('wrong');
    };
    gradeMove(pos.fen, uci, color)
      .then((g) => {
        if (t !== token.current) return;
        if (g.grade === 'great' || g.grade === 'good') return setPhase('alt');
        const reply = g.replyPv[0];
        const refuted = reply ? play(after, reply) : null;
        if (refuted) {
          timer.current = window.setTimeout(() => setPreview({ fen: refuted.fen, last: squares(reply) }), 500);
        }
        wrong(describeRefutation(pos.fen, uci, g.replyPv, g.evalAfter) ?? `${mv.san} makes your position harder to play.`);
      })
      .catch(() => t === token.current && wrong(`${mv.san} is not the move we are learning here.`));
  };

  const tryAgain = () => {
    cancel();
    setPreview(null);
    setOther(null);
    setPhase(misses >= 2 || cardStatus(progress[cardKey(color, pos.fen)]) === 'new' || answer?.source === 'engine' ? 'learn' : 'recall');
  };

  const switchToOther = () => {
    if (!other) return;
    onChoose(pos.fen, other.uci);
    accept(prep.explain(pos, other.uci, 'book'), false);
  };

  const keepAnswer = () => {
    if (!answer) return;
    onChoose(pos.fen, answer.uci);
    setAnswer({ ...answer, source: 'book' });
  };

  const jumpTo = (to: number) => {
    setQueue([]);
    setSaid(null);
    enter(posAt(pos.moves.slice(0, to), { start: pos.start, moves: [], fen: pos.start }), null);
  };
  /** Back to the last place where you chose the opponent's move. */
  const takeBack = () => {
    const theirs = color === 'w' ? 1 : 0;
    let to = pos.moves.length - 1;
    while (to > 0 && to % 2 !== theirs) to--;
    if (to <= 0) restart();
    else jumpTo(to);
  };

  const nextReview = () => {
    const [, ...rest] = queue;
    if (rest.length === 0) return restart();
    setQueue(rest);
    openCard(rest[0].pos, rest[0].card);
  };

  const setMode = (on: boolean) => {
    setSurprise(on);
    try {
      localStorage.setItem(SURPRISE_KEY, on ? '1' : '0');
    } catch {
      /* the choice just is not remembered */
    }
  };

  // On a phone the list of moves is below the board: bring the board back for every new position.
  const boardBox = useRef<HTMLDivElement>(null);
  useEffect(() => {
    boardBox.current?.scrollIntoView({ block: 'nearest' });
  }, [pos, preview, ply]);

  // ───────────────────────── what the board shows ─────────────────────────

  const shownReplies = allReplies ? replies : replies.slice(0, SHOWN_REPLIES);
  const choosing = phase === 'theirs' && !surprise && !preview;
  const lastUci = pos.moves.at(-1);
  const arrows: BoardArrow[] = [];
  if (!preview && answer && (phase === 'learn' || phase === 'recall')) {
    if (lastUci && faced) arrows.push({ from: lastUci.slice(0, 2), to: lastUci.slice(2, 4), color: THEIR_ARROW, label: '1' });
    if (phase === 'learn') arrows.push({ from: answer.uci.slice(0, 2), to: answer.uci.slice(2, 4), color: YOUR_ARROW, label: '2' });
  }
  if (choosing) {
    const only = shownReplies.some((r) => r.uci === pointed) ? pointed : null;
    shownReplies.forEach((r, i) => {
      if (!only || r.uci === only) arrows.push({ from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), color: THEIR_ARROW, label: String(i + 1) });
    });
  }
  const hinted =
    phase === 'recall' && hints >= 2 && answer ? [{ square: answer.uci.slice(0, 2), color: '#f59e0b' }] : [];
  const canMove = !preview && (phase === 'learn' || phase === 'recall' || phase === 'theirs');
  const onBoardMove = (from: string, to: string, promotion?: string) => {
    const uci = `${from}${to}${promotion ?? ''}`;
    if (phase === 'theirs') theirMove(uci);
    else myMove(uci);
  };

  /** Tapping where an arrow points plays that move, unless a piece is already picked up for a move of its own. */
  const picked = useRef<{ square: string; at: Pos } | null>(null);
  const onSquare = (square: string) => {
    const chess = new Chess(pos.fen);
    const held = picked.current?.at === pos ? picked.current.square : null;
    picked.current = null;
    if (held && chess.moves({ verbose: true }).some((m) => m.from === held && m.to === square)) return;
    if (chess.get(square as Square)?.color === chess.turn()) {
      if (held !== square) picked.current = { square, at: pos };
      return;
    }
    const there = shownReplies.filter((r) => r.uci.slice(2, 4) === square);
    if (there.length === 1) theirMove(there[0].uci);
  };

  const learned = said && (
    <div className={`rounded-xl p-3 space-y-1.5 ${said.recalled ? 'bg-[#81b64c]/15' : 'bg-[#161512]'}`}>
      <p className="text-sm text-zinc-100 leading-relaxed">
        <Check className="inline w-4 h-4 mr-1 -mt-0.5 text-[#9ad163]" />
        <strong className="text-white">
          {said.recalled ? 'Yes, ' : said.once ? 'Good: ' : 'Got it: '}
          {said.san}.
        </strong>{' '}
        {said.recalled || said.once ? said.why : 'Next time, from memory.'}
      </p>
      {said.tip && (
        <p className="text-sm text-amber-200 leading-relaxed">
          <strong>Remember:</strong> {said.tip}
        </p>
      )}
    </div>
  );

  const theirTurnTitle = `What will ${them} play?`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_400px] gap-3 lg:gap-6 items-start">
      <div ref={boardBox} className="w-full mx-auto space-y-2 scroll-mt-10 max-w-[min(100%,52dvh)] lg:max-w-[min(100%,calc(100dvh-190px))]">
        <ChessBoardStage
          fen={seen?.fen ?? preview?.fen ?? pos.fen}
          orientation={color === 'w' ? 'white' : 'black'}
          theme={boardTheme}
          interactive={canMove && !back}
          allowedColor={phase === 'theirs' ? (color === 'w' ? 'b' : 'w') : color}
          lastMove={seen ? (ply > 0 ? squares(pos.moves[ply - 1]) : null) : preview?.last ?? (lastUci ? squares(lastUci) : null)}
          onMove={onBoardMove}
          customArrows={back ? [] : arrows}
          highlightedSquares={back ? [] : hinted}
          onSquareClick={choosing && !back ? onSquare : undefined}
        />
        <div className="flex items-start gap-2">
          <MoveTrail pos={pos} ply={ply} onGo={goTo} />
          <button onClick={() => goTo(ply - 1)} disabled={ply === 0} aria-label="Previous move" title="Previous move (left arrow key)" className={SMALL_BTN}>
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button onClick={() => goTo(ply + 1)} disabled={!back} aria-label="Next move" title="Next move (right arrow key)" className={SMALL_BTN}>
            <ChevronRight className="w-4 h-4" />
          </button>
          <button onClick={restart} className={SMALL_BTN}>
            <RotateCcw className="w-3.5 h-3.5" /> Restart
          </button>
        </div>
      </div>

      <div className="min-w-0 space-y-3">
        <section aria-live="polite" className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-3">
          {back && (
            <div className="rounded-xl bg-amber-400/10 border border-amber-400/30 p-3 flex flex-wrap items-center gap-2">
              <span className="flex-1 text-sm font-bold text-amber-200">Looking back</span>
              <button onClick={() => (ply === 0 ? restart() : jumpTo(ply))} className={SECONDARY_BTN}>
                Practise from here
              </button>
              <button onClick={() => goTo(pos.moves.length)} className={SECONDARY_BTN}>
                Return
              </button>
            </div>
          )}
          {queue.length > 0 && (
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span>Review: {queue.length} left</span>
              <button onClick={restart} className="font-bold text-[#9ad163] hover:underline cursor-pointer">
                Stop reviewing
              </button>
            </div>
          )}

          {phase === 'lead' && (
            <>
              {learned}
              <Title>{pos.moves.length === 0 ? `${them} starts…` : `${them} is about to move…`}</Title>
            </>
          )}

          {phase === 'theirs' && (
            <>
              {learned}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Title>{theirTurnTitle}</Title>
                <div className="flex rounded-lg bg-[#161512] p-0.5 text-xs font-bold" role="group" aria-label={`Who chooses ${them}'s moves`}>
                  {[false, true].map((on) => (
                    <button
                      key={String(on)}
                      aria-pressed={surprise === on}
                      onClick={() => setMode(on)}
                      className={`px-2.5 py-1 rounded-md cursor-pointer ${surprise === on ? 'bg-[#33312d] text-white' : 'text-zinc-400 hover:text-zinc-200'}`}
                    >
                      {on ? 'Surprise me' : 'I choose'}
                    </button>
                  ))}
                </div>
              </div>

              {surprise ? (
                <button onClick={surpriseMe} disabled={replies.length === 0} className={PRIMARY_BTN}>
                  <Shuffle className="w-4 h-4" /> {replies.length === 0 ? 'Looking for moves…' : `Play ${them}'s move`}
                </button>
              ) : (
                <>
                  <p className="text-xs text-zinc-400">Tap where an arrow points, or pick from the list. Any other {them} move works too.</p>
                  <ul className="space-y-1.5">
                    {shownReplies.map((r, i) => (
                      <li key={r.uci}>
                        <ReplyRow n={i + 1} onPoint={setPointed} pos={pos} reply={r} color={color} progress={progress} onPick={() => theirMove(r.uci)} />
                      </li>
                    ))}
                  </ul>
                  {looking && <p className="text-xs text-zinc-500">Looking for more moves…</p>}
                  {!looking && replies.length === 0 && (
                    <p className="text-sm text-zinc-300">No suggestions here. Play a {them} move on the board to go on.</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {replies.length > 1 && (
                      <button onClick={surpriseMe} className={SECONDARY_BTN}>
                        <Shuffle className="w-3.5 h-3.5 text-[#9ad163]" /> Pick one for me
                      </button>
                    )}
                    {replies.length > SHOWN_REPLIES && (
                      <button onClick={() => setAllReplies((v) => !v)} aria-expanded={allReplies} className={SECONDARY_BTN}>
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${allReplies ? 'rotate-180' : ''}`} />
                        {allReplies ? 'Show fewer' : `Show ${replies.length - SHOWN_REPLIES} more`}
                      </button>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {phase === 'checking' && (
            <>
              <Title>{other ? `You played ${other.san}` : `${them} played ${faced?.reply.san ?? 'a new move'}`}</Title>
              <p className="text-sm text-zinc-300">
                {other ? 'Checking your move…' : "This one isn't in your notes. Checking the best answer…"}
              </p>
            </>
          )}

          {(phase === 'learn' || phase === 'recall') && answer && (
            <>
              <div className="flex items-center gap-2">
                <Title>{faced ? `${them} played ${faced.reply.san}` : 'Your move'}</Title>
                <span
                  className={`ml-auto shrink-0 px-2 py-0.5 rounded-full text-xs font-bold ${
                    phase === 'learn' ? 'bg-sky-500/15 text-sky-300' : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  {phase === 'recall' ? 'From memory' : answer.source === 'engine' ? 'Engine answer' : misses > 0 ? 'Look again' : 'New'}
                </span>
              </div>
              {faced?.reply.name && <p className="text-xs text-zinc-400 -mt-2">{faced.reply.name}</p>}

              {phase === 'learn' ? (
                <>
                  {faced && (
                    <p className="text-sm text-zinc-200 leading-relaxed">
                      <strong style={{ color: '#f87171' }}>{them}'s idea: </strong>
                      {faced.reply.want}
                    </p>
                  )}
                  <div className="rounded-xl bg-[#81b64c]/10 border border-[#81b64c]/30 p-3 space-y-1">
                    <div className="text-lg font-extrabold text-white">You play {answer.san}</div>
                    <p className="text-sm text-zinc-100 leading-relaxed">{answer.why}</p>
                  </div>
                  <p className="text-sm font-bold text-[#9ad163]">Play it on the board: follow the green arrow.</p>
                  {answer.source === 'engine' && (
                    <button onClick={keepAnswer} className={SECONDARY_BTN}>
                      <Bookmark className="w-3.5 h-3.5 text-[#9ad163]" /> Save to my notes
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p className="text-sm text-zinc-200">You have seen this one. What do you play?</p>
                  {hints >= 1 && (
                    <p className="text-sm text-amber-200 leading-relaxed">
                      {faced ? faced.reply.want : 'Think about the plan of this opening.'}
                      {hints >= 2 && ` Move your ${PIECE_WORD[answer.san[0]] ?? 'pawn'}.`}
                    </p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {hints < 2 && (
                      <button onClick={() => setHints((h) => h + 1)} className={SECONDARY_BTN}>
                        <Lightbulb className="w-3.5 h-3.5 text-amber-300" /> {hints === 0 ? 'Hint' : 'Bigger hint'}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setMisses((m) => Math.max(m, 1));
                        setPhase('learn');
                      }}
                      className={SECONDARY_BTN}
                    >
                      Show me
                    </button>
                  </div>
                </>
              )}
            </>
          )}

          {phase === 'wrong' && (
            <>
              <Title>Not this time</Title>
              <p className="text-sm text-zinc-100 leading-relaxed">{verdict}</p>
              <button onClick={tryAgain} className={PRIMARY_BTN} ref={focusQuietly}>
                <RotateCcw className="w-4 h-4" /> Try again
              </button>
            </>
          )}

          {phase === 'alt' && other && answer && (
            <>
              <Title>{other.san} is fine too</Title>
              <p className="text-sm text-zinc-200 leading-relaxed">
                We are learning another move here, so your positions stay familiar. This does not count as a mistake.
              </p>
              <button onClick={tryAgain} className={PRIMARY_BTN} ref={focusQuietly}>
                Find our move
              </button>
              {!prep.inOpening(pos) && (
                <button onClick={switchToOther} className={SECONDARY_BTN}>
                  Always play {other.san} here instead
                </button>
              )}
            </>
          )}

          {phase === 'stuck' && (
            <>
              <Title>Couldn't check this one</Title>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => enter(pos, faced)} className={SECONDARY_BTN}>
                  Retry
                </button>
                <button onClick={takeBack} className={SECONDARY_BTN}>
                  Take back
                </button>
              </div>
            </>
          )}

          {phase === 'reviewed' && (
            <>
              {learned}
              <button onClick={nextReview} className={PRIMARY_BTN} ref={focusQuietly}>
                {queue.length > 1 ? 'Next position' : 'All reviewed. Practice from move 1'} <ArrowRight className="w-4 h-4" />
              </button>
            </>
          )}

          {phase === 'done' && (
            <>
              {learned}
              <Title>{new Chess(pos.fen).isCheckmate() ? 'Checkmate!' : "You're out of the opening"}</Title>
              <p className="text-sm text-zinc-300">
                {run.right} from memory, {run.fresh} new.
              </p>
              <p className="text-sm text-zinc-200 leading-relaxed">
                <strong className="text-white">What now: </strong>
                {ideas.plan.at(ideas.generic ? 0 : -1)}
              </p>
              <button onClick={restart} className={PRIMARY_BTN} ref={focusQuietly}>
                <RotateCcw className="w-4 h-4" /> Another line
              </button>
              <div className="flex flex-wrap gap-2">
                {!new Chess(pos.fen).isGameOver() && (
                  <button
                    onClick={() => {
                      beyond.current = true;
                      enter(pos, null);
                    }}
                    className={SECONDARY_BTN}
                  >
                    Keep going
                  </button>
                )}
                {pos.start === START_FEN && !new Chess(pos.fen).isGameOver() && (
                  <button onClick={() => onPlayGame(pos.moves)} className={SECONDARY_BTN}>
                    <Swords className="w-3.5 h-3.5 text-[#9ad163]" /> Play on against the bot
                  </button>
                )}
              </div>
            </>
          )}
        </section>

        <GamePlan ideas={ideas} />
      </div>
    </div>
  );
};

/** Lets Enter press the main button without scrolling the board away. */
const focusQuietly = (el: HTMLButtonElement | null) => el?.focus({ preventScroll: true });

const PRIMARY_BTN =
  'w-full min-h-11 px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] disabled:opacity-50 disabled:cursor-default text-[#161512] text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer';
const SECONDARY_BTN =
  'px-3 py-2 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 inline-flex items-center gap-1.5 cursor-pointer';
const SMALL_BTN = `${SECONDARY_BTN} shrink-0 disabled:opacity-40 disabled:cursor-default`;

const Title: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <h2 className="text-lg font-extrabold text-white leading-tight">{children}</h2>
);

const ReplyRow: React.FC<{
  /** Number on the arrow. */
  n: number;
  onPoint: (uci: string | null) => void;
  pos: Pos;
  reply: Reply;
  color: Color;
  progress: Record<string, CardRecord>;
  onPick: () => void;
}> = ({ n, onPoint, pos, reply, color, progress, onPick }) => {
  const after = play(pos, reply.uci);
  return (
    <button
      onClick={onPick}
      onPointerEnter={(e) => e.pointerType === 'mouse' && onPoint(reply.uci)}
      onPointerLeave={() => onPoint(null)}
      onFocus={() => onPoint(reply.uci)}
      onBlur={() => onPoint(null)}
      className="w-full text-left rounded-xl bg-[#262522] hover:bg-[#33312d] px-3 py-2 flex items-center gap-3 cursor-pointer"
    >
      <span className="w-6 h-6 shrink-0 rounded-full bg-[#0f172a] border-2 border-[#ef4444] text-xs font-extrabold text-white flex items-center justify-center" aria-hidden="true">
        {n}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-extrabold text-white">
          {moveInWords(reply.san)}
          {reply.name && <span className="font-semibold text-zinc-400"> · {reply.name}</span>}
        </span>
        <span className="block text-xs text-zinc-300 leading-snug line-clamp-2">{reply.want}</span>
      </span>
      <span className="shrink-0 flex items-center gap-2">
        {reply.source === 'engine' ? null : <FreqTag freq={reply.freq} />}
        {after && <StatusDot status={cardStatus(progress[cardKey(color, after.fen)])} />}
      </span>
    </button>
  );
};

const MoveTrail: React.FC<{ pos: Pos; ply: number; onGo: (ply: number) => void }> = ({ pos, ply, onGo }) => {
  const sans = useMemo(() => {
    const ch = new Chess(pos.start);
    return pos.moves.map((u) => tryMoveUci(ch, u)?.san ?? u);
  }, [pos]);
  return (
    <div className="flex-1 min-w-0 flex flex-wrap items-center gap-0.5 min-h-8">
      {sans.length === 0 && (
        <span className="text-xs text-zinc-500">{pos.start === START_FEN ? 'Move 1' : 'A position from your reviews'}</span>
      )}
      {sans.map((san, i) => (
        <button
          key={i}
          onClick={() => onGo(i + 1)}
          title="Look at this position"
          className={`px-1 py-0.5 rounded text-sm font-semibold cursor-pointer hover:bg-white/10 ${
            i === ply - 1 ? 'text-white bg-white/10' : 'text-zinc-400'
          }`}
        >
          {pos.start === START_FEN && i % 2 === 0 && <span className="text-zinc-500">{i / 2 + 1}.</span>}
          {san}
        </button>
      ))}
    </div>
  );
};

/** The ideas behind the moves, closed until wanted. */
const GamePlan: React.FC<{ ideas: OpeningIdeas }> = ({ ideas }) => (
  <details className="group rounded-2xl bg-[#1e1d1a] border border-white/[0.08]">
    <summary className="px-4 py-3 text-sm font-bold text-zinc-100 cursor-pointer list-none flex items-center justify-between">
      The game plan <ChevronDown className="w-4 h-4 text-zinc-400 transition-transform group-open:rotate-180" />
    </summary>
    <div className="px-4 pb-4 space-y-4 text-sm text-zinc-200 leading-relaxed">
      <ol className="list-decimal pl-5 space-y-1.5">
        {ideas.plan.map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ol>
      {ideas.pieces.length > 0 && (
        <dl className="space-y-1.5">
          {ideas.pieces.map((p) => (
            <div key={p.piece}>
              <dt className="font-bold text-white">{p.piece}</dt>
              <dd>
                {p.where}. {p.why}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div>
        <div className="font-bold text-amber-300">Easy mistakes</div>
        <ul className="list-disc pl-5 space-y-1.5">
          {ideas.mistakes.map((m) => (
            <li key={m}>{m}</li>
          ))}
        </ul>
      </div>
    </div>
  </details>
);
