import { useEffect, useMemo, useRef, useState } from 'react';
import { Chess, type Move } from 'chess.js';
import { Compass, Lightbulb, Shield, Trophy } from 'lucide-react';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { useAppStore } from '../../store/useAppStore';
import { stockfishEngine } from '../../engine/stockfishController';
import { evalToPlayerWinPercent } from '../../engine/moveClassifier';
import { computeMaterialDiff, playMoveSound, tryMove, tryMoveUci } from '../../utils/chessHelpers';
import { createPlayOut } from '../situations/playOut';
import { useReviewedGames } from '../review/useReviewedGames';
import { newInfluence, planFrames } from './planDemo';
import {
  activePiece,
  battles,
  danger,
  explain,
  missions,
  nextBattle,
  progressKey,
  recommend,
  result,
  threat,
  turns,
  warning,
  type Battle,
  type Mission,
  type Progress,
} from './battles';

import {
  alternative,
  assessChoice,
  rewindTurn,
  freshBattle,
  historyKey,
  lesson,
  levels,
  training,
  warningFrame,
  type Run,
  type Lesson,
} from './battleTraining';

const button =
  'cursor-pointer rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm font-semibold hover:bg-white/10 disabled:opacity-50';
const primary =
  'cursor-pointer rounded-lg bg-[#a4d373] px-4 py-2 text-sm font-bold text-[#17210e] hover:bg-[#b5e387] disabled:opacity-50';
const goals = {
  plan: 'Activate a piece or build a clear advantage.',
  safe: 'Deal with the threat and keep a playable position.',
  lead: 'Keep a clear advantage through six replies.',
};
const icons = { plan: Compass, safe: Shield, lead: Trophy };

