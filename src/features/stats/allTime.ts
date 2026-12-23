import type { ArchiveGame, Color } from '../../types/chess';
import { getTodayDateKey } from '../../db/database';

export interface Tally {
  games: number;
  win: number;
  draw: number;
  loss: number;
}

const empty = (): Tally => ({ games: 0, win: 0, draw: 0, loss: 0 });
const add = (t: Tally, r: ArchiveGame['result']) => {
  t.games++;
  t[r]++;
};
export const scoreOf = (t: Tally) => (t.games ? (t.win + t.draw / 2) / t.games : 0);

export interface Streak {
  length: number;
  from: number;
  to: number;
}

export interface AllTime {
  total: Tally;
  firstGame: number;
  lastGame: number;
  byColor: Record<Color, Tally>;
  byClass: Record<string, Tally>;
  /** How your wins and losses ended: [reason, count], most common first. */
  wins: [string, number][];
  losses: [string, number][];
  bestWinStreak: Streak;
  worstLossStreak: Streak;
  biggestUpset: ArchiveGame | null;
  topScalp: ArchiveGame | null;
  busiestDay: { date: string; games: number } | null;
  bestMonth: { month: string; score: number; games: number } | null;
  openings: { name: string; tally: Tally }[];
  openingsByColor: Record<Color, { name: string; tally: Tally }[]>;
  weekday: Tally[];
  hour: Tally[];
  /** Rated rating history per time class: [timestamp, rating]. */
  ratings: Record<string, [number, number][]>;
}

const tally = (map: Map<string, number>): [string, number][] =>
  [...map.entries()].sort((a, b) => b[1] - a[1]);

export function computeAllTime(games: ArchiveGame[]): AllTime | null {
  if (games.length === 0) return null;
  const sorted = [...games].sort((a, b) => a.endTime - b.endTime);

  const total = empty();
  const byColor: Record<Color, Tally> = { w: empty(), b: empty() };
  const byClass: Record<string, Tally> = {};
  const wins = new Map<string, number>();
  const losses = new Map<string, number>();
  const days = new Map<string, number>();
  const months = new Map<string, Tally>();
  const opens = new Map<string, Tally>();
  const opensByColor: Record<Color, Map<string, Tally>> = {
    w: new Map<string, Tally>(),
    b: new Map<string, Tally>(),
  };
  const weekday = Array.from({ length: 7 }, empty);
  const hour = Array.from({ length: 24 }, empty);
  const ratings: Record<string, [number, number][]> = {};

  let upset: ArchiveGame | null = null;
  let upsetGap = 0;
  let scalp: ArchiveGame | null = null;
  let bestWin: Streak = { length: 0, from: 0, to: 0 };
  let worstLoss: Streak = { length: 0, from: 0, to: 0 };
  let winRun: Streak = { length: 0, from: 0, to: 0 };
  let lossRun: Streak = { length: 0, from: 0, to: 0 };

  for (const g of sorted) {
    add(total, g.result);
    add(byColor[g.color], g.result);
    add((byClass[g.timeClass] ??= empty()), g.result);
    if (g.result === 'win') wins.set(g.how, (wins.get(g.how) ?? 0) + 1);
    if (g.result === 'loss') losses.set(g.how, (losses.get(g.how) ?? 0) + 1);

    const d = new Date(g.endTime);
    const dayKey = getTodayDateKey(d);
    days.set(dayKey, (days.get(dayKey) ?? 0) + 1);
    add((months.get(g.month) ?? (months.set(g.month, empty()), months.get(g.month)!)), g.result);
    add(weekday[(d.getDay() + 6) % 7], g.result);
    add(hour[d.getHours()], g.result);
    if (g.opening) {
      add((opens.get(g.opening) ?? (opens.set(g.opening, empty()), opens.get(g.opening)!)), g.result);
      const cm = opensByColor[g.color];
      add((cm.get(g.opening) ?? (cm.set(g.opening, empty()), cm.get(g.opening)!)), g.result);
    }

    if (g.rated && g.myElo) (ratings[g.timeClass] ??= []).push([g.endTime, g.myElo]);

    if (g.result === 'win' && g.rated && g.oppElo && g.myElo) {
      if (g.oppElo - g.myElo > upsetGap) {
        upsetGap = g.oppElo - g.myElo;
        upset = g;
      }
      if (!scalp || g.oppElo > (scalp.oppElo ?? 0)) scalp = g;
    }

    if (g.result === 'win') {
      winRun = winRun.length ? { ...winRun, length: winRun.length + 1, to: g.endTime } : { length: 1, from: g.endTime, to: g.endTime };
      if (winRun.length > bestWin.length) bestWin = winRun;
    } else winRun = { length: 0, from: 0, to: 0 };
    if (g.result === 'loss') {
      lossRun = lossRun.length ? { ...lossRun, length: lossRun.length + 1, to: g.endTime } : { length: 1, from: g.endTime, to: g.endTime };
      if (lossRun.length > worstLoss.length) worstLoss = lossRun;
    } else lossRun = { length: 0, from: 0, to: 0 };
  }

  let busiest: AllTime['busiestDay'] = null;
  for (const [date, n] of days) if (!busiest || n > busiest.games) busiest = { date, games: n };

  let bestMonth: AllTime['bestMonth'] = null;
  for (const [month, t] of months) {
    if (t.games < 20) continue;
    const s = scoreOf(t);
    if (!bestMonth || s > bestMonth.score) bestMonth = { month, score: s, games: t.games };
  }

  return {
    total,
    firstGame: sorted[0].endTime,
    lastGame: sorted[sorted.length - 1].endTime,
    byColor,
    byClass,
    wins: tally(wins),
    losses: tally(losses),
    bestWinStreak: bestWin,
    worstLossStreak: worstLoss,
    biggestUpset: upset,
    topScalp: scalp,
    busiestDay: busiest,
    bestMonth,
    openings: [...opens.entries()]
      .map(([name, t]) => ({ name, tally: t }))
      .sort((a, b) => b.tally.games - a.tally.games),
    openingsByColor: {
      w: [...opensByColor.w.entries()]
        .map(([name, t]) => ({ name, tally: t }))
        .sort((a, b) => b.tally.games - a.tally.games),
      b: [...opensByColor.b.entries()]
        .map(([name, t]) => ({ name, tally: t }))
        .sort((a, b) => b.tally.games - a.tally.games),
    },
    weekday,
    hour,
    ratings,
  };
}
