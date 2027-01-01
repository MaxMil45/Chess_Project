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
import {
  activePiece,
  battles,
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
  freshBattle,
  historyKey,
  lesson,
  levels,
  training,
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

export function BattleCoach({ onJump }: { onJump: (id: string) => void }) {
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
  const [loading, setLoading] = useState(false);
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
  const fresh = battle.id.startsWith('fresh-');
  const [started, setStarted] = useState(fresh || level >= 2);
  const [help, setHelp] = useState(false);
  const [vision, setVision] = useState(false);
  const [notes, setNotes] = useState<Lesson[]>([]);
  const [review, setReview] = useState<number>();
  const [preview, setPreview] = useState<Lesson>();
  const [step, setStep] = useState(0);
  const [ignored, setIgnored] = useState(false);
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
  const frame = preview && (step === 0 ? preview.move : preview.line[step - 1]);
  const shown =
    (preview && step === -1 ? preview.move.before : frame?.after) ??
    (review === 0 ? battle.fen : review ? moves[review - 1].after : (pending?.after ?? fen));
  const last = preview ? frame : review !== undefined ? moves[review - 1] : (pending ?? moves.at(-1));
  const count = Math.ceil(moves.length / 2);
  const material = computeMaterialDiff(shown).diff * (battle.color === 'w' ? 1 : -1);
  const developed = activePiece(battle, moves);
  const marked = mission === 'plan' && !developed && new Chess(fen).get(battle.focus)?.color === battle.color;
  const arrow = preview ? (step === -1 ? preview.better : preview.line[step]?.lan) : alert?.reply || hint;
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

  function play(move: Move, accepted = false) {
    void run(async () => {
      const game = new Chess(battle.fen);
      for (const m of [...moves, move]) game.move(m);
      setPending(move);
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
        const recovered = (ignored || risky) && end === 'Mission complete';
        const won = (!recovered && end === 'Mission complete') || end === 'Mate delivered';
        setOutcome(recovered ? 'Recovered after a mistake' : end);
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
      if (risky) setIgnored(true);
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
            Material {material > 0 ? '+' : ''}
            {material} · {count}/{turns} moves
          </span>
        </div>
        <ChessBoardStage
          fen={shown}
          orientation={battle.color === 'w' ? 'white' : 'black'}
          theme={boardTheme}
          interactive={started && !busy && !pending && !outcome}
          allowedColor={battle.color}
          lastMove={last ? [last.from, last.to] : null}
          showBoardVision={vision && (level < 2 || !!outcome)}
          highlightedSquares={
            level === 0 && started && !pending && !outcome && (marked || (mission === 'safe' && started && !count))
              ? [{ square: battle.focus, color: '#eab308' }]
              : []
          }
          customArrows={
            arrow
              ? [
                  {
                    from: arrow.slice(0, 2),
                    to: arrow.slice(2, 4),
                    color: alert || (preview && step !== -1) ? '#f97316' : '#81b64c',
                  },
                ]
              : []
          }
          onMove={(from, to, promotion) => {
            const move = tryMove(new Chess(fen), from, to, promotion);
            if (move && !pending && !outcome) play(move);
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
          {outcome || (alert ? 'Spot their reply' : started ? missions[mission] : 'What’s your plan?')}
        </h2>
        <div aria-live="polite" className="space-y-3 text-sm leading-relaxed text-zinc-300">
          {outcome ? (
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
                  {preview.note} {alternative(preview)}{' '}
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
              <p>
                After {alert.move.san} · {alert.note}
              </p>
              <p className="font-mono text-amber-300">{alert.line.map((m) => m.san).join(' ')}</p>
              <button
                className={primary}
                onClick={() => {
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
          ) : (
            <>
              <p className="font-semibold text-white">
                {mission === 'plan'
                  ? level === 0 && developed
                    ? 'Piece activated. Keep your position safe.'
                    : 'Improve the piece on ' + battle.focus + ' or build a clear advantage.'
                  : goals[mission]}
              </p>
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
          {(outcome || (started && level < 2)) && (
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
