import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { Flag, Heart, TriangleAlert } from 'lucide-react';
import type { Color } from '../../types/chess';
import { countPlay } from './arcadeStore';
import type { Level } from './bot';
import { other, poolSearch, turnOf } from './engine';
import { Match, RESCUES, type MatchState, type Moment, type Note } from './match';
import { loadProgress, recordAttempt, saveProgress } from './moments';
import { PlayBoard } from './PlayBoard';
import { accuracyTrend, bestScore, loadQuick, movePoints, QUICK_MOVES, saveQuick, type QuickSeconds, type QuickStart } from './quick';
import { boardBadge, btn, Clock, FlipHelp, GameLayout, MoveBadge, NoteBox, primary, squares, Stat, VerdictPicker } from './ui';

interface Props {
  name: string;
  color: Color;
  level: Level;
  quick?: { start: QuickStart; seconds: QuickSeconds };
  onAgain: () => void;
  onLeave: () => void;
}

export const MatchGame: React.FC<Props> = (props) => {
  const [match, setMatch] = useState<Match | null>(null);
  // Created in an effect, so a game that is thrown away is always stopped too.
  useEffect(() => {
    const m = new Match({
      color: props.color,
      level: props.level,
      search: poolSearch,
      quick: props.quick && {
        ...props.quick,
        onMoment: (solved) => {
          const old = props.quick?.start.moment;
          if (old?.kind === 'mistake') saveProgress(recordAttempt(loadProgress(), old, solved, false, Date.now()));
        },
      },
    });
    setMatch(m);
    void m.start();
    return () => m.dispose();
    // One mount is one game; the parent changes the key for the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return match ? <Board match={match} {...props} /> : null;
};

const defaultNote = (s: MatchState): Note => {
  if (s.result) return { tone: 'info', text: s.result.text };
  if (s.phase === 'you') return { tone: 'info', text: 'Your move.' };
  return { tone: 'info', text: s.phase === 'checking' ? 'Checking…' : 'The bot is thinking…' };
};

const Board: React.FC<Props & { match: Match }> = ({ match, name, color, quick, onAgain, onLeave }) => {
  const s = useSyncExternalStore(match.subscribe, match.getState);
  const finished = s.result !== null;
  useEffect(() => {
    if (finished) countPlay(quick ? 'quick' : 'flip');
  }, [finished, quick]);

  const replayed = s.replay ? s.moments[s.replay.index] : null;
  const side = s.flip || replayed?.kind === 'slip' ? other(color) : color;
  const replayOpen = s.phase === 'replay' && !s.replay?.solved && !s.replay?.shown;
  const mover = s.phase === 'you' || s.phase === 'flip' ? side : replayOpen ? turnOf(s.fen) : null;
  const note = s.note ?? defaultNote(s);

  return (
    <GameLayout
      board={
        <PlayBoard
          color={color}
          flipped={side !== color}
          opponent={quick?.start.moment?.opponent ?? 'Bot'}
          trail={match.trail()}
          canLookBack={!s.replay && s.phase !== 'intro' && (s.phase === 'you' || s.phase === 'flip' || finished)}
          clock={quick && <Clock left={s.clock.left} since={s.clock.since} />}
          stage={{
            fen: s.fen,
            interactive: mover !== null,
            allowedColor: mover ?? 'both',
            lastMove: s.lastMove,
            onMove: (from, to, promotion) => void match.play(from, to, promotion),
            highlightedSquares: squares([...s.danger, ...(s.flip?.danger ?? [])], s.flip?.help ?? []),
            badge: side === color && !s.replay ? boardBadge(s.badge, s.fen, color) : null,
          }}
        />
      }
    >
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-extrabold text-white">{name}</h1>
        {quick ? (
          <span className="flex gap-1" role="img" aria-label={`${s.rescues} of ${RESCUES} lives left`}>
            {Array.from({ length: RESCUES }, (_, i) => (
              <Heart key={i} className={`w-5 h-5 ${i < s.rescues ? 'text-rose-400 fill-rose-400' : 'text-zinc-600'}`} />
            ))}
          </span>
        ) : (
          <span className="text-xs text-zinc-400">You play {color === 'w' ? 'White' : 'Black'}</span>
        )}
      </div>
      {quick && !finished && (
        <div className="flex items-center gap-3 rounded-xl bg-[#21201d] border border-white/[0.07] px-3.5 py-2.5">
          <span className="text-3xl font-black text-white tabular-nums">{s.score}</span>
          {s.gain && (
            <span key={s.gain.n} className="kf-gain text-lg font-extrabold text-[#9ad163]" aria-hidden="true">
              +{s.gain.points}
            </span>
          )}
          <span className="ml-auto text-right text-xs text-zinc-400 leading-snug">
            <span className="block font-bold text-zinc-100">
              {s.run > 0 ? `${s.run} good in a row` : 'Start a streak'}
            </span>
            next good move +{movePoints(s.run + 1)}
          </span>
        </div>
      )}
      <NoteBox note={note} />

      {!finished && (
        <>
          {/* First, so a phone shows it without scrolling. */}
          {s.phase === 'flip' && (
            <button className={`${btn} w-full py-3 text-sm`} onClick={() => void match.callSafe()}>
              It’s safe
            </button>
          )}
          {s.flip ? <FlipHelp flip={s.flip} /> : <MoveBadge badge={s.badge} />}
          <div className="flex gap-2">
            {quick && <Stat label="Moves left" value={`${s.movesLeft} of ${QUICK_MOVES}`} />}
            {!quick && <Stat label="Rescues left" value={`${s.rescues} of ${RESCUES}`} />}
            {!quick && <Stat label="Moves without a mistake" value={s.run} />}
            <Stat label="Accuracy" value={s.accuracy === null ? '–' : `${Math.round(s.accuracy)}%`} />
          </div>
          {s.phase === 'you' && (
            <button className={`${btn} w-full`} onClick={() => match.showDanger()}>
              <TriangleAlert className="w-3.5 h-3.5" /> Which of my pieces are in danger?
            </button>
          )}
          <button className={`${btn} w-full`} onClick={() => (s.phase === 'error' ? onLeave() : match.stop())}>
            <Flag className="w-3.5 h-3.5" /> {s.phase === 'error' ? 'Leave' : 'Stop and see results'}
          </button>
        </>
      )}

      {finished && s.replay && (
        <div className="flex gap-2">
          {replayOpen && (
            <button className={`${btn} flex-1`} onClick={() => match.revealReplay()}>
              Show the answer
            </button>
          )}
          <button className={`${replayOpen ? btn : primary} flex-1`} onClick={() => match.closeReplay()}>
            Back to results
          </button>
        </div>
      )}
      {finished && !s.replay && (
        <Results match={match} s={s} quick={quick} onAgain={onAgain} onLeave={onLeave} />
      )}
    </GameLayout>
  );
};

const KIND: Record<Moment['kind'], string> = { gift: 'Bot’s mistake', slip: 'Your mistake' };
const OUTCOME: Record<Moment['outcome'], string> = { caught: 'Caught', missed: 'Missed' };

const Results: React.FC<{
  match: Match;
  s: MatchState;
  quick?: Props['quick'];
  onAgain: () => void;
  onLeave: () => void;
}> = ({ match, s, quick, onAgain, onLeave }) => {
  const chances = s.moments.filter((m) => m.kind !== 'slip');
  const got = chances.filter((m) => m.outcome !== 'missed').length;
  const slips = s.moments.length - chances.length;
  const fakes = s.decoysRight + s.decoysWrong;
  const replayable = s.moments.map((m, index) => ({ m, index }));
  const first = replayable.find((x) => x.m.outcome === 'missed');

  const again = (
    <div className="flex gap-2">
      <button className={`${primary} flex-1 py-3 text-sm`} onClick={onAgain}>
        Play again
      </button>
      <button className={`${btn} flex-1`} onClick={onLeave}>
        Leave
      </button>
    </div>
  );

  return (
    <div className="space-y-3">
      {quick && <QuickResult s={s} quick={quick} firstMove={match.trail().steps[quick.start.lead.length]?.san} />}
      {quick && again}
      <div className="flex gap-2">
        <Stat label="Bot mistakes you punished" value={`${got} of ${chances.length}`} />
        <Stat label="Accuracy" value={s.accuracy === null ? '–' : `${Math.round(s.accuracy)}%`} />
        <Stat label="Most moves without a mistake" value={s.bestRun} />
        <Stat label="Mistakes that stood" value={slips} />
      </div>
      {s.flips > 0 && (
        <p className="text-xs text-zinc-400">
          You found {s.flipsSolved} of {s.flips} punishment{s.flips === 1 ? '' : 's'} on your own.
        </p>
      )}
      {fakes > 0 && (
        <p className="text-xs text-zinc-400">
          You saw through {s.decoysRight} of {fakes} fake flip{fakes === 1 ? '' : 's'}.
        </p>
      )}
      {replayable.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-xs font-bold text-zinc-300">Moments: tap one to replay it</div>
          <div className="space-y-1 max-h-60 overflow-y-auto">
            {replayable.map(({ m, index }) => (
              <button
                key={index}
                onClick={() => void match.replay(index)}
                className="w-full text-left px-3 py-2 rounded-lg bg-[#21201d] hover:bg-[#2a2925] border border-white/[0.05] flex items-center justify-between gap-2 text-xs cursor-pointer"
              >
                <span className="text-zinc-200">
                  Move {m.moveNo}: {m.san} <span className="text-zinc-500">· {KIND[m.kind]}</span>
                </span>
                {m.kind !== 'slip' && (
                  <span className={m.outcome === 'missed' ? 'text-rose-300' : 'text-[#9ad163]'}>{OUTCOME[m.outcome]}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
      {first && (
        <button className={`${btn} w-full`} onClick={() => void match.replay(first.index)}>
          Replay the first one you missed
        </button>
      )}
      {!quick && again}
      <VerdictPicker id={quick ? 'quick' : 'flip'} />
    </div>
  );
};

/** Score, personal best and how the old mistake went. Mounted once, when the game ends. */
const QuickResult: React.FC<{ s: MatchState; quick: NonNullable<Props['quick']>; firstMove?: string }> = ({ s, quick, firstMove }) => {
  const { seconds, start } = quick;
  const [before] = useState(loadQuick);
  const [row] = useState(() => ({ mode: String(seconds), score: s.score, accuracy: s.accuracy, at: Date.now() }));
  useEffect(() => {
    if (!loadQuick().some((r) => r.at === row.at)) saveQuick(row);
  }, [row]);
  const best = bestScore(before, seconds);
  const trend = accuracyTrend([...before, row]);
  const old = start.moment;
  return (
    <>
      <div className="rounded-xl bg-[#21201d] border border-[#81b64c]/40 px-4 py-3 flex items-end justify-between">
        <div>
          <div className="text-4xl font-black text-white tabular-nums">{s.score}</div>
          <div className="text-xs text-zinc-400">points</div>
        </div>
        <div className={`text-sm font-bold ${s.score > best ? 'text-[#9ad163]' : 'text-zinc-300'}`}>
          {s.score > best ? 'New best!' : `Best: ${best}`}
        </div>
      </div>
      {old && (
        <p className="text-sm text-zinc-200">
          In your real game against {old.opponent} you played <b>{old.played.san}</b>
          {old.kind === 'good' ? ', and that was right.' : ', and it cost you.'}
          {firstMove && firstMove !== old.played.san ? (
            <>
              {' '}
              This time you played <b>{firstMove}</b>.
            </>
          ) : null}
        </p>
      )}
      {trend && (
        <p className="text-xs text-zinc-400">
          Accuracy over your last 5 quick games: {Math.round(trend.now)}%
          {trend.before === null ? '.' : `. The 5 before that: ${Math.round(trend.before)}%.`}
        </p>
      )}
    </>
  );
};
