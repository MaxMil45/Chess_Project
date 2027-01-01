import { useEffect, useRef, useState } from 'react';
import { Chess, type Move } from 'chess.js';
import { ChessBoardStage } from '../../components/board/ChessBoardStage';
import { stockfishEngine } from '../../engine/stockfishController';
import { useAppStore } from '../../store/useAppStore';
import { tryMove, tryMoveUci, playMoveSound } from '../../utils/chessHelpers';
import {
  calls,
  keepHistory,
  logs,
  makeRound,
  reactionKey,
  scenarios,
  soundMove,
  type Call,
  type Scenario,
  type RoundLog,
} from './reactions';

const btn =
  'rounded-lg px-3 py-2 text-sm font-bold cursor-pointer border border-white/15 hover:bg-white/10 disabled:opacity-40';
const green =
  'rounded-lg px-4 py-2.5 text-sm font-bold cursor-pointer bg-[#a4d373] text-[#182211] hover:bg-[#b6e787]';
type Answer = { move: Move; sound: boolean; punish?: Move; call: Call };

export function WhatChanged() {
  const [round, setRound] = useState(() => makeRound(logs()));
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [done, setDone] = useState<RoundLog>();
  const setTab = useAppStore((s) => s.setActiveTab);
  function record(answer: Answer) {
    const all = [...answers, answer];
    setAnswers(all);
    if (all.length !== round.length) return;
    const log: RoundLog = {
      at: Date.now(),
      ids: round.map((r) => r.id),
      sound: all.filter((a) => a.sound).length,
      reads: all.filter((a, i) => a.call === round[i].call).length,
      missed: round.filter((r, i) => !all[i].sound || all[i].call !== r.call).map((r) => r.call),
    };
    setDone(log);
    try {
      localStorage.setItem(reactionKey, JSON.stringify(keepHistory([...logs(), log])));
    } catch {
      /* session only */
    }
  }
  if (done)
    return (
      <div className="mx-auto max-w-lg space-y-4 p-6 text-zinc-100">
        <h2 className="text-2xl font-bold">Five replies faced</h2>
        <p className="text-lg text-lime-300">
          {done.sound}/5 sound moves · {done.reads}/5 matched the coach
        </p>
        <p>
          {done.sound === 5
            ? 'You handled all five. Try it without prompts in a battle.'
            : 'The next round adapts to the replies you found tricky.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <button className={green} onClick={() => setTab('middlegame', 'fresh')}>
            Play a fresh battle
          </button>
          <button
            className={btn}
            onClick={() => {
              setAnswers([]);
              setDone(undefined);
              setRound(makeRound(logs()));
            }}
          >
            Another five
          </button>
        </div>
        <button className={btn} onClick={() => setTab('dashboard')}>
          My real games
        </button>
      </div>
    );
  return <Turn key={answers.length} start={round[answers.length]} index={answers.length} record={record} />;
}

function Turn({ start, index, record }: { start: Scenario; index: number; record: (a: Answer) => void }) {
  const [item, setItem] = useState(start);
  const first = useRef<Answer | null>(null);
  return (
    <Question
      key={item.id}
      item={item}
      index={index}
      practice={!!first.current}
      switchTo={(variant, answer) => {
        first.current ??= answer;
        setItem(variant);
      }}
      record={(answer) => record(first.current ?? answer)}
    />
  );
}

function Question({
  item,
  index,
  record,
  switchTo,
  practice,
}: {
  item: Scenario;
  index: number;
  record: (a: Answer) => void;
  switchTo: (s: Scenario, a: Answer) => void;
  practice: boolean;
}) {
  const theme = useAppStore((s) => s.boardTheme);
  const [revealed, setRevealed] = useState(false);
  const [call, setCall] = useState<Call>();
  const [answer, setAnswer] = useState<Answer>();
  const [pending, setPending] = useState<Move>();
  const [error, setError] = useState(false);
  const [view, setView] = useState<'idea' | 'played' | 'reply' | 'example'>('idea');
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    const timer = setTimeout(() => setRevealed(true), 850);
    return () => {
      alive.current = false;
      clearTimeout(timer);
      stockfishEngine.stop();
    };
  }, []);
  const color = item.example.color;
  async function play(from: string, to: string, promotion?: string) {
    if (!call || pending || answer) return;
    const move = tryMove(new Chess(item.reply.after), from, to, promotion);
    if (!move) return;
    setError(false);
    setPending(move);
    try {
      const search = async (fen: string) => {
        const line = (await stockfishEngine.analyze({ fen, depth: 12, multipv: 1 })).lines[0];
        if (!alive.current || !line) throw new Error();
        return line;
      };
      const before = await search(move.before);
      const after = await search(move.after);
      const sound = soundMove(move, before, after);
      const punish = tryMoveUci(new Chess(move.after), after.uciMove) ?? undefined;
      setAnswer({ move, sound, call, punish });
      setView(!sound ? 'played' : move.lan === item.example.lan ? 'example' : 'idea');
      playMoveSound(move, new Chess(move.after).inCheck());
    } catch {
      if (alive.current) setError(true);
    } finally {
      if (alive.current) setPending(undefined);
    }
  }
  const last =
    pending ??
    (answer && view === 'played'
      ? answer.move
      : answer && view === 'reply'
        ? answer.punish
        : answer && view === 'example'
          ? item.example
          : revealed
            ? item.reply
            : undefined);
  const arrow =
    answer && (view === 'idea' ? item.example : view === 'played' && !answer.sound ? answer.punish : undefined);
  return (
    <div className="h-full overflow-y-auto bg-[#161512] text-zinc-100">
      <div className="mx-auto grid max-w-5xl gap-4 p-3 md:grid-cols-[minmax(0,1fr)_minmax(300px,36%)]">
        <div className="mx-auto w-full max-w-[min(64dvh,610px)]">
          <div className="mb-2 flex justify-between text-xs">
            <b>You play {color === 'w' ? 'White' : 'Black'}</b>
            <span>{index + 1} / 5</span>
          </div>
          <ChessBoardStage
            fen={last?.after ?? item.start}
            orientation={color === 'w' ? 'white' : 'black'}
            theme={theme}
            allowedColor={color}
            interactive={!!call && !answer && !pending}
            lastMove={last ? [last.from, last.to] : null}
            customArrows={
              arrow ? [{ from: arrow.from, to: arrow.to, color: view === 'idea' ? '#81b64c' : '#f59e0b' }] : []
            }
            onMove={(f, t, p) => void play(f, t, p)}
          />
        </div>
        <div className="h-fit space-y-4 rounded-xl border border-white/10 bg-[#22211d] p-4" aria-live="polite">
          <div className="flex gap-1">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className={'h-1 flex-1 rounded ' + (i <= index ? 'bg-[#a4d373]' : 'bg-white/10')} />
            ))}
          </div>
          {practice && <p className="text-xs text-zinc-400">Practice · First attempt counts</p>}
          {!answer ? (
            <>
              <h2 className="text-xl font-bold">
                {!revealed
                  ? 'Watch their move…'
                  : pending
                    ? 'Checking…'
                    : call
                      ? 'Play your move'
                      : 'What changed?'}
              </h2>
              {revealed && !pending && (
                <>
                  <p>
                    They played <b>{item.reply.san}</b> · {item.reply.from} → {item.reply.to}
                  </p>
                  {calls.map((name, i) => (
                    <button
                      key={name}
                      className={
                        btn +
                        ' flex w-full items-center justify-between aria-pressed:border-lime-400 aria-pressed:text-lime-300'
                      }
                      aria-pressed={call === name}
                      onClick={() => setCall(name)}
                    >
                      {name}
                      <span className="text-xs font-normal text-zinc-400">
                        {['Keep my plan', 'Handle a threat', 'Create a threat'][i]}
                      </span>
                    </button>
                  ))}
                  <button
                    className={btn}
                    onClick={() => {
                      setRevealed(false);
                      setCall(undefined);
                    }}
                  >
                    Rewind
                  </button>
                </>
              )}
              {!revealed && (
                <button className={btn} onClick={() => setRevealed(true)}>
                  Show their move
                </button>
              )}
              {error && <p>Analysis interrupted. Try your move again.</p>}
            </>
          ) : (
            <>
              <h2 className="text-xl font-bold">
                {answer.sound ? 'Sound move · ' + answer.move.san : 'Look again · ' + answer.move.san}
              </h2>
              {view === 'idea' || view === 'example' ? (
                <p>
                  <b className="text-[#a4d373]">
                    {item.call} · {item.example.san}
                  </b>
                  <br />
                  {item.why}
                </p>
              ) : (
                <p>
                  {view === 'reply'
                    ? 'Their reply · ' + answer.punish?.san
                    : answer.sound
                      ? 'Your move works.'
                      : answer.punish
                        ? 'They can reply with ' + answer.punish.san + '.'
                        : 'This move ends the game.'}
                </p>
              )}
              {answer.call !== item.call && (
                <p className="text-xs text-zinc-300">
                  You chose {answer.call} · Coach chose {item.call}
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <button className={btn} onClick={() => setView(view === 'idea' ? 'example' : 'idea')}>
                  {view === 'idea' ? 'Play example' : 'Coach’s idea'}
                </button>
                <button className={btn} onClick={() => setView('played')}>
                  My move
                </button>
                {answer.punish && (
                  <button className={btn} onClick={() => setView('reply')}>
                    Their reply
                  </button>
                )}
              </div>
              <button className={green} onClick={() => record(answer)}>
                {index === 4 ? 'See results' : 'Next position'}
              </button>
              <div className="border-t border-white/10 pt-3">
                <p className="mb-2 text-xs text-zinc-400">Same board, different reply</p>
                {scenarios
                  .find((group) => group.includes(item))
                  ?.filter((v) => v !== item)
                  .map((v) => (
                    <button key={v.id} className={btn + ' mr-1'} onClick={() => switchTo(v, answer)}>
                      Try {v.reply.san}
                    </button>
                  ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
