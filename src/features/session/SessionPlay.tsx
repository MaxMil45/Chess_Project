import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Lightbulb, X } from 'lucide-react';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { loadPuzzleBank, type BankPuzzle } from '../../data/puzzleBank';
import { gradeDueMistake, logDailyActivity } from '../../db/database';
import { enginePool } from '../../engine/enginePool';
import { useAppStore } from '../../store/useAppStore';
import { formatDueRelative } from '../../analysis/spacedRepetition';
import type { NemesisCard, PuzzleAttempt } from '../../types/chess';
import { uciToSan } from '../../utils/chessHelpers';
import { soundFX } from '../../utils/sound';
import { poolSearch } from '../arcade/engine';
import { EndgameRun } from '../arcade/endgameRun';
import type { EndgameTask } from '../arcade/endgames';
import type { Note } from '../arcade/match';
import { FIX_GAP_MS, isLearned, loadProgress, positionKey, recordAttempt, saveProgress, dueAt } from '../arcade/moments';
import { btn, GameLayout, NoteBox, primary, squares } from '../arcade/ui';
import { savePuzzleMiss } from '../tactics/savePuzzleMiss';
import { currentRating, lastSeenAt, loadPuzzleAttempts, recordPuzzleAttempt } from '../tactics/puzzleStats';
import { PATTERNS, prize } from './outcome';
import { loadSessions, saveSession, stayed, stepFen, tallyReturns, type Danger, type OwnMoment, type SessionPlan, type Step, type ThrownWin, type Trend } from './plan';
import { puzzleTask } from './puzzleTask';
import { recallTask } from './recall';
import { Numbers } from './SessionHome';
import { SolveRun, type SolveTask } from './solveRun';
import { threatOf, threatQuestion, type Threat } from './threat';

interface Props {
  plan: SessionPlan;
  trend: Trend | null;
  /** Positions the next session would bring back, with everything saved so far. */
  upNext: () => Set<string>;
  onAgain: () => void;
  onLeave: () => void;
}

const DAY = FIX_GAP_MS / 3;
/** True whatever else is waiting: only three come back per session. */
const MISSED = 'Back in a coming session';

/** Undefined: skipped. */
type Result = boolean | undefined;

const PART: Record<Step['kind'], string> = {
  find: 'From your game',
  safe: 'From your game',
  puzzle: 'Same idea, new position',
  danger: 'Spot the danger',
  finish: 'Finish it',
  recall: 'Back again',
};
const partOf = (s: Step) => (s.back && s.kind !== 'recall' ? `Back again: ${{ find: 'what can you win?', safe: 'what would you play?', danger: 'spot the danger', finish: 'finish it', puzzle: '' }[s.kind]}` : PART[s.kind]);

const lastTime = (c: NemesisCard) =>
  c.yourBadMoveSan === 'missed' ? 'You missed this one before.' : `${c.sourceModule === 'review' ? 'In the game' : 'Last time'} you played ${c.yourBadMoveSan}.`;

const where = (m: OwnMoment) =>
  `vs ${m.opponent} · ${new Date(m.playedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} · move ${m.moveNo}`;

