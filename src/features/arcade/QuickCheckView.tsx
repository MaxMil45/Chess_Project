import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Lightbulb, ScanEye } from 'lucide-react';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { useAppStore } from '../../store/useAppStore';
import { useReviewedGames } from '../review/useReviewedGames';
import { countPlay } from './arcadeStore';
import { poolSearch } from './engine';
import { HistoryLoader } from './HistoryLoader';
import { loadProgress, recordAttempt, saveProgress } from './moments';
import { PlayBoard } from './PlayBoard';
import { findChecks, pickRun, RUN_LENGTH, type Check, type PickedRun } from './quickCheck';
import { QuickCheckRun, type Result } from './quickCheckRun';
import { btn, GameLayout, NoteBox, primary, squares, Stat, VerdictPicker } from './ui';

const KEY = 'kf-quick-check';
const SKY = '#38bdf8';
const RED = '#ef4444';
const GREEN = '#81b64c';

const from = (c: Check) =>
  `vs ${c.opponent}, ${new Date(c.playedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, move ${c.moveNo}`;

export const QuickCheck: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const saved = useReviewedGames();
  const checks = useMemo(() => findChecks(saved), [saved]);
  const [round, setRound] = useState<{ n: number; run: PickedRun } | null>(null);
  const [nothing, setNothing] = useState(false);

  const begin = () => {
    const run = pickRun(checks, loadProgress(KEY), Date.now(), Math.random);
    const any = run.questions.length > 0;
    setNothing(!any);
    setRound(any ? { n: (round?.n ?? 0) + 1, run } : null);
  };

  if (round) return <Run key={round.n} run={round.run} onAgain={begin} onLeave={() => setRound(null)} />;

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
      <div className="max-w-lg mx-auto space-y-5">
        <button onClick={onBack} className="text-xs font-bold text-zinc-400 hover:text-white flex items-center gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> All games
        </button>
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <ScanEye className="w-6 h-6 text-[#81b64c]" /> Quick Check
          </h1>
          <p className="text-sm text-zinc-300 mt-1">{RUN_LENGTH} positions from your own games. Look before you answer. There is no clock.</p>
        </div>
        <ul className="space-y-2 text-sm text-zinc-300 list-disc pl-5">
          <li>
            <b className="text-white">Is this safe?</b> The arrow is a move you played.
          </li>
          <li>
            <b className="text-white">Did they slip?</b> Your opponent has just moved.
          </li>
          <li>Often nothing is wrong. Don’t assume there is a trick.</li>
        </ul>
        {checks.some((c) => c.trap) && (
          <button className={`${primary} w-full py-3 text-sm`} onClick={begin}>
            Play
          </button>
        )}
        {nothing && <p className="text-xs text-amber-200">Nothing is due right now. Search more games to find new positions.</p>}
        <div className="rounded-xl bg-[#21201d] border border-white/[0.07] p-3 space-y-2">
          <p className="text-xs text-zinc-300">
            {saved.length === 0
              ? 'First, let’s search your games for positions.'
              : `${saved.length} game${saved.length === 1 ? '' : 's'} searched so far. More games give more positions.`}
          </p>
          <HistoryLoader saved={saved} prominent={!checks.some((c) => c.trap)} />
        </div>
      </div>
    </div>
  );
};

