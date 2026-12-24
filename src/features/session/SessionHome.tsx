import React, { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { SessionPlay } from '../../views';
import { loadProgress } from '../arcade/moments';
import { btn, primary } from '../arcade/ui';
import { BackupReminder } from '../dashboard/BackupReminder';
import { useReviewedGames } from '../review/useReviewedGames';
import { AccountForm } from './AccountForm';
import { stopSync, subscribeSync, syncGames, syncState } from './gameSync';
import { PATTERNS } from './outcome';
import { findOwn, loadSessions, planSession, trend, type SessionPlan, type Trend } from './plan';

/** With fewer games than this the first session would be mostly generic puzzles. */
const ENOUGH_GAMES = 5;

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export const SessionHome: React.FC = () => {
  const { defaultAccount, setActiveTab } = useAppStore();
  const saved = useReviewedGames();
  const sync = useSyncExternalStore(subscribeSync, syncState);
  const [playing, setPlaying] = useState<{ n: number; plan: SessionPlan } | null>(null);
  const [editing, setEditing] = useState(false);

  const active = playing !== null;
  useEffect(() => {
    if (!defaultAccount) return;
    // The board needs the engines more than the background does.
    if (active) stopSync();
    else void syncGames(defaultAccount);
  }, [defaultAccount, active]);

  // While games stream in, a new reading every five is often enough.
  const step = sync.running ? Math.floor(saved.length / 5) : saved.length;
  const numbers = useMemo(() => trend(saved), [step]); // eslint-disable-line react-hooks/exhaustive-deps
  const makePlan = () => planSession(findOwn(saved), loadProgress(), loadSessions().at(-1)?.pattern ?? null, Date.now(), Math.random);
  const plan = useMemo(makePlan, [step, active]); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (p: SessionPlan) => setPlaying({ n: (playing?.n ?? 0) + 1, plan: p });

  if (playing) {
    return <SessionPlay key={playing.n} plan={playing.plan} trend={numbers} onAgain={() => begin(makePlan())} onLeave={() => setPlaying(null)} />;
  }

  const sessions = loadSessions();
  const latest = sessions.at(-1);
  const doneToday = latest !== undefined && sameDay(latest.at, Date.now());
  const own = plan.steps.filter((s) => s.kind === 'find' || s.kind === 'safe').length;
  const dangers = plan.steps.filter((s) => s.kind === 'danger').length;
  const puzzles = plan.steps.filter((s) => s.kind === 'puzzle').length;
  const finish = plan.steps.some((s) => s.kind === 'finish');
  const reading = sync.running && saved.length < ENOUGH_GAMES;
  const pattern = PATTERNS[plan.pattern];

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-4 sm:p-6 lg:p-10">
      <div className="max-w-xl mx-auto space-y-5">
        <BackupReminder hasData={saved.length > 0} />

        {!defaultAccount && saved.length === 0 ? (
          <section className="space-y-4">
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white text-balance">Train on the games you really played</h1>
              <p className="mt-1.5 text-sm text-zinc-300">
                Your games are searched for wins you missed and pieces you lost. Then you play those moments again. No login: only public games are read.
              </p>
            </div>
            <AccountForm />
            <div className="flex flex-col sm:flex-row gap-2">
              <button className={`${btn} flex-1 py-3`} onClick={() => begin(plan)}>
                Try it with puzzles first
              </button>
              <button className={`${btn} flex-1 py-3`} onClick={() => setActiveTab('basics')}>
                I’m new to chess
              </button>
            </div>
          </section>
        ) : (
          <>
            <section className="space-y-4">
              <div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-white text-balance">
                  {reading ? 'Reading your games…' : doneToday ? 'Done for today. Go and use it.' : own + dangers > 0 || finish ? 'Today: 10 minutes on your own games' : 'Today: a few puzzles'}
                </h1>
                {reading ? (
                  <p className="mt-2 text-sm text-zinc-300">
                    Looking for wins you missed and pieces you lost. This first time takes a minute or two. You can start as soon as {ENOUGH_GAMES} games are read; the rest follow later.
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-zinc-200">
                    {plan.missed > 0 ? (
                      <>
                        <b className="text-white">{pattern.name}.</b> You missed this {plan.missed === 1 ? 'once' : `${plan.missed} times`} in your recent games.
                      </>
                    ) : (
                      <>
                        <b className="text-white">{pattern.name}.</b> Today’s pattern.
                      </>
                    )}
                  </p>
                )}
              </div>
              <button className={`${doneToday ? btn : primary} w-full py-4 text-base`} disabled={reading} onClick={() => begin(plan)}>
                {reading ? `${sync.done} of ${sync.total || '…'} games read` : doneToday ? 'Another session' : 'Start'}
              </button>
              {!reading && plan.steps.some((s) => s.kind !== 'puzzle') && (
                <ol className="text-sm text-zinc-300 space-y-1 list-decimal pl-5">
                  {own > 0 && <li>{own === 1 ? 'A moment' : `${own} moments`} from your games: what would you play now?</li>}
                  <li>{puzzles} puzzles{own > 0 ? ' with the same idea' : ''}</li>
                  {dangers > 0 && <li>{dangers === 1 ? 'A piece' : `${dangers} pieces`} you lost: spot the danger first</li>}
                  {finish && <li>A winning game that got away: finish it</li>}
                </ol>
              )}
            </section>

            {numbers && <Numbers trend={numbers} />}

            <section className="space-y-2 text-xs text-zinc-400">
              {editing || !defaultAccount ? (
                <AccountForm onDone={defaultAccount ? () => setEditing(false) : undefined} />
              ) : (
                <div className="flex items-center justify-between gap-3">
                  <span aria-live="polite">
                    <b className="text-zinc-200">{defaultAccount.username}</b>
                    {' · '}
                    {sync.running
                      ? sync.total
                        ? `reading game ${Math.min(sync.done + 1, sync.total)} of ${sync.total}`
                        : 'looking for new games'
                      : `${saved.length} game${saved.length === 1 ? '' : 's'} read`}
                  </span>
                  <span className="flex gap-1.5 shrink-0">
                    <button className={btn} disabled={sync.running} onClick={() => void syncGames(defaultAccount, true)}>
                      Check for games
                    </button>
                    <button className={btn} onClick={() => setEditing(true)}>
                      Change
                    </button>
                  </span>
                </div>
              )}
              {sync.error && <p className="text-amber-200">{sync.error}</p>}
            </section>
          </>
        )}
      </div>
    </div>
  );
};

