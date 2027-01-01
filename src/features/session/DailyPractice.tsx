import { useMemo, useState } from 'react';
import type { ReviewedGame } from '../../types/chess';
import { useAppStore } from '../../store/useAppStore';
import { logs } from '../middlegame/reactions';
import { transfer, type Ratings } from './transfer';

function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
const ratingKey = 'kf-game-confidence';
const day = (at: number) => new Date(at).toDateString();
const card =
  'rounded-xl border border-white/10 bg-[#24231f] p-3 text-left text-sm font-bold hover:border-lime-300 cursor-pointer';

export function DailyPractice({ games }: { games: ReviewedGame[] }) {
  const { setActiveTab, defaultAccount } = useAppStore();
  const [ratings, setRatings] = useState(() => read<Ratings>(ratingKey, {}));
  const history = logs();
  const since = history[0]?.at ?? Infinity;
  const { speed, latest, before, after } = useMemo(() => transfer(games, since, ratings), [games, since, ratings]);
  const today = day(Date.now());
  const reaction = history.find((r) => day(r.at) === today);
  const battles = read<{ at: number }[]>('kf-battle-history', []);
  const played = latest && day(latest.playedAt) === today;
  const change =
    before.games >= 10 && after.games >= 10 && before.big !== null && after.big !== null
      ? after.big - before.big
      : null;
  const done = [!!reaction, Array.isArray(battles) && battles.some((r) => r && day(r.at) === today), !!played];
  const format = (n: number | null, suffix = '') => (n === null ? '—' : n.toFixed(1) + suffix);
  const ratio = (a: number, b: number) => (b ? a + ' / ' + b : '—');
  const rows: [string, (v: typeof before) => string][] = [
    ['Big mistakes / game ↓', (v) => format(v.big)],
    ['Pieces or mates given away / game ↓', (v) => (v.games ? format(v.given) : '—')],
    ['Chances taken ↑', (v) => ratio(v.gifts.taken, v.gifts.of)],
    ['Winning positions won ↑', (v) => ratio(v.winning.won, v.winning.of)],
    ['Middlegame accuracy ↑', (v) => format(v.middle, '%')],
    ['Rushed / timed mistakes ↓', (v) => ratio(v.rushed, v.timed)],
    ['Confidence ↑', (v) => (v.ratings ? format(v.confidence) + '/5 (' + v.ratings + ')' : '—')],
  ];
  const label = (i: number, name: string, time: string) => (
    <>
      <span className="block text-xs text-[#a4d373]">{done[i] ? '✓ Done' : i + 1 + ' · ' + time}</span>
      {name}
    </>
  );
  return (
    <section className="space-y-3 rounded-2xl border border-white/10 bg-[#1d1c19] p-4 text-zinc-100">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">What changed?</h2>
        <span className="text-xs text-zinc-400">{done.filter(Boolean).length} / 3 today</span>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <button className={card} onClick={() => setActiveTab('middlegame', 'react')}>
          {label(0, 'Face five replies', '3 min')}
        </button>
        <button className={card} onClick={() => setActiveTab('middlegame', 'fresh')}>
          {label(1, 'Fresh battle', '5 min')}
        </button>
        <a
          className={card}
          href={defaultAccount?.site === 'lichess' ? 'https://lichess.org/' : 'https://www.chess.com/play/online'}
          target="_blank"
          rel="noreferrer"
        >
          {label(2, 'Play a real game ↗', speed || 'rapid')}
        </a>
      </div>
      <p className="text-sm text-zinc-300">
        Before each move, ask “What did they just change?”{' '}
        <button className="underline" onClick={() => setActiveTab('review')}>
          Review a game
        </button>
      </p>
      {latest && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
          How confident did you feel in your latest {speed} game?
          <span>Lost</span>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              aria-pressed={ratings[latest.id]?.rating === n}
              className="size-8 cursor-pointer rounded-lg bg-white/10 aria-pressed:bg-[#a4d373] aria-pressed:text-black"
              onClick={() => {
                const next = { ...ratings, [latest.id]: { rating: n, lastPracticedAt: Date.now() } };
                setRatings(next);
                try {
                  localStorage.setItem(ratingKey, JSON.stringify(next));
                } catch {
                  /* session only */
                }
              }}
            >
              {n}
            </button>
          ))}
          <span>Confident</span>
        </div>
      )}
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold text-[#a4d373]">
          Is practice helping? · {latest ? speed + ' games' : 'Real-game progress'}
        </summary>
        {change !== null && (
          <p className="mt-2">
            {Math.abs(change) < 0.05
              ? 'Big mistakes per game are about the same.'
              : Math.abs(change).toFixed(1) +
                (change < 0 ? ' fewer' : ' more') +
                ' big mistakes per game since you started.'}
          </p>
        )}
        {!latest ? (
          <p className="mt-2">Review a rapid game to start your baseline.</p>
        ) : (
          <>
            <table className="my-3 w-full text-right text-xs sm:text-sm">
              <thead>
                <tr>
                  <th className="text-left">Real games</th>
                  <th>Before ({before.games})</th>
                  <th>Since ({after.games})</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([name, show]) => (
                  <tr className="border-t border-white/10" key={name}>
                    <td className="py-2 text-left">{name}</td>
                    <td>{show(before)}</td>
                    <td>{show(after)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="text-xs text-zinc-400">
              {Number.isFinite(since)
                ? 'Up to 40 reviewed games each side of ' +
                  new Date(since).toLocaleDateString() +
                  ', your first five-reply round.'
                : 'Finish a five-reply round to start comparing.'}{' '}
              A dash means no data. Small samples can fluctuate. This cannot prove what caused a change.
            </p>
            <p className="mt-1 text-xs text-zinc-400">
              Big mistakes cost at least 20 points of winning chances. Rushed mistakes took under 8 seconds with
              over 30% of the clock left, excluding recaptures.
            </p>
          </>
        )}
      </details>
    </section>
  );
}
