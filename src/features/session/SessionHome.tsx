import { liveQuery } from 'dexie';
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { SessionPlay } from '../../views';
import { db } from '../../db/database';
import type { NemesisCard } from '../../types/chess';
import { loadProgress, positionKey } from '../arcade/moments';
import { btn, primary } from '../arcade/ui';
import { DashboardView, type DashboardViewProps } from '../dashboard/DashboardView';
import { useReviewedGames } from '../review/useReviewedGames';
import { stopSync, subscribeSync, syncGames, syncState } from './gameSync';
import { PATTERNS } from './outcome';
import { findOwn, loadSessions, pickReturns, planSession, stepFen, trend, type SessionPlan, type Trend } from './plan';

import { ENOUGH_GAMES } from '../dashboard/firstGames';
import { DailyPractice } from './DailyPractice';

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** Today: the session from the player's own games on top of the usual overview. */
export const SessionHome: React.FC<Omit<DashboardViewProps, 'session'> & { onNemesisUpdated: () => void }> = ({ onNemesisUpdated, ...props }) => {
  const { defaultAccount, setActiveTab } = useAppStore();
  const saved = useReviewedGames();
  const sync = useSyncExternalStore(subscribeSync, syncState);
  const [playing, setPlaying] = useState<{ n: number; plan: SessionPlan } | null>(null);

  const [cards, setCards] = useState<NemesisCard[]>([]);
  useEffect(() => {
    const sub = liveQuery(() => db.nemesisCards.toArray()).subscribe({
      next: setCards,
      error: (error) => console.error('Could not read My Mistakes:', error),
    });
    return () => sub.unsubscribe();
  }, []);
  // Left open overnight, the page has to notice what is due today.
  const [day, setDay] = useState(() => new Date().toDateString());
  useEffect(() => {
    const look = () => setDay(new Date().toDateString());
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, []);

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
  const makePlan = () => {
    const progress = loadProgress();
    return planSession(findOwn(saved, progress), progress, loadSessions().at(-1)?.pattern ?? null, Date.now(), Math.random, cards);
  };
  const upNext = useCallback(() => {
    const progress = loadProgress();
    return new Set(pickReturns(findOwn(saved, progress), cards, progress, Date.now()).map((s) => positionKey(stepFen(s)!)));
  }, [saved, cards]);
  const plan = useMemo(makePlan, [step, active, cards, day]); // eslint-disable-line react-hooks/exhaustive-deps

  const begin = (p: SessionPlan) => setPlaying({ n: (playing?.n ?? 0) + 1, plan: p });

  const leave = () => {
    setPlaying(null);
    onNemesisUpdated();
  };

  if (playing) {
    return <SessionPlay key={playing.n} plan={playing.plan} trend={numbers} upNext={upNext} onAgain={() => begin(makePlan())} onLeave={leave} />;
  }

  const sessions = loadSessions();
  const latest = sessions.at(-1);
  const doneToday = latest !== undefined && sameDay(latest.at, Date.now());
  const back = plan.steps.filter((s) => s.back).length;
  const own = plan.steps.filter((s) => !s.back && (s.kind === 'find' || s.kind === 'safe')).length;
  const dangers = plan.steps.filter((s) => !s.back && s.kind === 'danger').length;
  const puzzles = plan.steps.filter((s) => s.kind === 'puzzle').length;
  const finish = plan.steps.some((s) => !s.back && s.kind === 'finish');
  const reading = sync.running && saved.length < ENOUGH_GAMES;
  const pattern = PATTERNS[plan.pattern];

  // Without games there is nothing to build a session from: the first screen asks for the account.
  const practice = <DailyPractice games={saved} />;
  if (!defaultAccount && saved.length === 0) return <DashboardView {...props} practice={practice} />;

  const session = (
    <section aria-labelledby="session-title" className="rounded-2xl p-4 sm:p-6 bg-[#81b64c]/[0.1] border border-[#81b64c]/50 grid md:grid-cols-2 gap-5 md:gap-8">
      <div className="space-y-3">
        <div>
          <h2 id="session-title" className="text-lg sm:text-xl font-extrabold text-white text-balance">
            {reading ? 'Reading your games…' : doneToday ? 'Session done. Go and use it.' : own + dangers > 0 || finish ? '10 minutes on your own games' : back > 0 ? 'Old mistakes, second try' : 'A few puzzles'}
          </h2>
          <p className="mt-1 text-sm text-zinc-200">
            {reading ? (
              `This first time takes a minute or two. You can start as soon as ${ENOUGH_GAMES} games are read.`
            ) : (
              <>
                <b className="text-white">{pattern.name}.</b>{' '}
                {plan.missed > 0 ? `You missed this ${plan.missed === 1 ? 'once' : `${plan.missed} times`} in your recent games.` : 'Today’s pattern.'}
              </>
            )}
          </p>
          {!reading && back > 0 && (
            <p className="mt-1 text-sm text-zinc-200">
              {back === 1 ? '1 mistake is back' : `${back} mistakes are back`}
              {plan.latest ? `, 1 new one is from ${plan.latest.newest ? 'your latest game' : 'a recent game'}` : ''}.
            </p>
          )}
        </div>
        <button className={`${doneToday ? btn : primary} w-full py-3.5 text-base`} disabled={reading} onClick={() => begin(plan)}>
          {reading ? `${sync.done} of ${sync.total || '…'} games read` : doneToday ? 'Another session' : 'Start'}
        </button>
        {reading && (
          <p className="text-[13px] text-zinc-300">
            Reading carries on while you do something else.{' '}
            <button className="font-bold text-zinc-100 hover:text-white underline underline-offset-2 cursor-pointer" onClick={() => setActiveTab('tactics')}>
              Solve puzzles while you wait
            </button>
          </p>
        )}
        {defaultAccount && !sync.running && !sync.error && saved.length > 0 && saved.length < ENOUGH_GAMES && (
          <p className="text-[13px] text-zinc-300">
            Only {saved.length} of your games so far, so today is mostly puzzles. Each game you play adds moments of your own.
          </p>
        )}
        {!reading && plan.steps.some((s) => s.kind !== 'puzzle') && (
          <ol className="text-[13px] text-zinc-300 space-y-0.5 list-decimal pl-5">
            {back > 0 && <li>{back === 1 ? 'A mistake' : `${back} mistakes`} from before: do you see it now?</li>}
            {own > 0 && <li>{own === 1 ? 'A moment' : `${own} moments`} from your games: what would you play now?</li>}
            <li>
              {puzzles} puzzles{own > 0 ? ' with the same idea' : ''}
            </li>
            {dangers > 0 && <li>{dangers === 1 ? 'A piece' : `${dangers} pieces`} you lost: spot the danger first</li>}
            {finish && <li>A winning game that got away: finish it</li>}
          </ol>
        )}
      </div>
      <div className="space-y-2">
        {numbers && <Numbers trend={numbers} />}
        {defaultAccount && (
          <div className="flex items-center justify-between gap-3 text-xs text-zinc-400">
            <span aria-live="polite">
              {sync.running
                ? sync.total
                  ? `Reading game ${Math.min(sync.done + 1, sync.total)} of ${sync.total}`
                  : 'Looking for new games'
                : `${saved.length} game${saved.length === 1 ? '' : 's'} read`}
            </span>
            {!sync.running && (
              <button className="font-bold text-zinc-200 hover:text-white underline underline-offset-2 cursor-pointer" onClick={() => void syncGames(defaultAccount, true)}>
                Check for new games
              </button>
            )}
          </div>
        )}
        {sync.error && <p className="text-xs text-amber-200">{sync.error}</p>}
      </div>
    </section>
  );
  return <DashboardView {...props} practice={practice} session={session} />;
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
  const gifts = (g: Trend['now']['gifts']) => g.of ? `${g.taken} of ${g.of}` : 'No chances';
  add(
    'Gifts you took',
    gifts(now.gifts),
    now.gifts.of && before?.gifts.of ? gifts(before.gifts) : undefined,
    share(now.gifts.taken, now.gifts.of),
    before && share(before.gifts.taken, before.gifts.of),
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