export const SessionPlay: React.FC<Props> = ({ plan, trend, upNext, onAgain, onLeave }) => {
  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<Result[]>([]);
  const [puzzles, setPuzzles] = useState<BankPuzzle[] | null>(null);
  /** When each step comes back, in words. Filled in once it is saved. */
  const [dates, setDates] = useState<Record<number, string>>({});
  const [bankError, setBankError] = useState(false);
  const attempts = useRef<PuzzleAttempt[]>([]);
  const pattern = PATTERNS[plan.pattern];
  const wanted = plan.steps.filter((s) => s.kind === 'puzzle').length;

  useEffect(() => {
    void enginePool.warm(1).catch(() => {});
    let gone = false;
    (async () => {
      const [bank, tried] = await Promise.all([loadPuzzleBank(), loadPuzzleAttempts()]);
      if (gone) return;
      attempts.current = tried;
      const chosen: BankPuzzle[] = [];
      const lastSeen = lastSeenAt(tried);
      const exclude = new Set<string>();
      const asked = new Set(plan.steps.flatMap((s) => stepFen(s) ?? []).map(positionKey));
      for (let i = 0; i < wanted; i++) {
        // The last one is a little harder, to see whether the idea holds.
        const target = currentRating(tried) + (i === wanted - 1 ? 60 : -100);
        const pick = () => bank.pick({ target, themes: PATTERNS[plan.pattern].themes, exclude, lastSeen });
        let p = pick();
        // A missed puzzle that is back today is already one of the questions.
        for (let tries = 0; p && tries < 5 && asked.has(positionKey(puzzleTask(p).fen)); tries++) {
          exclude.add(p.id);
          p = pick();
        }
        if (!p) continue;
        exclude.add(p.id);
        chosen.push(p);
      }
      setPuzzles(chosen);
    })().catch((error) => {
      console.error('Could not load the puzzles:', error);
      if (!gone) setBankError(true);
    });
    return () => {
      gone = true;
    };
    // One mount is one session; the parent changes the key for the next one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const over = index >= plan.steps.length;
  const saved = useRef(false);
  useEffect(() => {
    if (!over || saved.current) return;
    saved.current = true;
    const done = results.filter((r) => r !== undefined);
    if (done.length === 0) return;
    saveSession({ mode: 'session', at: Date.now(), score: done.filter(Boolean).length, of: done.length, pattern: plan.pattern, ...tallyReturns(plan.steps, results) });
    void logDailyActivity(done.length).catch((error) => console.error('Could not save today’s activity:', error));
  }, [over, results, plan]);

  const record = useCallback(
    (i: number, solved: Result) =>
      setResults((r) => {
        const next = plan.steps.slice(0, Math.max(r.length, i + 1)).map((_, k) => r[k]);
        next[i] = solved;
        return next;
      }),
    [plan.steps]
  );

  if (over) return <Summary plan={plan} results={results} dates={dates} upNext={upNext} trend={trend} onAgain={onAgain} onLeave={onLeave} />;

  const step = plan.steps[index];
  const next = () => setIndex(index + 1);
  const setDate = (text: string) => setDates((d) => ({ ...d, [index]: text }));
  const own = (m: OwnMoment) => (solved: boolean) => {
    const progress = recordAttempt(loadProgress(), { id: m.id, kind: 'mistake' }, solved, false, Date.now());
    saveProgress(progress);
    record(index, solved);
    const row = progress[m.id];
    if (solved) setDate(isLearned(row) ? 'Learned' : `Back after ${Math.max(1, Math.ceil((dueAt(row) - Date.now()) / DAY))} days`);
    // The same position may be waiting in My Mistakes too.
    void gradeDueMistake(m.fen, solved).catch((error) => console.error('Could not update My Mistakes:', error));
  };
  const frame = {
    head: <Head steps={plan.steps} index={index} results={results} onLeave={onLeave} />,
    last: index === plan.steps.length - 1,
    onNext: next,
  };

  if (step.kind === 'danger') return <DangerCard key={index} danger={step.moment} part={partOf(step)} onDone={own(step.moment)} {...frame} />;
  if (step.kind === 'finish') return <FinishCard key={index} moment={step.moment} part={partOf(step)} onDone={own(step.moment)} {...frame} />;
  if (step.kind === 'puzzle') {
    const puzzle = puzzles?.[plan.steps.slice(0, index).filter((s) => s.kind === 'puzzle').length];
    if (!puzzle) {
      const failed = bankError || puzzles !== null;
      return (
        <div className="h-full overflow-y-auto bg-[#161512] p-6">
          <div className="max-w-xl mx-auto space-y-3">
            {frame.head}
            <p className="text-sm text-zinc-300">{failed ? 'The puzzles could not be loaded.' : 'Getting the puzzles…'}</p>
            {failed && (
              <button className={`${primary} w-full py-3`} onClick={next}>
                Go on
              </button>
            )}
          </div>
        </div>
      );
    }
    const started = Date.now();
    const task = puzzleTask(puzzle);
    return (
      <SolveCard
        key={index}
        task={task}
        part={plan.steps.some((s) => s.kind === 'find') ? PART.puzzle : 'Puzzle'}
        about={pattern.name}
        onDone={(solved) => {
          record(index, solved);
          recordPuzzleAttempt(puzzle, solved, Date.now() - started, 'train', attempts.current)
            .then((row) => attempts.current.push(row))
            .catch((error) => console.error('Could not save the puzzle result:', error));
          if (solved) return;
          savePuzzleMiss(puzzle, { fen: task.fen, bestUci: task.line[0], pv: task.line }, null)
            .then(() => setDate(MISSED))
            .catch((error) => console.error('Could not save the missed puzzle:', error));
        }}
        {...frame}
      />
    );
  }
  if (step.kind === 'recall') {
    const { card } = step;
    const task = recallTask(card);
    // The plan only holds cards with a question.
    if (!task) return null;
    return (
      <SolveCard
        key={index}
        task={task}
        part={PART.recall}
        about={card.sourceModule === 'tactics' ? `Puzzle: ${card.sourceTitle}` : card.sourceTitle}
        after={lastTime(card)}
        onDone={(solved) => {
          record(index, solved);
          gradeDueMistake(card.fen, solved)
            .then((at) => at !== null && setDate(solved ? `Back ${formatDueRelative(at)}` : 'Back from tomorrow'))
            .catch((error) => console.error('Could not update My Mistakes:', error));
        }}
        {...frame}
      />
    );
  }
  const m = step.moment;
  const task: SolveTask =
    step.kind === 'find'
      ? { color: m.color, fen: m.fen, lead: m.lead, line: step.moment.line, goal: 'win', story: step.moment.story, prize: prize(step.moment.outcome) }
      : { color: m.color, fen: m.fen, lead: m.lead, line: [step.moment.best], goal: 'safe', story: `${uciToSan(m.fen, step.moment.best)} was the safe move.` };
  return <SolveCard key={index} task={task} part={partOf(step)} about={where(m)} after={`In the game you played ${m.played.san}.`} onDone={own(m)} {...frame} />;
};

// ───────── shared pieces ─────────

interface Frame {
  head: React.ReactNode;
  last: boolean;
  onNext: () => void;
}

const Head: React.FC<{ steps: Step[]; index: number; results: Result[]; onLeave: () => void }> = ({ steps, index, results, onLeave }) => (
  <div className="flex items-center gap-3">
    <ol className="flex-1 flex gap-1" aria-label={`Step ${index + 1} of ${steps.length}`}>
      {steps.map((_, i) => (
        <li
          key={i}
          aria-hidden="true"
          className={`h-2 flex-1 rounded-full ${i < results.length && results[i] !== undefined ? (results[i] ? 'bg-[#81b64c]' : 'bg-amber-400') : i === index ? 'bg-zinc-300' : 'bg-[#35332e]'}`}
        />
      ))}
    </ol>
    <button aria-label="Leave the session" className="p-1.5 text-zinc-400 hover:text-white cursor-pointer" onClick={onLeave}>
      <X className="w-5 h-5" />
    </button>
  </div>
);

type Stage = Omit<React.ComponentProps<typeof ChessBoardStage>, 'theme' | 'orientation'>;

const Screen: React.FC<{ head: React.ReactNode; part: string; about: string; color: 'w' | 'b'; stage: Stage; note: Note; children: React.ReactNode }> = ({
  head,
  part,
  about,
  color,
  stage,
  note,
  children,
}) => {
  const { boardTheme } = useAppStore();
  return (
    <GameLayout
      fit
      board={
        <div className="space-y-2">
          <div className="lg:hidden">{head}</div>
          <ChessBoardStage {...stage} theme={boardTheme} orientation={color === 'w' ? 'white' : 'black'} />
        </div>
      }
    >
      <div className="hidden lg:block">{head}</div>
      <div>
        <h1 className="text-lg font-extrabold text-white">{part}</h1>
        <p className="text-xs text-zinc-400">{about}</p>
      </div>
      <NoteBox note={note} />
      {children}
    </GameLayout>
  );
};

const NextButton: React.FC<{ last: boolean; onNext: () => void }> = ({ last, onNext }) => (
  <button className={`${primary} w-full py-3.5 text-sm`} onClick={onNext}>
    {last ? 'See how you did' : 'Next'}
  </button>
);

const SkipButton: React.FC<{ onNext: () => void }> = ({ onNext }) => (
  <button className={`${btn} flex-1 py-3`} onClick={onNext}>
    Skip
  </button>
);

// ───────── find the move ─────────

type SolveProps = Frame & { task: SolveTask; about: string; part?: string; ask?: string; after?: string; onDone: (solved: boolean) => void };

const SolveCard: React.FC<SolveProps> = (props) => {
  const [run, setRun] = useState<SolveRun | null>(null);
  // Created in an effect, so a run that is thrown away is always stopped too.
  useEffect(() => {
    const r = new SolveRun({ task: props.task, search: poolSearch, ask: props.ask, onDone: props.onDone });
    setRun(r);
    void r.start();
    return () => r.dispose();
    // One mount is one position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return run ? <SolveBoard run={run} {...props} /> : null;
};

const SolveBoard: React.FC<SolveProps & { run: SolveRun }> = ({ run, task, about, part, after, head, last, onNext }) => {
  const s = useSyncExternalStore(run.subscribe, run.getState);
  const you = s.phase === 'you';
  return (
    <Screen
      head={head}
      part={part ?? (after ? PART.find : PART.puzzle)}
      about={`${about} · you are ${task.color === 'w' ? 'White' : 'Black'}`}
      color={task.color}
      note={s.note}
      stage={{
        fen: s.fen,
        interactive: you,
        allowedColor: task.color,
        lastMove: s.lastMove,
        highlightedSquares: squares(s.danger, s.help),
        onMove: (from, to, promotion) => void run.play(from, to, promotion),
      }}
    >
      {s.phase === 'done' ? (
        <>
          {after && <p className="text-sm text-zinc-300">{after}</p>}
          <NextButton last={last} onNext={onNext} />
        </>
      ) : (
        <div className="flex gap-2">
          <button className={`${btn} flex-1 py-3`} disabled={!you} onClick={() => void run.show()}>
            <Lightbulb className="w-4 h-4" /> Show me
          </button>
          <SkipButton onNext={onNext} />
        </div>
      )}
    </Screen>
  );
};

// ───────── spot the danger ─────────

const DangerCard: React.FC<Frame & { danger: Danger; part: string; onDone: (solved: boolean) => void }> = ({ danger, part, onDone, ...frame }) => {
  const [threat, setThreat] = useState<Threat | null>(null);
  const [failed, setFailed] = useState(false);
  const [misses, setMisses] = useState(0);
  const [tapped, setTapped] = useState<string | null>(null);
  const [found, setFound] = useState(false);
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    let gone = false;
    threatOf(danger, poolSearch, () => gone).then(
      (t) => !gone && (t ? setThreat(t) : setFailed(true)),
      (error) => {
        console.error('Could not look at the threat:', error);
        if (!gone) setFailed(true);
      }
    );
    return () => {
      gone = true;
    };
  }, [danger]);

  const safe = useMemo<SolveTask>(
    () => ({ color: danger.color, fen: danger.fen, lead: [], line: [danger.best], goal: 'safe', story: `${uciToSan(danger.fen, danger.best)} was the safe move.` }),
    [danger]
  );

  // Without a clear picture of the threat the second half still works.
  if (moving || failed) {
    return (
      <SolveCard
        task={safe}
        part={part}
        about={where(danger)}
        ask="Now find a move that keeps everything safe."
        after={`In the game you played ${danger.played.san}.`}
        onDone={(solved) => onDone(solved && misses === 0)}
        {...frame}
      />
    );
  }

  const gaveUp = misses >= 3;
  const open = threat !== null && !found && !gaveUp;
  const tap = (square: string) => {
    if (!threat || !open) return;
    setTapped(square);
    if (threat.targets.includes(square)) {
      soundFX.playSuccess();
      setFound(true);
    } else {
      soundFX.playError();
      setMisses(misses + 1);
    }
  };
  const note: Note = !threat
    ? { tone: 'info', text: 'Looking at the board…' }
    : found
      ? { tone: 'good', text: `Yes. They play ${threat.story}` }
      : gaveUp
        ? { tone: 'bad', text: `It was the red square. They play ${threat.story}` }
        : misses === 0
          ? { tone: 'info', text: threatQuestion(danger, threat) }
          : { tone: 'bad', text: misses === 1 ? 'Not that one. Look at every capture and check they have.' : 'The green piece is the one that does it. What can it take?' };
  const last = threat?.when === 'before' ? danger.lead.at(-1)?.uci : danger.played.uci;
  return (
    <Screen
      head={frame.head}
      part={part}
      about={`${where(danger)} · you are ${danger.color === 'w' ? 'White' : 'Black'}`}
      color={danger.color}
      note={note}
      stage={{
        fen: threat?.fen ?? danger.fen,
        interactive: false,
        lastMove: last ? [last.slice(0, 2), last.slice(2, 4)] : null,
        onSquareClick: open ? tap : undefined,
        highlightedSquares: squares(
          found || gaveUp ? threat!.targets.slice(0, found && tapped ? undefined : 1) : tapped ? [tapped] : [],
          threat && (misses >= 2 || found) ? [threat.from] : []
        ),
      }}
    >
      {found || gaveUp ? (
        <button className={`${primary} w-full py-3.5 text-sm`} onClick={() => setMoving(true)}>
          Now stop it
        </button>
      ) : (
        <div className="flex">
          <SkipButton onNext={frame.onNext} />
        </div>
      )}
    </Screen>
  );
};

// ───────── finish it ─────────

const GOOD_MOVES = 10;

const FinishCard: React.FC<Frame & { moment: ThrownWin; part: string; onDone: (solved: boolean) => void }> = (props) => {
  const { moment, onDone } = props;
  const [run, setRun] = useState<EndgameRun | null>(null);
  useEffect(() => {
    const task: EndgameTask = {
      id: moment.id,
      title: PART.finish,
      color: moment.color,
      fen: moment.fen,
      goal: 'win',
      idea: '',
      how: 'First ask what their last move attacks. Then look for a swap of pieces or a safe capture.',
      lead: moment.lead,
    };
    const r = new EndgameRun({ task, search: poolSearch, enough: GOOD_MOVES, onDone: (stars) => onDone(stars === 3) });
    setRun(r);
    void r.start();
    return () => r.dispose();
    // One mount is one game.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return run ? <FinishBoard run={run} {...props} /> : null;
};

const FinishBoard: React.FC<Frame & { moment: ThrownWin; part: string; run: EndgameRun }> = ({ run, moment, part, head, last, onNext }) => {
  const s = useSyncExternalStore(run.subscribe, run.getState);
  const you = s.phase === 'you';
  return (
    <Screen
      head={head}
      part={part}
      about={`${where(moment)} · you are ${moment.color === 'w' ? 'White' : 'Black'} and winning, but this one got away`}
      color={moment.color}
      note={s.note}
      stage={{
        fen: s.fen,
        interactive: you,
        allowedColor: moment.color,
        lastMove: s.lastMove,
        highlightedSquares: squares([], s.help),
        onMove: (from, to, promotion) => void run.play(from, to, promotion),
      }}
    >
      {s.result ? (
        <>
          <p className="text-sm text-zinc-300">In the game you played {moment.played.san} at the start of this.</p>
          <NextButton last={last} onNext={onNext} />
        </>
      ) : (
        <>
          <p className="text-xs text-zinc-400" aria-live="polite">
            {s.moves} of {GOOD_MOVES} good moves{s.slips > 0 ? ` · ${s.slips} taken back` : ''}
          </p>
          <div className="flex gap-2">
            <button className={`${btn} flex-1 py-3`} disabled={!you || s.hint >= 3} onClick={() => run.hint()}>
              <Lightbulb className="w-4 h-4" /> Hint
            </button>
            <SkipButton onNext={onNext} />
          </div>
        </>
      )}
    </Screen>
  );
};

// ───────── the end ─────────

const Summary: React.FC<Props & { results: Result[]; dates: Record<number, string> }> = ({ plan, results, dates, upNext, trend, onAgain, onLeave }) => {
  const coming = useMemo(upNext, [upNext, dates]); // eslint-disable-line react-hooks/exhaustive-deps
  const pattern = PATTERNS[plan.pattern];
  const done = results.filter((r) => r !== undefined);
  const right = done.filter(Boolean).length;
  const missed = results.some((r) => r === false);
  const { returns } = tallyReturns(plan.steps, results);
  // This session is saved while the summary opens, so it is added here by hand.
  const [long] = useState(() => stayed([...loadSessions(), { mode: 'session', at: 0, score: 0, of: 0, pattern: plan.pattern, ...tallyReturns(plan.steps, results) }]));
  const comes = (s: Step, i: number): string | undefined => {
    if (results[i] !== false || s.kind === 'recall') return dates[i];
    if (s.kind === 'puzzle') return dates[i] && MISSED;
    return coming.has(positionKey(s.moment.fen)) ? 'Back next session' : MISSED;
  };
  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-10">
      <div className="max-w-xl mx-auto space-y-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
            {done.length === 0 ? 'Nothing played this time' : `${right} of ${done.length} without help`}
          </h1>
          {returns && (
            <p className="mt-1 text-sm text-zinc-300">
              Mistakes that came back: <b className="text-white">{returns.right} of {returns.of}</b> right.
              {long.of > 0 && ` After two weeks or more: ${long.right} of ${long.of} so far.`}
            </p>
          )}
          {missed && <p className="mt-1 text-sm text-zinc-300">What you missed comes back, at most three at a time.</p>}
        </div>
        <section className="rounded-2xl bg-[#81b64c]/[0.12] border border-[#81b64c]/50 p-4 sm:p-5 space-y-2">
          <h2 className="text-sm font-bold text-[#c4e6a0]">Take two questions into your next game</h2>
          <p className="text-base font-bold text-white">1. What does their last move attack?</p>
          <p className="text-base font-bold text-white">2. {pattern.ask}</p>
        </section>
        <ul className="divide-y divide-white/[0.07]">
          {plan.steps.map((s, i) => (
            <li key={i} className="py-2 flex items-center justify-between gap-3 text-sm">
              <span className="text-zinc-300 min-w-0">
                {s.kind === 'puzzle' ? 'Puzzle' : s.kind === 'recall' ? `${PART.recall} · ${s.card.sourceTitle}` : `${s.back ? PART.recall : PART[s.kind]} · ${where(s.moment)}`}
                {comes(s, i) && <span className="block text-xs text-zinc-400">{comes(s, i)}</span>}
              </span>
              <span className={`shrink-0 font-bold flex items-center gap-1 ${results[i] ? 'text-[#9ad163]' : 'text-zinc-400'}`}>
                {results[i] && <Check className="w-4 h-4" aria-hidden="true" />}
                {results[i] === undefined ? 'Skipped' : results[i] ? 'Right' : 'With help'}
              </span>
            </li>
          ))}
        </ul>
        {trend && <Numbers trend={trend} />}
        <div className="flex gap-2">
          <button className={`${primary} flex-1 py-3.5 text-sm`} onClick={onLeave}>
            Done
          </button>
          <button className={`${btn} flex-1`} onClick={onAgain}>
            Another session
          </button>
        </div>
      </div>
    </div>
  );
};
