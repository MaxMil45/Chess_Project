/** How long a move took, from the clock readings saved with each move. States facts only: slow moves go wrong too. */
import type { AnalyzedMove, Color } from '../../types/chess';
import { isSerious } from './gameStats';

/** As shown beside the board. */
export function formatClock(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec)) return '';
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export interface TimeControl {
  /** Starting seconds. */
  base: number;
  increment: number;
}

/** Only one-stage clocks, with or without an increment, say how long a move took. Null for daily and multi-stage games. */
export function timeControlOf(pgn: string): TimeControl | null {
  const tc = pgn.match(/^\[TimeControl\s+"(\d+)(?:\+(\d+))?"\]/m);
  if (!tc) return null;
  const base = Number(tc[1]);
  const increment = Number(tc[2] ?? 0);
  return base > 0 && Number.isFinite(base + increment) ? { base, increment } : null;
}

/** Seconds spent on a move, and left after it. Null when the clocks do not say. */
export function thinkTime(moves: AnalyzedMove[], index: number, control: TimeControl | null): { spent: number; left: number } | null {
  const m = moves[index];
  if (!m || !control || m.clockSec === undefined) return null;
  const last = moves[index - 2];
  const first = index < 2;
  if (!first && (last.color !== m.color || last.ply !== m.ply - 2)) return null;
  // Lichess starts the clocks after both first moves, so an untouched clock says nothing about the first one.
  if (first && m.clockSec === control.base && control.increment > 0) return null;
  const before = first ? control.base : last.clockSec;
  if (before === undefined) return null;
  const spent = before + control.increment - m.clockSec;
  return Number.isFinite(spent) && spent >= 0 && spent <= before ? { spent, left: m.clockSec } : null;
}

const QUICK_SEC = 8;
/** Below this share of the starting time there was little time to spare. */
const PLENTY = 0.3;

function isRecapture(moves: AnalyzedMove[], index: number): boolean {
  const reply = moves[index - 1];
  return Boolean(reply?.san.includes('x') && moves[index].san.includes('x') && reply.uci.slice(2, 4) === moves[index].uci.slice(2, 4));
}

/** A big mistake played fast with plenty of time left. Book and forced moves are never graded as mistakes. */
function quickMistake(moves: AnalyzedMove[], index: number, userColor: Color, control: TimeControl | null) {
  const m = moves[index];
  if (!m || m.color !== userColor || !isSerious(m) || isRecapture(moves, index)) return null;
  const t = thinkTime(moves, index, control);
  return t && t.spent < QUICK_SEC && t.left > control!.base * PLENTY ? t : null;
}

/** "You took 4 seconds here, with 6:10 left." */
export function clockNote(moves: AnalyzedMove[], index: number, userColor: Color, control: TimeControl | null): string | null {
  const t = quickMistake(moves, index, userColor, control);
  if (!t) return null;
  // Many sites save whole seconds, so anything shorter is a guess.
  const spent = Math.round(t.spent);
  return `You took ${spent < 2 ? 'about a second' : `${spent} seconds`} here, with ${formatClock(t.left)} left.`;
}

/** The same for the whole game, when at least two big mistakes were played fast with plenty of time left. */
export function clockSummary(moves: AnalyzedMove[], userColor: Color, control: TimeControl | null): string | null {
  const big = moves.flatMap((m, i) => (m.color === userColor && isSerious(m) ? [i] : []));
  if (big.filter((i) => quickMistake(moves, i, userColor, control)).length < 2) return null;
  const times = big.map((i) => thinkTime(moves, i, control));
  const end = moves.filter((m) => m.color === userColor).at(-1)?.clockSec;
  if (times.includes(null) || end === undefined || end <= control!.base * PLENTY) return null;
  // Counts every fast one, also recaptures, so the sentence is true as it stands.
  const quick = times.filter((t) => t!.spent < QUICK_SEC).length;
  const share = quick === big.length ? (quick === 2 ? 'Both of your big mistakes' : `All ${quick} of your big mistakes`) : `${quick} of your ${big.length} big mistakes`;
  return `${share} took under ${QUICK_SEC} seconds. You had ${formatClock(end)} left after your last move.`;
}
