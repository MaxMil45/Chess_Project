import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Heart, Timer } from 'lucide-react';
import { TAG_LABEL } from '../review/gameStats';
import { useReviewedGames } from '../review/useReviewedGames';
import { countPlay } from './arcadeStore';
import { poolSearch, turnOf } from './engine';
import { HistoryLoader } from './HistoryLoader';
import { findMoments, firstTrySkill, fixedCount, loadProgress, pickRun, recordAttempt, saveProgress, type PickedMoment, type RunKind } from './moments';
import { HEARTS, MOVES_PER_MOMENT, SecondChanceRun, type MomentResult } from './momentRun';
import { PlayBoard } from './PlayBoard';
import { btn, Clock, FlipHelp, GameLayout, MoveBadge, NoteBox, primary, squares, Stat, boardBadge, VerdictPicker } from './ui';

const RESULT: Record<MomentResult, { label: string; className: string }> = {
  solved: { label: 'Solved', className: 'text-[#9ad163]' },
  late: { label: 'Too slow', className: 'text-amber-300' },
  close: { label: 'Close', className: 'text-amber-300' },
  missed: { label: 'Comes back', className: 'text-rose-300' },
  helped: { label: 'Needed help', className: 'text-rose-300' },
};

export const SecondChance: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const saved = useReviewedGames();
  const moments = useMemo(() => findMoments(saved), [saved]);
  const [progress, setProgress] = useState(loadProgress);
  const [round, setRound] = useState<{ n: number; picks: PickedMoment[]; kind: RunKind } | null>(null);
  const [nothing, setNothing] = useState('');

  const mistakes = moments.filter((m) => m.kind === 'mistake');
  const low = mistakes.filter((m) => m.lowTime).length;
  const repeated = mistakes.filter((m) => m.times > 1).length;
  const skill = firstTrySkill(progress);

  const begin = (kind: RunKind) => {
    const now = loadProgress();
    setProgress(now);
    const picks = pickRun(moments, now, kind, Date.now(), Math.random);
    setNothing(picks.length ? '' : 'Nothing is due right now. Solved moments come back after three days. Search more games to find new ones.');
    setRound(picks.length ? { n: (round?.n ?? 0) + 1, picks, kind } : null);
  };

  if (round) {
    return (
      <Run
        key={round.n}
        picks={round.picks}
        onAgain={() => begin(round.kind)}
        onLeave={() => {
          setProgress(loadProgress());
          setRound(null);
        }}
      />
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
      <div className="max-w-lg mx-auto space-y-5">
        <button onClick={onBack} className="text-xs font-bold text-zinc-400 hover:text-white flex items-center gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> All games
        </button>
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Heart className="w-6 h-6 text-[#81b64c]" /> Second Chance
          </h1>
          <p className="text-sm text-zinc-300 mt-1">Go back to the moments where your own games went wrong, and win them this time.</p>
        </div>
        <ul className="space-y-2 text-sm text-zinc-300 list-disc pl-5">
          <li>Each run is up to five moments from your games. Play {MOVES_PER_MOMENT} good moves to get through one.</li>
          <li>Make a mistake and the board flips: find the punishment, then find a better move.</li>
          <li>You have {HEARTS} hearts. You only lose one when you need to be shown the piece.</li>
          <li>One moment may be a position you got right. Don’t assume something is wrong.</li>
          <li>Solve a moment twice, three days apart, and it counts as fixed.</li>
        </ul>

        {mistakes.length > 0 && (
          <>
            <div className="flex gap-2">
              <Stat label="Mistakes found in your games" value={mistakes.length} />
              <Stat label="Fixed" value={fixedCount(progress)} />
              <Stat label="New ones solved first time" value={skill.of ? `${skill.solved} of ${skill.of}` : '–'} />
            </div>
            {repeated > 0 && (
              <p className="text-xs text-zinc-400">
                {repeated === 1 ? 'One position went' : `${repeated} positions went`} wrong in more than one game. Those come first.
              </p>
            )}
            <div className="space-y-2">
              <button className={`${primary} w-full py-3 text-sm`} onClick={() => begin('normal')}>
                Play
              </button>
              <button className={`${btn} w-full py-3 text-sm`} disabled={low === 0} onClick={() => begin('clock')}>
                <Timer className="w-4 h-4" /> Low on time{low === 0 ? ' (no such moments found yet)' : ''}
              </button>
              {low > 0 && (
                <p className="text-xs text-zinc-400">
                  Low on time uses {low === 1 ? 'the one mistake' : `the ${low} mistakes`} you made with 20 seconds or less, and gives you a 20-second clock.
                </p>
              )}
              {nothing && <p className="text-xs text-amber-200">{nothing}</p>}
            </div>
          </>
        )}

        <div className="rounded-xl bg-[#21201d] border border-white/[0.07] p-3 space-y-2">
          <p className="text-xs text-zinc-300">
            {saved.length === 0
              ? 'First, let’s search your games for the moments that cost you.'
              : `${saved.length} game${saved.length === 1 ? '' : 's'} searched so far. More games give more moments.`}
          </p>
          <HistoryLoader saved={saved} prominent={mistakes.length === 0} />
        </div>
      </div>
    </div>
  );
};

