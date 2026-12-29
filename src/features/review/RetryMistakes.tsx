import { reviewMoveNumber } from '../../utils/reviewMoveNumber';
import React, { useEffect, useRef, useState } from 'react';
import { Chess } from 'chess.js';
import { Check, ChevronRight, Lightbulb, RotateCcw, X } from 'lucide-react';
import type { AnalyzedMove } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { ChessBoardStage, type BoardArrow } from '../../components/board/ChessBoardStage';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { playMoveSound, tryMoveUci } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { nextTimeTip } from '../../analysis/mistakeCoach';
import { ConsequenceList } from '../../components/training/ConsequenceList';
import { MistakeNote } from '../../components/training/MistakeNote';

interface Props {
  /** The user's own serious mistakes, in game order. */
  mistakes: AnalyzedMove[];
  onClose: () => void;
  /** Called for every mistake the user failed to fix, so it can go to My Mistakes. */
  onMissed: (m: AnalyzedMove) => Promise<void> | void;
  /** Called when the player finds a good move without being shown the answer. */
  onFixed?: (m: AnalyzedMove) => Promise<void> | void;
}

type Status = 'ask' | 'checking' | 'solved' | 'failed';

/** Walks through each mistake from a game and makes the player find a better move before showing the answer. */
export const RetryMistakes: React.FC<Props> = ({ mistakes, onClose, onMissed, onFixed }) => {
  const { boardTheme } = useAppStore();
  const [idx, setIdx] = useState(0);
  const [status, setStatus] = useState<Status>('ask');
  const [tries, setTries] = useState(0);
  const [msg, setMsg] = useState('');
  const [hint, setHint] = useState(false);
  const [found, setFound] = useState(0);
  const [missed, setMissed] = useState(0);
  const tokenRef = useRef(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape on the board first drops a picked-up piece.
      if (e.key === 'Escape' && !e.defaultPrevented) onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      tokenRef.current += 1;
      stockfishEngine.stop();
    };
  }, []);

  useEffect(() => {
    boxRef.current?.focus();
    boxRef.current?.scrollTo(0, 0);
  }, [idx]);

  const boxRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const done = idx >= mistakes.length;
  const m = mistakes[idx];

  const next = () => {
    tokenRef.current += 1;
    setIdx((i) => i + 1);
    setStatus('ask');
    setTries(0);
    setMsg('');
    setHint(false);
  };

  const fail = (reason: string) => {
    setStatus('failed');
    setMissed((n) => n + 1);
    setMsg(reason);
    void onMissed(m);
  };

  const handleMove = async (from: string, to: string, promotion?: string) => {
    if (!m || status !== 'ask') return;
    const uci = `${from}${to}${promotion ?? ''}`;
    const ch = new Chess(m.fenBefore);
    const mv = tryMoveUci(ch, uci);
    if (!mv) return;
    playMoveSound(mv, ch.inCheck());
    const token = ++tokenRef.current;

    let ok = uci === m.bestMoveUci;
    if (!ok && uci === m.uci) {
      // The very move that was a mistake.
      ok = false;
    } else if (!ok) {
      // Any move about as good as the engine's best also counts.
      setStatus('checking');
      try {
        const before = await stockfishEngine.analyze({ fen: m.fenBefore, depth: 10, multipv: 1 });
        if (token !== tokenRef.current) return;
        const after = await stockfishEngine.analyze({ fen: ch.fen(), depth: 10, multipv: 1 });
        if (token !== tokenRef.current) return;
        if (before.lines[0] && after.lines[0]) {
          const wb = evalToPlayerWinPercent(before.lines[0].score, m.color);
          const wa = evalToPlayerWinPercent(after.lines[0].score, m.color);
          ok = wb - wa <= 4;
        }
      } catch {
        if (token !== tokenRef.current) return;
        setStatus('ask');
        setMsg('Stockfish could not evaluate that move. Try again or choose Show me.');
        return;
      }
    }

    if (ok) {
      soundFX.playSuccess();
      setStatus('solved');
      setFound((n) => n + 1);
      if (!hint) void onFixed?.(m);
      setMsg(
        uci === m.bestMoveUci
          ? `${mv.san} is the best move.`
          : `${mv.san} works too (the engine's choice was ${m.bestMoveSan ?? m.bestMoveUci}).`
      );
      return;
    }

    const used = tries + 1;
    setTries(used);
    if (used >= 2) {
      fail(
        uci === m.uci
          ? `${mv.san} is the move you played in the game. The best move was ${m.bestMoveSan ?? m.bestMoveUci}.`
          : `${mv.san} does not fix it. The best move was ${m.bestMoveSan ?? m.bestMoveUci}.`
      );
    } else {
      setStatus('ask');
      setHint(true);
      setMsg(
        uci === m.uci
          ? `That is the move you played in the game. Look for something else.`
          : `${mv.san} still loses ground. One more try: the piece to move is highlighted.`
      );
    }
  };

  if (done) {
    return (
      <div className="fixed inset-0 z-50 bg-[#161512]/95 flex items-center justify-center p-6">
        <div className="max-w-sm w-full rounded-2xl bg-[#1e1d1a] border border-white/[0.1] p-6 text-center space-y-3">
          <h3 className="text-lg font-extrabold text-white">That’s the game covered</h3>
          <p className="text-sm text-zinc-300">
            You fixed <b className="text-[#9ad163]">{found}</b> of {mistakes.length} mistakes.
          </p>
          {missed > 0 && (
            <p className="text-xs text-zinc-400">
              The {missed} you missed {missed === 1 ? 'is' : 'are'} in My Mistakes, so you will see{' '}
              {missed === 1 ? 'it' : 'them'} again.
            </p>
          )}
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-sm font-extrabold cursor-pointer"
          >
            Back to the review
          </button>
        </div>
      </div>
    );
  }

  const best = m.bestMoveUci!;
  const arrows: BoardArrow[] =
    status === 'failed' || status === 'solved'
      ? [{ from: best.slice(0, 2), to: best.slice(2, 4), color: '#81b64c', label: '★' }]
      : [];
  const highlights =
    hint && status === 'ask' ? [{ square: best.slice(0, 2), color: '#f59e0b' }] : [];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fix your mistakes"
      ref={boxRef}
      tabIndex={-1}
      className="fixed inset-0 z-50 bg-[#161512] overflow-y-auto outline-none"
    >
      <div className="max-w-5xl mx-auto p-4 lg:p-6">
        <div className="flex items-center gap-3 mb-4">
          <button
            onClick={onClose}
            className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" /> Close
          </button>
          <div>
            <h2 className="text-base font-extrabold text-white">Fix your mistakes</h2>
            <p className="text-xs text-zinc-400">
              {idx + 1} of {mistakes.length} · found {found}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] gap-5 items-start">
          <div className="w-full max-w-[520px] mx-auto lg:mx-0">
            <ChessBoardStage
              fen={m.fenBefore}
              orientation={m.color === 'w' ? 'white' : 'black'}
              theme={boardTheme}
              interactive={status === 'ask'}
              allowedColor={m.color}
              onMove={(f, t, p) => void handleMove(f, t, p)}
              customArrows={arrows}
              highlightedSquares={highlights}
            />
          </div>

          <div className="space-y-3">
            <div className="rounded-xl bg-sky-500/10 border border-sky-500/25 px-4 py-3 text-[13px] text-sky-100 leading-relaxed">
              <div className="text-sm font-extrabold text-white mb-1">
                Move {reviewMoveNumber(m)}: find a better move
              </div>
              In the game you played <span className="font-mono font-bold">{m.san}</span>
              {m.winProbDrop ? ` and lost about ${Math.round(m.winProbDrop)}% of your winning chances` : ''}. What
              should you have played?
            </div>

            {status === 'checking' && <div className="text-xs text-zinc-400 animate-pulse">Checking with Stockfish…</div>}

            {status === 'failed' ? (
              <MistakeNote title="Not this time" why={`${msg} ${m.reason ?? ''}`.trim()} nextTime={m.tags?.length === 0 ? null : nextTimeTip(m.tags, m.phase)} saved>
                <p className="text-xs text-zinc-400">
                  About {m.san}, the move you played in the game:
                </p>
                <ConsequenceList fen={m.fenBefore} playedUci={m.uci} replyPv={m.replyPv} bestUci={m.bestMoveUci} reason={m.reason} />
              </MistakeNote>
            ) : (
              msg && (
                <div
                  role="status"
                  className={`rounded-xl border px-4 py-3 text-[13px] leading-relaxed ${
                    status === 'solved'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-100'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-100'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-extrabold text-sm text-white mb-1">
                    {status === 'solved' && <Check className="w-4 h-4" />}
                    {status === 'solved' ? 'Fixed it' : 'Try again'}
                  </div>
                  {msg}
                  {status === 'solved' && m.reason && (
                    <p className="mt-2 text-zinc-300">
                      <b className="text-zinc-100">In the game:</b> {m.reason}
                    </p>
                  )}
                  {status === 'solved' && (
                    <div className="mt-2">
                      <ConsequenceList fen={m.fenBefore} playedUci={m.uci} replyPv={m.replyPv} bestUci={m.bestMoveUci} reason={m.reason} />
                    </div>
                  )}
                </div>
              )
            )}

            <div className="flex flex-wrap gap-2">
              {status === 'ask' && (
                <button
                  onClick={() => setHint(true)}
                  className="px-3.5 py-2.5 rounded-xl bg-[#262522] hover:bg-[#33312d] text-sm font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Lightbulb className="w-3.5 h-3.5" /> Hint
                </button>
              )}
              {status === 'ask' && (
                <button
                  onClick={() => fail(`Skipped. The best move was ${m.bestMoveSan ?? best}.`)}
                  className="px-3.5 py-2.5 rounded-xl bg-[#262522] hover:bg-[#33312d] text-sm font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Show me
                </button>
              )}
              {(status === 'solved' || status === 'failed') && (
                <button
                  onClick={next}
                  className="px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-sm font-extrabold flex items-center gap-1.5 cursor-pointer"
                >
                  {idx + 1 < mistakes.length ? 'Next mistake' : 'Finish'} <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
