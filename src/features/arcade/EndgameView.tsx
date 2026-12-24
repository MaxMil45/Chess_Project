import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Crown, Lightbulb, Star } from 'lucide-react';
import { useReviewedGames } from '../review/useReviewedGames';
import { countPlay } from './arcadeStore';
import { EndgameRun, HOLD_MOVES } from './endgameRun';
import {
  ENDING,
  lessonOrder,
  lessonTask,
  loadEndgames,
  saveEndgame,
  studyEndgames,
  suggest,
  type EndgameReport,
  type EndgameTask,
  type OwnEnding,
} from './endgames';
import { poolSearch } from './engine';
import { HistoryLoader } from './HistoryLoader';
import { PlayBoard } from './PlayBoard';
import { btn, GameLayout, NoteBox, primary, squares, Stat } from './ui';

const Stars: React.FC<{ n: number; big?: boolean }> = ({ n, big }) => (
  <span className="flex gap-0.5 shrink-0" role="img" aria-label={`${n} of 3 stars`}>
    {[1, 2, 3].map((i) => (
      <Star key={i} className={`${big ? 'w-8 h-8' : 'w-4 h-4'} ${i <= n ? 'text-amber-300 fill-amber-300' : 'text-zinc-600'}`} />
    ))}
  </span>
);

const RESULT = { win: 'won', draw: 'drew', loss: 'lost' } as const;
const story = (o: OwnEnding) =>
  o.winLost ? `You were winning and ${RESULT[o.result]}` : o.result === 'win' ? 'You won, but nearly let it go' : `It was playable and you ${RESULT[o.result]}`;
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** What the player's games say about their endgames, in a sentence or two. */
function verdict(r: EndgameReport): string {
  if (r.reached === 0) return `None of your ${r.games} searched games reached an endgame yet. Start with the lessons below.`;
  const start = `${r.reached} of your ${r.games} searched games reached an endgame.`;
  const lost = r.types.reduce((n, t) => n + t.winsLost, 0);
  const top = r.types[0];
  if (top.cost < 0.25) return `${start} You got about what you deserved from them. Nice!`;
  return `${start} ${lost > 0 ? `In ${lost} of them you were winning and didn’t win.` : ''} ${ENDING[top.type].name} cost you the most, so start there.`;
}

export const EndgameView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const saved = useReviewedGames();
  const report = useMemo(() => studyEndgames(saved), [saved]);
  const [progress, setProgress] = useState(loadEndgames);
  const [round, setRound] = useState<{ n: number; task: EndgameTask } | null>(null);
  const [all, setAll] = useState(false);
  const lessons = useMemo(() => lessonOrder(report), [report]);

  const play = (task: EndgameTask) => setRound((r) => ({ n: (r?.n ?? 0) + 1, task }));
  const next = (last: string | null) => suggest(report, loadEndgames(), last, Date.now(), Math.random);

  if (round) {
    const { task } = round;
    return (
      <Play
        key={round.n}
        task={task}
        onAgain={() => {
          const lesson = lessons.find((l) => l.lesson.id === task.id)?.lesson;
          play(lesson ? lessonTask(lesson, Math.random) : task);
        }}
        onNext={() => play(next(task.id))}
        onLeave={() => {
          setProgress(loadEndgames());
          setRound(null);
        }}
      />
    );
  }

  const row = 'w-full text-left px-3 py-2.5 rounded-lg bg-[#21201d] hover:bg-[#2a2925] border border-white/[0.06] flex items-center justify-between gap-3 cursor-pointer';
  const tasks = all ? report.tasks : report.tasks.slice(0, 5);
  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-8">
      <div className="max-w-2xl mx-auto space-y-5">
        <button onClick={onBack} className="text-xs font-bold text-zinc-400 hover:text-white flex items-center gap-1.5 cursor-pointer">
          <ArrowLeft className="w-4 h-4" /> Arcade
        </button>
        <div>
          <h1 className="text-2xl font-extrabold text-white flex items-center gap-2.5">
            <Crown className="w-6 h-6 text-[#81b64c]" /> Endgames
          </h1>
          <p className="text-sm text-zinc-300 mt-1">
            Play each one to the end. If a move lets it slip, you see why and try again. No clock and no lives.
          </p>
        </div>

        {report.games > 0 && <p className="text-sm text-zinc-200">{verdict(report)}</p>}
        <button className={`${primary} w-full py-3 text-base`} onClick={() => play(next(null))}>
          Play what I need most
        </button>

        {report.tasks.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-base font-extrabold text-white">From your games</h2>
            {tasks.map((t) => (
              <button key={t.id} className={row} onClick={() => play(t)}>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-zinc-100">{story(t.own!)}</span>
                  <span className="block text-xs text-zinc-400">
                    {ENDING[t.own!.type].name} · vs {t.own!.opponent}, move {t.own!.moveNo} · {day(t.own!.playedAt)}
                  </span>
                </span>
                <Stars n={progress[t.id]?.stars ?? 0} />
              </button>
            ))}
            {report.tasks.length > 5 && (
              <button className="text-xs font-bold text-zinc-300 hover:text-white underline underline-offset-2 cursor-pointer" onClick={() => setAll(!all)}>
                {all ? 'Show fewer' : `Show all ${report.tasks.length}`}
              </button>
            )}
          </section>
        )}

        <section className="space-y-2">
          <h2 className="text-base font-extrabold text-white">Lessons</h2>
          {lessons.map(({ lesson, because }) => (
            <button key={lesson.id} className={row} onClick={() => play(lessonTask(lesson, Math.random))}>
              <span className="min-w-0">
                <span className="block text-sm font-bold text-zinc-100">{lesson.title}</span>
                {because && <span className="block text-xs text-[#9ad163]">Suggested by your games: {ENDING[because].name.toLowerCase()}</span>}
              </span>
              <Stars n={progress[lesson.id]?.stars ?? 0} />
            </button>
          ))}
        </section>

        <div className="rounded-xl bg-[#21201d] border border-white/[0.07] p-3 space-y-2">
          <p className="text-xs text-zinc-300">
            {report.games === 0
              ? 'Let it search your games, and it will suggest endgames you went wrong in.'
              : `${report.games} game${report.games === 1 ? '' : 's'} searched. More games give better suggestions.`}
          </p>
          <HistoryLoader saved={saved} prominent={false} />
        </div>
      </div>
    </div>
  );
};

