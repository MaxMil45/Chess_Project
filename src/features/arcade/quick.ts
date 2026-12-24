/** Flip Side's quick game: ten moves against the clock, starting where one of the player's own games went wrong. */
import { Chess } from 'chess.js';
import type { Color } from '../../types/chess';
import { trimRushRuns } from '../../db/localProgress';
import { pickRun, type GameMoment, type MomentProgress } from './moments';

export const QUICK_MOVES = 10;
export const QUICK_TIMES = [180, 60] as const;
export type QuickSeconds = (typeof QUICK_TIMES)[number];

export const POINTS = { move: 10, maxStreak: 5, caught: 50, punished: 20, safe: 20, mate: 100 } as const;

/** Points for a move without a mistake. `streak` counts it. */
export const movePoints = (streak: number): number => POINTS.move * Math.min(POINTS.maxStreak, streak);

export interface QuickStart {
  fen: string;
  color: Color;
  lead: { fenBefore: string; san: string; uci: string }[];
  /** Missing when it starts from an ordinary opening. */
  moment?: GameMoment;
}

/** For a player whose games have not been searched yet. */
const OPENINGS = [
  'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6 d3 d6',
  'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6',
  'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 O-O',
  'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6',
  'e4 e6 d4 d5 Nc3 Nf6 Bg5 Be7 e5 Nfd7',
  'd4 Nf6 Bf4 g6 e3 Bg7 Nf3 O-O Be2 d6',
  'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6 Nc3 Bb4',
];

export function openingStart(random: () => number): QuickStart {
  const color: Color = random() < 0.5 ? 'w' : 'b';
  const sans = OPENINGS[Math.floor(random() * OPENINGS.length)].split(' ');
  const chess = new Chess();
  for (const san of color === 'w' ? sans : sans.slice(0, -1)) chess.move(san);
  const lead = chess
    .history({ verbose: true })
    .slice(-4)
    .map((m) => ({ fenBefore: m.before, san: m.san, uci: m.lan }));
  return { fen: chess.fen(), color, lead };
}

/** Failed positions come back first. `last` is skipped, so two games in a row never start the same way. */
export function quickStart(
  moments: GameMoment[],
  progress: MomentProgress,
  seconds: QuickSeconds,
  last: string | null,
  now: number,
  random: () => number
): QuickStart {
  const others = moments.filter((m) => m.id !== last);
  const short = seconds === 60 ? pickRun(others, progress, 'clock', now, random) : [];
  const picks = short.length ? short : pickRun(others, progress, 'normal', now, random);
  const moment = picks[0]?.moment ?? others[Math.floor(random() * others.length)];
  return moment ? { fen: moment.fen, color: moment.color, lead: moment.lead, moment } : openingStart(random);
}

// ───────── scores ─────────

export interface QuickRow {
  /** The clock, so each length has its own best. */
  mode: string;
  score: number;
  accuracy: number | null;
  at: number;
}

const KEY = 'kf-flip-quick';

export function loadQuick(): QuickRow[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as QuickRow[]).filter((r) => r && typeof r.score === 'number' && typeof r.mode === 'string') : [];
  } catch {
    return [];
  }
}

export function saveQuick(row: QuickRow): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(trimRushRuns([...loadQuick(), row])));
  } catch {
    /* storage blocked: the game still works */
  }
}

export const bestScore = (rows: QuickRow[], seconds: number): number =>
  Math.max(0, ...rows.filter((r) => r.mode === String(seconds)).map((r) => r.score));

/** Average accuracy of the latest games and of the ones before them. Null until there are enough. */
export function accuracyTrend(rows: QuickRow[], size = 5): { now: number; before: number | null } | null {
  const all = rows.flatMap((r) => (typeof r.accuracy === 'number' ? [r.accuracy] : []));
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  if (all.length < size) return null;
  const before = all.slice(-2 * size, -size);
  return { now: mean(all.slice(-size)), before: before.length === size ? mean(before) : null };
}