const Run: React.FC<{ picks: PickedMoment[]; onAgain: () => void; onLeave: () => void }> = ({ picks, onAgain, onLeave }) => {
  const [run, setRun] = useState<SecondChanceRun | null>(null);
  useEffect(() => {
    const r = new SecondChanceRun({
      picks,
      search: poolSearch,
      onResult: (m, solved, clocked) => saveProgress(recordAttempt(loadProgress(), m, solved, clocked, Date.now())),
    });
    setRun(r);
    void r.start();
    return () => r.dispose();
    // One mount is one run; the parent changes the key for the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return run ? <Play run={run} total={picks.length} onAgain={onAgain} onLeave={onLeave} /> : null;
};

const Play: React.FC<{ run: SecondChanceRun; total: number; onAgain: () => void; onLeave: () => void }> = ({
  run,
  total,
  onAgain,
  onLeave,
}) => {
  const s = useSyncExternalStore(run.subscribe, run.getState);
  const m = run.moment;
  const active = s.phase === 'you' || s.phase === 'flip';
  const over = s.phase === 'over';
  useEffect(() => {
    if (over) countPlay('second');
  }, [over]);

  if (over) {
    const solved = s.results.filter((r) => r.result === 'solved').length;
    const skill = firstTrySkill(loadProgress());
    return (
      <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
        <div className="max-w-lg mx-auto space-y-4">
          <h1 className="text-2xl font-extrabold text-white">
            {s.hearts <= 0 ? 'Out of hearts' : 'Run complete'}: {solved} of {s.results.length} solved
          </h1>
          <div className="flex gap-2">
            <Stat label="Accuracy this run" value={s.accuracy === null ? '–' : `${Math.round(s.accuracy)}%`} />
            <Stat label="Fixed for good" value={fixedCount(loadProgress())} />
            <Stat label="New ones solved first time" value={skill.of ? `${skill.solved} of ${skill.of}` : '–'} />
          </div>
          <ul className="space-y-1.5">
            {s.results.map(({ moment, result }) => (
              <li key={moment.id} className="px-3 py-2 rounded-lg bg-[#21201d] border border-white/[0.05] flex items-center justify-between gap-2 text-xs">
                <span className="text-zinc-200">
                  vs {moment.opponent}, move {moment.moveNo}
                  <span className="text-zinc-500">
                    {' · '}
                    {moment.kind === 'good' ? 'you got this one right in the game' : moment.tag ? TAG_LABEL[moment.tag] : ''}
                    {moment.times > 1 ? ` · happened ${moment.times} times` : ''}
                  </span>
                </span>
                <span className={`font-bold shrink-0 ${RESULT[result].className}`}>{RESULT[result].label}</span>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button className={`${primary} flex-1 py-3 text-sm`} onClick={onAgain}>
              Next run
            </button>
            <button className={`${btn} flex-1`} onClick={onLeave}>
              Leave
            </button>
          </div>
          <VerdictPicker id="second" />
        </div>
      </div>
    );
  }

  return (
    <GameLayout
      board={
        <PlayBoard
          color={m.color}
          flipped={s.flip !== null}
          opponent={m.opponent}
          trail={run.trail()}
          canLookBack={active || s.phase === 'done'}
          clock={s.clocked && <Clock left={s.clock.left} since={s.clock.since} />}
          stage={{
            fen: s.fen,
            interactive: active,
            allowedColor: active ? turnOf(s.fen) : 'both',
            lastMove: s.lastMove,
            onMove: (from, to, promotion) => void run.play(from, to, promotion),
            highlightedSquares: squares(s.flip?.danger ?? [], s.flip?.help ?? s.help),
            badge: s.flip ? null : boardBadge(s.badge, s.fen, m.color),
          }}
        />
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-base font-extrabold text-white">
          Moment {s.index + 1} of {total}
        </h1>
        <span className="flex gap-1" role="img" aria-label={`${s.hearts} of ${HEARTS} hearts left`}>
          {Array.from({ length: HEARTS }, (_, i) => (
            <Heart key={i} className={`w-5 h-5 ${i < s.hearts ? 'text-rose-400 fill-rose-400' : 'text-zinc-600'}`} />
          ))}
        </span>
      </div>
      <p className="text-xs text-zinc-400">
        vs {m.opponent} · {new Date(m.playedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })} · move {m.moveNo} · you were{' '}
        {m.color === 'w' ? 'White' : 'Black'}
      </p>
      <NoteBox note={s.note} />
      {s.flip ? <FlipHelp flip={s.flip} /> : <MoveBadge badge={s.badge} />}
      <div className="flex gap-2">
        <Stat label="Good moves" value={`${s.movesDone} of ${MOVES_PER_MOMENT}`} />
        <Stat label="Accuracy" value={s.accuracy === null ? '–' : `${Math.round(s.accuracy)}%`} />
      </div>
      {s.phase === 'done' && (
        <button className={`${primary} w-full py-3 text-sm`} onClick={() => void run.next()} autoFocus>
          {run.isLast ? 'See how you did' : 'Next moment'}
        </button>
      )}
      <button className={`${btn} w-full`} onClick={onLeave}>
        Leave
      </button>
    </GameLayout>
  );
};