interface PlayProps {
  task: EndgameTask;
  onAgain: () => void;
  onNext: () => void;
  onLeave: () => void;
}

const Play: React.FC<PlayProps> = (props) => {
  const [run, setRun] = useState<EndgameRun | null>(null);
  // Created in an effect, so a run that is thrown away is always stopped too.
  useEffect(() => {
    const r = new EndgameRun({
      task: props.task,
      search: poolSearch,
      onDone: (stars) => {
        saveEndgame(props.task.id, stars);
        countPlay('endgame');
      },
    });
    setRun(r);
    void r.start();
    return () => r.dispose();
    // One mount is one run; the parent changes the key for the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return run ? <Board run={run} {...props} /> : null;
};

const Board: React.FC<PlayProps & { run: EndgameRun }> = ({ run, task, onAgain, onNext, onLeave }) => {
  const s = useSyncExternalStore(run.subscribe, run.getState);
  const you = s.phase === 'you';
  const { own } = task;
  return (
    <GameLayout
      board={
        <PlayBoard
          color={task.color}
          flipped={false}
          opponent={own?.opponent ?? 'Bot'}
          trail={run.trail()}
          captured={Boolean(own)}
          canLookBack={you || s.phase === 'over'}
          stage={{
            fen: s.fen,
            interactive: you,
            allowedColor: task.color,
            lastMove: s.lastMove,
            onMove: (from, to, promotion) => void run.play(from, to, promotion),
            highlightedSquares: squares([], s.help),
          }}
        />
      }
    >
      <div>
        <h1 className="text-lg font-extrabold text-white">{task.title}</h1>
        {own && (
          <p className="text-xs text-zinc-400">
            {ENDING[own.type].name} · move {own.moveNo} · {story(own)}
          </p>
        )}
      </div>
      <NoteBox note={s.note} />
      {s.result ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <Stars n={s.result.stars} big />
            <span className="text-xs text-zinc-400 text-right">
              {s.result.stars === 3
                ? 'No slips and no help.'
                : s.result.won
                  ? 'Three stars means no slips and nothing shown.'
                  : 'Try it once more.'}
            </span>
          </div>
          {own && (
            <p className="text-sm text-zinc-200">
              In your real game you played <b>{own.played}</b> here{own.drop > 0 ? ', and that let it slip.' : '.'}
            </p>
          )}
          <button className={`${primary} w-full py-3 text-sm`} onClick={s.result.won ? onNext : onAgain}>
            {s.result.won ? 'Next endgame' : 'Try again'}
          </button>
          <button className={`${btn} w-full`} onClick={s.result.won ? onAgain : onNext}>
            {s.result.won ? 'Play it again' : 'Next endgame'}
          </button>
        </>
      ) : (
        <>
          <button className={`${btn} w-full py-3 text-sm`} disabled={!you || s.hint >= 3} onClick={() => run.hint()}>
            <Lightbulb className="w-4 h-4" /> {s.hint === 0 ? 'Give me a hint' : s.hint === 1 ? 'Show me the piece' : s.hint === 2 ? 'Show me where it goes' : 'That is every hint'}
          </button>
          <div className="rounded-lg bg-[#21201d] border border-white/[0.07] px-3 py-2.5 text-sm text-zinc-200">
            <span className="font-bold text-white">Remember: </span>
            {task.idea}
          </div>
          <div className="flex gap-2">
            <Stat label={s.goal === 'hold' ? 'Safe moves' : 'Moves'} value={s.goal === 'hold' ? `${s.moves} of ${HOLD_MOVES}` : s.moves} />
            <Stat label="Slips" value={s.slips} />
            {s.goal === 'win' && <Stat label="Checkmate in" value={s.mateIn ?? '–'} />}
          </div>
        </>
      )}
      <button className={`${btn} w-full`} onClick={onLeave}>
        Leave
      </button>
    </GameLayout>
  );
};