/** The only score that matters: what happens in real games. */
export const Numbers: React.FC<{ trend: Trend }> = ({ trend: { timeClass, now, before } }) => {
  const share = (a: number, b: number) => (b ? a / b : null);
  const rows: { label: string; value: string; was?: string; better: boolean | null }[] = [];
  const add = (label: string, value: string, was: string | undefined, a: number | null, b: number | null | undefined, up: boolean) =>
    rows.push({ label, value, was, better: a === null || b === null || b === undefined || Math.abs(a - b) < 0.05 ? null : a > b === up });
  add(
    'Winning positions you won',
    `${now.winning.won} of ${now.winning.of}`,
    before ? `${before.winning.won} of ${before.winning.of}` : undefined,
    share(now.winning.won, now.winning.of),
    before && share(before.winning.won, before.winning.of),
    true
  );
  add(
    'Two- and three-move wins you found',
    `${now.deeper.found} of ${now.deeper.of}`,
    before ? `${before.deeper.found} of ${before.deeper.of}` : undefined,
    share(now.deeper.found, now.deeper.of),
    before && share(before.deeper.found, before.deeper.of),
    true
  );
  add('Pieces or mates given away per game', now.given.toFixed(1), before?.given.toFixed(1), now.given, before?.given, false);
  return (
    <section aria-labelledby="numbers-title">
      <h2 id="numbers-title" className="text-sm font-bold text-white">
        Your last {now.games} {timeClass} game{now.games === 1 ? '' : 's'}
      </h2>
      <dl className="mt-1 divide-y divide-white/[0.08]">
        {rows.map((r) => (
          <div key={r.label} className="py-2.5 flex items-baseline justify-between gap-3">
            <dt className="text-sm text-zinc-300">{r.label}</dt>
            <dd className="text-right shrink-0">
              <span className="text-lg font-extrabold text-white tabular-nums">{r.value}</span>
              {r.was && (
                <span className={`block text-xs ${r.better === null ? 'text-zinc-400' : r.better ? 'text-[#9ad163]' : 'text-amber-300'}`}>
                  {r.better === null ? 'about the same as' : r.better ? 'better than' : 'worse than'} {r.was} before
                </span>
              )}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
};