function readProgress(): Progress {
  try {
    return JSON.parse(localStorage.getItem(progressKey) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

export function BattleCoach({ onJump, freshStart }: { onJump: (id: string) => void; freshStart?: boolean }) {
  const games = useReviewedGames();
  const fallback = useMemo(
    () =>
      recommend(
        games
          .slice(0, 12)
          .flatMap((g) => g.moves.filter((m) => m.color === g.userColor && m.phase === 'middlegame')),
      ),
    [games],
  );
  const [progress, setProgress] = useState(readProgress);
  const [history, setHistory] = useState<Run[]>(() => {
    try {
      const rows = JSON.parse(localStorage.getItem(historyKey) ?? '[]');
      return rows.filter((r: Run) => r && Array.isArray(r.skills) && levels[r.level]);
    } catch {
      return [];
    }
  });
  const [selection, setSelection] = useState(() => {
    const initial = training(history, 'plan', 'plan').suggested;
    return {
      mission: initial,
      battle: nextBattle(initial, progress),
      key: 0,
      level: training(history, initial, 'plan').level,
    };
  });
  const { mission, battle, level } = selection;
  const { suggested, skills, level: auto } = training(history, mission, fallback);
  const [mode, setMode] = useState(-1);
  const [loading, setLoading] = useState(!!freshStart);
  useEffect(() => {
    if (!freshStart) return;
    const timer = setTimeout(() => void generate(), 0);
    return () => clearTimeout(timer);
  }, [freshStart]);
  const [message, setMessage] = useState('');
  const generation = useRef(0);
  const seen = useRef(new Set(history.map((h) => h.fen)));
  useEffect(
    () => () => {
      generation.current++;
      stockfishEngine.stop();
    },
    [],
  );
  function choose(m: Mission, b = nextBattle(m, progress), override = mode) {
    generation.current++;
    stockfishEngine.stop();
    setMessage('');
    setLoading(false);
    setSelection({
      mission: m,
      battle: b,
      key: selection.key + 1,
      level: override < 0 ? training(history, m, fallback).level : override,
    });
  }
  async function generate() {
    const id = ++generation.current;
    // Stop the old round before the first search for its replacement.
    stockfishEngine.stop();
    setLoading(true);
    setMessage('');
    try {
      const fresh = await freshBattle(mission, seen.current, async (fen, depth, multipv) => {
        if (generation.current !== id) throw new Error();
        return (await stockfishEngine.analyze({ fen, depth, multipv })).lines;
      });
      if (generation.current !== id) return;
      if (fresh) {
        seen.current.add(fresh.fen);
        choose(mission, fresh);
        return;
      }
    } catch {
      if (generation.current !== id) return;
    }
    setMessage('No suitable position found this time. Try again or choose a set battle.');
    setLoading(false);
  }
  function finish(run: Run) {
    const runs = [...history, run].slice(-100);
    setHistory(runs);
    const updated = battle.id.startsWith('fresh-')
      ? progress
      : {
          ...progress,
          [battle.id]: {
            lastPracticedAt: Date.now(),
            cleared: run.won || !!progress[battle.id]?.cleared,
          },
        };
    setProgress(updated);
    try {
      localStorage.setItem(progressKey, JSON.stringify(updated));
      localStorage.setItem(historyKey, JSON.stringify(runs));
    } catch {
      /* session only */
    }
  }
  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-zinc-100">
      <div className="mx-auto max-w-5xl p-2 sm:p-4">
        <div className="mb-3 grid grid-cols-3 gap-1.5">
          {(Object.keys(missions) as Mission[]).map((m) => {
            const Icon = icons[m];
            return (
              <button
                key={m}
                aria-pressed={m === mission}
                onClick={() => m !== mission && choose(m)}
                className="cursor-pointer rounded-xl border border-white/10 bg-[#211f1c] p-2 text-left aria-pressed:border-[#81b64c] aria-pressed:bg-[#81b64c]/10 sm:px-4"
              >
                <span className="flex items-center gap-2 text-xs font-bold sm:text-sm">
                  <Icon className="hidden size-4 text-[#a4d373] sm:block" />
                  {missions[m]}
                </span>
                <span className="text-[11px] text-zinc-400">
                  {battles[m].filter((b) => progress[b.id]?.cleared).length}/{battles[m].length} cleared
                  {m === suggested && <span className="ml-1 text-[#a4d373]"> · Suggested</span>}
                </span>
              </button>
            );
          })}
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Coaching level (restarts battle)"
            className={button + ' bg-[#25231f] [&>option]:bg-[#25231f]'}
            value={mode}
            onChange={(e) => {
              const v = Number(e.target.value);
              setMode(v);
              choose(mission, battle, v);
            }}
          >
            <option value={-1}>Auto · {levels[auto]}</option>
            {levels.map((l, i) => (
              <option key={l} value={i}>
                {l}
              </option>
            ))}
          </select>
          <select
            aria-label="Set battle"
            className={button + ' bg-[#25231f] [&>option]:bg-[#25231f]'}
            value={battle.id}
            onChange={(e) =>
              choose(
                mission,
                battles[mission].find((b) => b.id === e.target.value),
              )
            }
          >
            {battle.id.startsWith('fresh-') && <option value={battle.id}>Fresh position</option>}
            {battles[mission].map((b, i) => (
              <option key={b.id} value={b.id}>
                Battle {i + 1} {progress[b.id]?.cleared ? '✓' : ''}
              </option>
            ))}
          </select>
          <button className={primary} disabled={loading} onClick={generate}>
            Fresh position
          </button>
          <details className="w-full text-zinc-300">
            <summary className="cursor-pointer">My skills · last 30 battles</summary>
            <p className="my-2">
              Successful rounds / rounds tested. Auto reduces help after a clean win and restores it after a loss.
              Planning counts first-try plans that succeed. Threat recognition counts safety rounds without
              mistakes. Piece safety tracks material drops and checkmates. Tactical awareness counts rounds without
              a costly move. Conversion counts leads held.
            </p>
            {skills.map((s) => (
              <div key={s.name}>
                {s.name} · {s.total ? s.hits + '/' + s.total : 'No attempts yet'}
              </div>
            ))}
          </details>
        </div>
        {message && <p role="alert">{message}</p>}
        {loading ? (
          <p role="status">Checking a new position with Stockfish…</p>
        ) : (
          <Round
            onJump={onJump}
            key={selection.key}
            mission={mission}
            battle={battle}
            level={level}
            retry={() => choose(mission, battle)}
            next={() =>
              battle.id.startsWith('fresh-') || battles[mission].every((b) => progress[b.id]?.cleared)
                ? generate()
                : choose(mission, nextBattle(mission, progress, battle.id))
            }
            finish={finish}
          />
        )}
      </div>
    </div>
  );
}

function Round({
  onJump,
  mission,
  battle,
  level,
  retry,
  next,
  finish,
}: {
  onJump: (id: string) => void;
  mission: Mission;
  battle: Battle;
  level: number;
  retry: () => void;
  next: () => void;
  finish: (run: Run) => void;
}) {
  const { boardTheme } = useAppStore();
  const goHome = useAppStore((s) => s.setActiveTab);
  const fresh = battle.id.startsWith('fresh-');
  const [started, setStarted] = useState(mission === 'plan' || fresh || level >= 2);
  const frames = useMemo(() => (mission === 'plan' ? planFrames(battle) : []), [battle, mission]);
  const [page, setPage] = useState(mission === 'plan' && level === 0 ? 0 : -1);
  const demo = frames[page];
  const [reading, setReading] = useState(false);
  const [voiceError, setVoiceError] = useState(false);
  useEffect(() => {
    if (!reading || !demo || !window.speechSynthesis) return;
    const speech = new SpeechSynthesisUtterance(demo.text.replace(/\b([a-h])([1-8])\b/g, '$1 $2'));
    speech.lang = 'en-GB';
    speech.rate = 0.8;
    speech.onend = () => setReading(false);
    speech.onerror = () => {
      setReading(false);
      setVoiceError(true);
    };
    window.speechSynthesis.speak(speech);
    return () => {
      speech.onend = speech.onerror = null;
      window.speechSynthesis.cancel();
    };
  }, [demo, reading]);
  function showPage(i: number) {
    setReading(false);
    setPage(i);
  }
  const [help, setHelp] = useState(false);
  const [vision, setVision] = useState(false);
  const [notes, setNotes] = useState<Lesson[]>([]);
  const [review, setReview] = useState<number>();
  const [preview, setPreview] = useState<Lesson>();
  const [step, setStep] = useState(0);
  const [original, setOriginal] = useState<Move>();
  const [previousVerdict, setPreviousVerdict] = useState('');
  const [choices, setChoices] = useState<ReturnType<typeof assessChoice>[]>([]);
  const [practice, setPractice] = useState(false);
  const [wrong, setWrong] = useState(false);
  const [first] = useState(() => Math.random() < 0.5);
  const [moves, setMoves] = useState<Move[]>([]);
  const [pending, setPending] = useState<Move>();
  const [alert, setAlert] = useState<Lesson>();
  const [hint, setHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  const [outcome, setOutcome] = useState('');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const fen = moves.at(-1)?.after ?? battle.fen;
  const choice = choices.find((c) => c.move === pending);
  const warningView = choice ? warningFrame(choice.line, step) : alert && warningFrame(alert, step);
  const frame = preview && (step === 0 ? preview.move : preview.line[step - 1]);
  const shown =
    demo?.fen ??
    warningView?.shown.after ??
    (preview && step === -1 ? preview.move.before : frame?.after) ??
    (review === 0 ? battle.fen : review ? moves[review - 1].after : (pending?.after ?? fen));
  const last =
    warningView?.shown ??
    (demo ? demo.move : preview ? frame : review !== undefined ? moves[review - 1] : (pending ?? moves.at(-1)));
  const live = useMemo(() => {
    if (mission !== 'plan' || level !== 0 || moves.length < 2 || pending || outcome || demo || hint || vision)
      return;
    const board = new Chess(fen);
    const reply = moves.at(-1)!;
    if (board.inCheck()) return;
    const risk = danger(board, new Chess(reply.before));
    if (risk) return { arrows: [{ from: risk.from, to: risk.piece.square, color: '#ef4444' }] };
    const own = moves[moves.length - 2];
    const gain = newInfluence(own);
    if (
      !gain ||
      board.get(own.to)?.color !== battle.color ||
      !board.attackers(gain.target, battle.color).includes(own.to) ||
      new Chess(own.after).get(gain.target)?.type !== board.get(gain.target)?.type ||
      reply.to === gain.target
    )
      return;
    return { text: gain.text, arrows: [{ from: own.to, to: gain.target, color: '#38bdf8' }] };
  }, [mission, level, moves, pending, outcome, demo, hint, vision, fen, battle.color]);
  const count = Math.ceil(moves.length / 2);
  const material = computeMaterialDiff(shown).diff * (battle.color === 'w' ? 1 : -1);
  const developed = activePiece(battle, moves);
  const marked = mission === 'plan' && !developed && new Chess(fen).get(battle.focus)?.color === battle.color;
  const arrow = preview
    ? step === -1
      ? preview.better
      : preview.line[step]?.lan
    : warningView
      ? warningView.arrow
      : original && !pending
        ? original.lan
        : hint;
  const answer = first ? [true, false] : [false, true];

  async function analyse(position: string) {
    const line = (await stockfishEngine.analyze({ fen: position, depth: 11, multipv: 1 })).lines[0];
    if (!alive.current || !line) throw new Error('Search interrupted');
    return line;
  }

  async function run(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(false);
    setHint('');
    setAlert(undefined);
    try {
      await task();
    } catch {
      if (alive.current) {
        setError(true);
        setPending(undefined);
      }
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  function undo(through = moves.length) {
    const rewind = rewindTurn(moves, battle.color, through);
    if (!rewind || busy) return;
    setOriginal(rewind.original);
    setPreviousVerdict('');
    void run(async () => {
      const move = rewind.original;
      const old = assessChoice(move, await analyse(move.before), await analyse(move.after));
      setPreviousVerdict(old.label + ' · ' + old.why);
    });
    setMoves(rewind.kept);
    setHelp(true);
    setVision(false);
    setHint('');
    setError(false);
    setPreview(undefined);
    setReview(undefined);
    setStep(0);
    if (outcome) setPractice(true);
    setOutcome('');
  }

  function play(move: Move, accepted = false, commit = false) {
    void run(async () => {
      const game = new Chess(battle.fen);
      for (const m of [...moves, move]) game.move(m);
      setPending(move);
      if (original && !commit && !accepted && original.before === move.before && original.lan !== move.lan) {
        const before = await analyse(fen);
        const old = assessChoice(original, before, await analyse(original.after));
        const replacement = assessChoice(move, before, await analyse(move.after));
        setChoices([old, replacement]);
        setStep(0);
        return;
      }
      setChoices([]);
      let mistakes = notes;
      let risky = accepted;
      if (!accepted && !game.isGameOver()) {
        const before = await analyse(fen);
        if (before.uciMove !== move.lan) {
          const after = await analyse(game.fen());
          if (warning(before, after, battle.color)) {
            const feedback = lesson(move, before, after);
            mistakes = [...notes, feedback];
            if (level < 2) {
              setNotes(mistakes);
              setStep(0);
              setAlert(feedback);
              return;
            }
            risky = true;
          }
        }
      }
      const played = [...moves, move];
      if (!game.isGameOver()) {
        const bot = await stockfishEngine.getBotMove({
          fen: game.fen(),
          elo: 750 + level * 150,
          style: 'standard',
        });
        if (!alive.current) return;
        const reply = bot.move && tryMoveUci(game, bot.move);
        if (!reply) throw new Error('Missing reply');
        played.push(reply);
      }
      if (game.isGameOver() || count + 1 >= turns) {
        const score = game.isGameOver()
          ? 0
          : evalToPlayerWinPercent((await analyse(game.fen())).score, battle.color);
        const end = result(game, battle, mission, score, activePiece(battle, played));
        const recovered =
          (moves.some((m) => notes.some((n) => n.move === m)) || risky) && end === 'Mission complete';
        const won = (!recovered && end === 'Mission complete') || end === 'Mate delivered';
        setOutcome(recovered ? 'Recovered after a mistake' : end);
        if (!practice)
          finish({
            mission,
            at: Date.now(),
            level,
            fen: battle.fen,
            won,
            clean: won && !help && !wrong && !mistakes.length,
            skills: [
              mission === 'plan' ? won && !wrong : null,
              mission === 'safe' ? !wrong && !mistakes.length : null,
              !mistakes.some((m) => m.dropped) && end !== 'Checkmated',
              !mistakes.length,
              mission === 'lead' ? won : null,
            ],
          });
      }
      setOriginal(undefined);
      setNotes(mistakes);
      setMoves(played);
      setPending(undefined);
      playMoveSound(played[played.length - 1], game.inCheck());
    });
  }

  return (
    <div className="grid items-start gap-3 md:grid-cols-[minmax(0,1fr)_minmax(290px,36%)]">
      <div className="mx-auto w-full max-w-[min(65dvh,620px)]">
        <div className="mb-2 flex items-center justify-between text-xs text-zinc-300">
          <b>You play {battle.color === 'w' ? 'White' : 'Black'}</b>
          <span>
            {demo ? (
              'Example · Step ' + (page + 1) + ' of ' + frames.length
            ) : (
              <>
                Material {material > 0 ? '+' : ''}
                {material} · {count}/{turns} moves
              </>
            )}
          </span>
        </div>
        <ChessBoardStage
          fen={shown}
          orientation={battle.color === 'w' ? 'white' : 'black'}
          theme={boardTheme}
          interactive={!demo && started && !busy && !pending && !outcome}
          allowedColor={battle.color}
          lastMove={last ? [last.from, last.to] : null}
          showBoardVision={!demo && vision && (level < 2 || !!outcome)}
          highlightedSquares={
            demo
              ? (demo.marks?.map((square) => ({ square, color: '#eab308' })) ?? [])
              : level === 0 &&
                  started &&
                  !pending &&
                  !outcome &&
                  (marked || (mission === 'safe' && started && !count))
                ? [{ square: battle.focus, color: '#eab308' }]
                : []
          }
          customArrows={
            demo
              ? demo.arrows
              : arrow
                ? [
                    {
                      from: arrow.slice(0, 2),
                      to: arrow.slice(2, 4),
                      color:
                        alert || choice
                          ? (choice?.line ?? alert!).line[step]?.color === battle.color
                            ? '#81b64c'
                            : '#f59e0b'
                          : original && !pending
                            ? '#38bdf8'
                            : preview && step !== -1
                              ? '#f59e0b'
                              : '#81b64c',
                    },
                  ]
                : (live?.arrows ?? [])
          }
          onMove={(from, to, promotion) => {
            const move = tryMove(new Chess(fen), from, to, promotion);
            if (move && !demo && !pending && !outcome) play(move);
          }}
        />
      </div>
      <div className="rounded-xl border border-white/10 bg-[#22211d] p-4">
        <div className="mb-2 flex gap-1" aria-hidden>
          {Array.from({ length: turns }, (_, i) => (
            <div key={i} className={'h-1 flex-1 rounded ' + (i < count ? 'bg-[#a4d373]' : 'bg-white/10')} />
          ))}
        </div>
        <div className="text-xs font-bold uppercase tracking-wider text-[#a4d373]">
          {levels[level]} · {750 + level * 150} bot ·{' '}
          {fresh ? 'Fresh' : 'Battle ' + (battles[mission].indexOf(battle) + 1) + '/4'}
        </div>
        <h2 className="my-2 text-xl font-bold">
          {demo?.title ??
            (outcome ||
              (choice
                ? 'Compare moves'
                : alert
                  ? alert.headline
                  : started
                    ? missions[mission]
                    : 'What’s your plan?'))}
        </h2>
        <div aria-live="polite" className="space-y-3 text-sm leading-relaxed text-zinc-300">
          {demo ? (
            <>
              {demo.move && (
                <p className="font-semibold text-white">
                  {demo.move.color === battle.color ? 'You' : 'Opponent'} · {demo.move.from} → {demo.move.to}
                </p>
              )}
              <p className="text-base leading-relaxed">{demo.text}</p>
              {demo.move && (
                <p className="text-xs">
                  <span className={demo.move.color === battle.color ? 'text-lime-300' : 'text-amber-300'}>
                    {demo.move.color === battle.color ? 'Green · your move' : 'Orange · their move'}
                  </span>
                  {demo.arrows.length > 1 && <span className="text-sky-300">　Blue · squares to watch</span>}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={button} disabled={!page} onClick={() => showPage(page - 1)}>
                  Back
                </button>
                {frames[page + 1] && (
                  <button className={primary} onClick={() => showPage(page + 1)}>
                    {frames[page + 1].move?.color === battle.color ? 'Show my move' : 'Show their reply'}
                  </button>
                )}
                <button className={frames[page + 1] ? button : primary} onClick={() => showPage(-1)}>
                  {count ? 'Back to my game' : 'Try from the start'}
                </button>
              </div>
              {typeof window !== 'undefined' && window.speechSynthesis && !voiceError && (
                <button className={button} onClick={() => setReading(!reading)}>
                  {reading ? 'Stop reading' : 'Read slowly'}
                </button>
              )}
              {voiceError && <p>Voice playback is unavailable on this device.</p>}
              <p className="text-xs text-zinc-400">
                One possible line. The opponent can play differently. These moves do not count towards your battle.
              </p>
            </>
          ) : choice ? (
            <>
              <div className="flex flex-wrap gap-2">
                {choices.map((c) => (
                  <button
                    key={c.move.lan}
                    className={button + ' aria-pressed:border-lime-400 aria-pressed:text-lime-300'}
                    aria-pressed={choice === c}
                    onClick={() => {
                      setPending(c.move);
                      setStep(0);
                    }}
                  >
                    {c.move.san} · {c.label}
                  </button>
                ))}
              </div>
              <p>{step ? warningView?.caption : choice.why}</p>
              {choice.line.line.length > 0 && (
                <div className="flex gap-2">
                  {step > 0 && (
                    <button className={button} onClick={() => setStep(step - 1)}>
                      Back
                    </button>
                  )}
                  {step < choice.line.line.length && (
                    <button className={button} onClick={() => setStep(step + 1)}>
                      {step ? 'Next move' : 'Show their reply'}
                    </button>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={primary} onClick={() => play(choice.move, false, true)}>
                  Play {choice.move.san}
                </button>
                <button
                  className={button}
                  onClick={() => {
                    setPending(undefined);
                    setChoices([]);
                    setStep(0);
                  }}
                >
                  Try another
                </button>
              </div>
            </>
          ) : outcome ? (
            <>
              <p>
                {outcome === 'Piece still inactive'
                  ? 'Look for a lasting improvement to the piece on ' + battle.focus + '.'
                  : outcome === 'Recovered after a mistake'
                    ? 'You recovered, but played through a costly move. Retry to clear the mission.'
                    : outcome === 'Mission complete' || outcome === 'Mate delivered'
                      ? help || wrong || notes.length
                        ? 'Goal reached with coaching.'
                        : 'Clean win.'
                      : 'Try again. Before moving, check their strongest reply.'}
              </p>
              <p>
                {count} moves · {notes.length} costly attempts · {help ? 'Hints used' : 'No hints used'}
              </p>
              {notes.map((n, i) => (
                <button
                  key={i}
                  className={button}
                  onClick={() => {
                    setStep(0);
                    setPreview(n);
                    setReview(undefined);
                  }}
                >
                  Review {n.move.san}
                </button>
              ))}
              {preview && (
                <p>
                  {step >= 0 ? warningFrame(preview, step).caption : alternative(preview)}{' '}
                  <button className={button} onClick={() => setStep(-1)}>
                    Show alternative
                  </button>
                  {[preview.move, ...preview.line].map((m, i) => (
                    <button
                      key={i}
                      className={button + ' aria-pressed:text-lime-300'}
                      aria-pressed={step === i}
                      onClick={() => setStep(i)}
                    >
                      {m.san}
                    </button>
                  ))}
                </p>
              )}
              <div className="flex flex-wrap gap-1">
                {[undefined, ...moves].map((m, i) => (
                  <button
                    key={i}
                    className={button + ' aria-pressed:text-lime-300'}
                    aria-pressed={!preview && (review ?? moves.length) === i}
                    onClick={() => {
                      setReview(i);
                      setPreview(undefined);
                    }}
                  >
                    {m?.san ?? 'Start'}
                  </button>
                ))}
              </div>
              <button className={primary} onClick={next}>
                Next battle
              </button>
              <button className={button} onClick={() => goHome('dashboard')}>
                Today · Play a real game
              </button>
              {outcome !== 'Draw' && !new Chess(fen).isGameOver() && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const id = await createPlayOut('battle', {
                        title: missions[mission],
                        fen,
                        playerColor: battle.color,
                        structureTag: 'Middlegame battle',
                        description: 'Continue from the final position.',
                        planPoints: ['Check their threats before making a move.'],
                      });
                      if (alive.current) onJump(id);
                    })
                  }
                >
                  Play on from finish
                </button>
              )}
            </>
          ) : !started ? (
            <>
              <p>
                {mission === 'lead'
                  ? 'You have an advantage. How will you use it?'
                  : mission === 'safe'
                    ? 'They just played ' + battle.last + '. What needs attention?'
                    : 'Which piece could do more for you?'}
              </p>
              {answer.map((correct) => (
                <button
                  key={String(correct)}
                  className={button + ' block w-full text-left'}
                  disabled={!correct && wrong}
                  onClick={() => {
                    if (correct) setStarted(true);
                    else setWrong(true);
                  }}
                >
                  {correct ? battle.idea : battle.trap}
                </button>
              ))}
              {wrong && (
                <p className="text-amber-300">
                  {mission === 'safe'
                    ? 'Before committing, trace the attack on ' + battle.focus + '. What happens if you ignore it?'
                    : mission === 'lead'
                      ? 'Check which of their pieces can create counterplay before chasing more material.'
                      : 'Which of your pieces still has no influence on the centre? Look at ' + battle.focus + '.'}
                </p>
              )}
            </>
          ) : busy ? (
            <p>Checking the position…</p>
          ) : alert ? (
            <>
              <p className="text-base text-white">{warningView?.caption}</p>
              {alert.line.length > 0 && (
                <div className="flex items-center gap-2">
                  {step > 0 && (
                    <button className={button} onClick={() => setStep(step - 1)}>
                      Back
                    </button>
                  )}
                  {step < alert.line.length ? (
                    <button className={button} onClick={() => setStep(step + 1)}>
                      {step === 0 ? 'Show me why' : 'Next move'}
                    </button>
                  ) : (
                    <button className={button} onClick={() => setStep(0)}>
                      Replay
                    </button>
                  )}
                  <span className="text-xs text-zinc-400">
                    {step}/{alert.line.length}
                  </span>
                </div>
              )}
              <button
                className={primary}
                onClick={() => {
                  setOriginal(alert.move);
                  setPreviousVerdict(alert.headline);
                  setAlert(undefined);
                  setPending(undefined);
                }}
              >
                Try again
              </button>
              <button className={button + ' ml-2'} onClick={() => play(alert.move, true)}>
                Play anyway
              </button>
            </>
          ) : original ? (
            <>
              <p>
                <b>{original.san}</b> · {previousVerdict}
              </p>
              <p>Play another move to compare.</p>
            </>
          ) : (
            <>
              <p className="font-semibold text-white">
                {mission === 'plan'
                  ? level === 0 && developed
                    ? 'Piece activated. Keep your position safe.'
                    : 'Improve the piece on ' + battle.focus + ' or build a clear advantage.'
                  : goals[mission]}
              </p>
              {mission === 'plan' && level < 3 && (
                <button
                  className={primary}
                  onClick={() => {
                    if (level > 0) setHelp(true);
                    showPage(0);
                  }}
                >
                  {count ? 'Replay the opening idea' : 'Show me why'}
                </button>
              )}
              {live?.text && <p className="text-sky-200">{live.text}</p>}
              {level === 3 ? (
                <p>Match · Feedback comes after the round.</p>
              ) : level === 2 ? (
                <p>
                  {notes.length > 0 && notes.at(-1)?.move === moves.at(-2)
                    ? notes.at(-1)?.note
                    : 'Play on your own. Feedback follows costly moves.'}
                </p>
              ) : level === 1 && !help ? (
                <p>Ask for a hint if you need one.</p>
              ) : !count ? (
                <p>{battle.why}</p>
              ) : (
                <p>
                  {last?.san} ·{' '}
                  {(last && threat(last)) ||
                    (marked
                      ? 'What changed? If it’s safe, activate the piece on ' + battle.focus + '.'
                      : mission === 'lead'
                        ? 'Check their threats. Can you trade an active piece without losing material?'
                        : 'What did their last move attack? Check both sides for loose pieces.')}
                </p>
              )}
              {level < 2 &&
                (hint ? (
                  <p className="text-[#a4d373]">{explain(fen, hint)} What would they play next?</p>
                ) : (
                  <button
                    className={button}
                    onClick={() => {
                      setHelp(true);
                      void run(async () => setHint((await analyse(fen)).uciMove));
                    }}
                  >
                    <Lightbulb className="mr-1 inline size-4" />
                    Show a candidate
                  </button>
                ))}
            </>
          )}
          {practice && <p className="text-xs text-zinc-400">Practice · Your first result is saved.</p>}
          {!demo && !pending && !busy && moves.length > 0 && (
            <button className={button} onClick={() => undo(review === 0 ? 1 : review)}>
              {review !== undefined ? 'Retry this turn' : 'Take back move'}
            </button>
          )}
          {!demo && !choice && (outcome || (started && level < 2)) && (
            <button
              className={button}
              aria-pressed={vision}
              onClick={() => {
                setVision(!vision);
                if (!outcome) setHelp(true);
              }}
            >
              {vision ? 'Hide' : 'Show'} X-Ray
            </button>
          )}
          {error && (
            <p role="alert" className="text-amber-300">
              {'Search interrupted. Your position is saved for this turn. Try your move again.'}
            </p>
          )}
        </div>
        <div className="mt-4 flex gap-4 border-t border-white/10 pt-3 text-xs text-zinc-400">
          <button className="cursor-pointer hover:text-white" onClick={retry}>
            Restart
          </button>
          {!outcome && (
            <button className="cursor-pointer hover:text-white" onClick={next}>
              Different position
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