const Run: React.FC<{ run: PickedRun; onAgain: () => void; onLeave: () => void }> = ({ run: picked, onAgain, onLeave }) => {
  const [run, setRun] = useState<QuickCheckRun | null>(null);
  useEffect(() => {
    const r = new QuickCheckRun({
      run: picked,
      search: poolSearch,
      onResult: (c, right) => saveProgress(recordAttempt(loadProgress(KEY), { id: c.id, kind: 'mistake' }, right, false, Date.now()), KEY),
    });
    setRun(r);
    void r.start();
    return () => r.dispose();
    // One mount is one run; the parent changes the key for the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return run ? <Play run={run} onAgain={onAgain} onLeave={onLeave} /> : null;
};

const Play: React.FC<{ run: QuickCheckRun; onAgain: () => void; onLeave: () => void }> = ({ run, onAgain, onLeave }) => {
  const s = useSyncExternalStore(run.subscribe, run.getState);
  const title = useRef<HTMLHeadingElement>(null);
  const board = useRef<HTMLDivElement>(null);
  /** Was the last button pressed with a key? Then focus must follow, because that button is gone. */
  const byKey = useRef(false);
  /** Stops the second tap of a double-tap on Show me or Skip from pressing Next right away. */
  const prevPhase = useRef(s.phase);
  const nextGuardUntil = useRef(0);
  const { phase } = s;
  useEffect(() => {
    if ((prevPhase.current === 'find' || prevPhase.current === 'judging') && phase === 'done') {
      nextGuardUntil.current = Date.now() + 400;
    }
    prevPhase.current = phase;
    if (!byKey.current) return;
    // The question is focused, never one of its answers.
    if (phase === 'ask') title.current?.focus();
    if (phase === 'tap' || phase === 'win' || phase === 'find') board.current?.querySelector<HTMLElement>('[aria-roledescription="chess board"]')?.focus();
  }, [phase]);
  const over = phase === 'over';
  useEffect(() => {
    if (over) countPlay('check');
  }, [over]);

  if (over) return <Summary results={s.results} onAgain={onAgain} onLeave={onLeave} />;
  const c = s.check;
  const act = (fn: () => void) => (e: React.MouseEvent) => {
    byKey.current = e.detail === 0;
    fn();
  };
  const finding = phase === 'find' || phase === 'judging';
  const count = s.again ? 'Once more' : s.number > 0 ? `${s.number} of ${s.total}` : '';
  const answers = c?.kind === 'slip' ? ['Nothing there', 'I can win something'] : ['Safe', 'Not safe'];
  return (
    <GameLayout
      board={
        // On a short phone the board gives up a little room, so both answers are on screen with it.
        <div ref={board} className="mx-auto max-w-[max(15rem,calc(100dvh-21rem))] lg:max-w-none">
          <PlayBoard
            color={c?.color ?? 'w'}
            flipped={false}
            // Who it was and when could remind the player how it went, so that comes after the answer.
            opponent="Opponent"
            trail={run.trail()}
            canLookBack={phase === 'ask' || phase === 'done'}
            stage={{
              fen: s.fen,
              interactive: phase === 'win' || phase === 'find',
              allowedColor: c?.color ?? 'both',
              lastMove: s.lastMove,
              customArrows: s.arrow ? [{ from: s.arrow[0], to: s.arrow[1], color: SKY }] : [],
              highlightedSquares: squares(s.danger, s.help),
              onSquareClick: phase === 'tap' ? (sq) => run.tap(sq) : undefined,
              onMove: (a, b, promotion) => void (phase === 'find' ? run.playSafe(a, b, promotion) : run.play(a, b, promotion)),
            }}
          />
        </div>
      }
    >
      {/* On a phone the note below says it all, so this is only read aloud there. */}
      <div className="max-lg:sr-only flex items-baseline justify-between gap-3">
        <h1 ref={title} tabIndex={-1} className="text-base font-extrabold text-white outline-none">
          {!c ? 'Quick Check' : finding ? 'Find a safe move' : c.kind === 'safe' ? 'Is this safe?' : 'Did they slip?'}
        </h1>
        <span className="text-xs text-zinc-400 shrink-0">{count}</span>
      </div>
      <NoteBox note={s.note} />
      {phase === 'done' ? (
        <>
          {s.canFind ? (
            <div className="grid grid-cols-[2fr_1fr] gap-2">
              <button className={`${primary} py-3.5 text-sm`} onClick={act(() => run.findSafe())} autoFocus>
                Now find a safe one
              </button>
              <button className={`${btn} py-3.5 text-sm`} onClick={act(() => void run.next())}>
                Skip
              </button>
            </div>
          ) : (
            <button
              className={`${primary} w-full py-3.5 text-sm`}
              onClick={act(() => {
                if (Date.now() < nextGuardUntil.current) return;
                void run.next();
              })}
              autoFocus
            >
              {run.isLast ? 'See how you did' : 'Next'}
            </button>
          )}
          {c && <p className="text-xs text-zinc-400">{from(c)}</p>}
        </>
      ) : finding ? (
        <div className="flex gap-2">
          <button
            className={`${btn} flex-1 py-3 text-sm`}
            onClick={act(() => {
              nextGuardUntil.current = Date.now() + 400;
              run.showSafe();
            })}
          >
            <Lightbulb className="w-4 h-4" /> Show me
          </button>
          <button className={`${btn} flex-1 py-3 text-sm`} onClick={act(() => void run.next())}>
            Skip
          </button>
        </div>
      ) : (
        phase !== 'tap' &&
        phase !== 'win' && (
          <div className="grid grid-cols-2 gap-2">
            {answers.map((label, i) => (
              <button key={label} className={`${btn} py-3.5 text-sm`} disabled={phase !== 'ask'} onClick={act(() => run.answer(i === 1))}>
                {label}
              </button>
            ))}
          </div>
        )
      )}
      <div className="flex items-center gap-3">
        <button className={`${btn} flex-1 min-h-[40px]`} onClick={onLeave}>
          Leave
        </button>
        <span aria-hidden="true" className="text-xs text-zinc-400 lg:hidden">
          {count}
        </span>
      </div>
    </GameLayout>
  );
};

const PICTURES = 4;

const Summary: React.FC<{ results: Result[]; onAgain: () => void; onLeave: () => void }> = ({ results, onAgain, onLeave }) => {
  const { boardTheme } = useAppStore();
  const missed = results.filter((r) => !r.right);
  const of = (kind: Check['kind']) => {
    const traps = results.filter((r) => r.ready.check.trap && r.ready.check.kind === kind);
    return `${traps.filter((r) => r.right).length} of ${traps.length}`;
  };
  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
      <div className="max-w-lg mx-auto space-y-4">
        <h1 className="text-2xl font-extrabold text-white">
          {results.length === 0 ? 'No position held up this time' : `${results.length - missed.length} of ${results.length} right`}
        </h1>
        <div className="flex gap-2">
          <Stat label="Dangers you saw" value={of('safe')} />
          <Stat label="Gifts you took" value={of('slip')} />
          <Stat label="False alarms" value={missed.filter((r) => !r.ready.check.trap).length} />
        </div>
        {missed.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-bold text-zinc-200">Take these pictures with you</h2>
            <ul className="grid grid-cols-2 gap-3">
              {missed.slice(0, PICTURES).map(({ ready: { check: c, line, story } }) => (
                <li key={c.id} className="space-y-1.5">
                  <ChessBoardStage
                    fen={c.fenAfter}
                    orientation={c.color === 'w' ? 'white' : 'black'}
                    theme={boardTheme}
                    lastMove={[c.uci.slice(0, 2), c.uci.slice(2, 4)]}
                    customArrows={[{ from: line[0].slice(0, 2), to: line[0].slice(2, 4), color: !c.trap ? SKY : c.kind === 'safe' ? RED : GREEN }]}
                  />
                  <p className="text-xs text-zinc-300">
                    <b className="text-white">
                      {c.san}
                      {c.kind === 'slip' ? (c.trap ? ' was a slip.' : ' gave nothing away.') : c.trap ? ' was not safe.' : ' was safe.'}
                    </b>{' '}
                    {c.kind === 'safe' && c.trap ? `They play ${story}` : story}
                  </p>
                </li>
              ))}
            </ul>
            <p className="text-xs text-zinc-400">{missed.length === 1 ? 'It comes' : 'They come'} back in a later run.</p>
          </section>
        )}
        <div className="flex gap-2">
          <button className={`${primary} flex-1 py-3 text-sm`} onClick={onAgain}>
            Next run
          </button>
          <button className={`${btn} flex-1 min-h-[40px]`} onClick={onLeave}>
            Leave
          </button>
        </div>
        <VerdictPicker id="check" />
      </div>
    </div>
  );
};
