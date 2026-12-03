/**
 * Shared helpers for the opening sections: engine-rating maths, line quality, and the
 * "variations faced" tracker used by Play and the Courses pages.
 */
import { Chess } from 'chess.js';
import { evalToWhiteWinPercent } from '../../engine/moveClassifier';
import type { Color } from '../../types/chess';
import type { NameEntry, OpeningTree } from '../../data/openingTree';

export const SOUND_TOLERANCE_CP = 80; // a "sound" reply is within 0.8 pawns of the best book reply
export const UNSOUND_LOSS_CP = 60; // the last move of a line gave up more than 0.6 pawns
export const LOPSIDED_CP = 150; // the position is already 1.5+ pawns off

export const pct = (n: number) => `${n.toFixed(1)}%`;
export const winOf = (cp: number) => evalToWhiteWinPercent({ type: 'cp', value: cp });
export const scoreFor = (cp: number, side: Color) => (side === 'w' ? winOf(cp) : 100 - winOf(cp));
export const fmtCp = (cp: number) =>
  Math.abs(cp) >= 3000 ? (cp > 0 ? 'Mate for White' : 'Mate for Black') : `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`;

/** Plain-English verdict for an engine rating from one side's point of view. */
export function verdict(cp: number, side: Color): { text: string; color: string } {
  const mine = side === 'w' ? cp : -cp;
  if (mine >= 150) return { text: 'Strong for you', color: '#81b64c' };
  if (mine >= 40) return { text: 'Slightly better', color: '#9ad163' };
  if (mine > -40) return { text: 'Equal', color: '#c4c4b8' };
  if (mine > -150) return { text: 'Slightly worse', color: '#e68a2e' };
  return { text: 'Risky for you', color: '#e04f4f' };
}

export function scoreColor(v: number): string {
  if (v >= 58) return '#81b64c';
  if (v >= 52) return '#9ad163';
  if (v >= 48) return '#c4c4b8';
  if (v >= 42) return '#e68a2e';
  return '#e04f4f';
}

export function pgnToUcis(pgn: string): string[] {
  try {
    const ch = new Chess();
    ch.loadPgn(pgn);
    return ch.history({ verbose: true }).map((m) => `${m.from}${m.to}${m.promotion ?? ''}`);
  } catch {
    return [];
  }
}

export interface LineQuality {
  /** cp the side that played the line's LAST move gave up with it (>= 0). */
  lost: number;
  lastMover: Color;
  unsound: boolean;
}

export function lineQuality(tree: OpeningTree, entry: NameEntry): LineQuality {
  const end = tree.evalOf(entry.node);
  const lastMover: Color = entry.l % 2 === 1 ? 'w' : 'b';
  const lost = Math.max(0, lastMover === 'w' ? entry.pe - end : end - entry.pe);
  return { lost, lastMover, unsound: lost >= UNSOUND_LOSS_CP || Math.abs(end) >= LOPSIDED_CP };
}

/** Score for `side` that ignores a gift from the opponent's last move. */
export function solidScore(tree: OpeningTree, entry: NameEntry, side: Color): number {
  return Math.min(scoreFor(tree.evalOf(entry.node), side), scoreFor(entry.pe, side));
}

// ───────── "variations faced" tracker (opponent replies you have met) ─────────
const VISIT_KEY = 'kf-opening-visits';

export function loadVisits(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(VISIT_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function saveVisits(v: Record<string, number>) {
  try {
    localStorage.setItem(VISIT_KEY, JSON.stringify(v));
  } catch {
    /* storage unavailable: variety still works within the session */
  }
}

export const visitKey = (tree: OpeningTree, node: number, uci: string) => `${tree.nodeCount}:${node}>${uci}`;

/**
 * How many of the opponent's replies below `scopeNode` have been faced in a game.
 * With `soundOnly`, replies the opponent would never choose (clearly worse than the best) are not counted.
 */
export function coverage(
  tree: OpeningTree,
  scopeNode: number,
  color: Color,
  soundOnly: boolean,
  visits: Record<string, number> = loadVisits()
): { total: number; done: number } {
  const seen = new Set<number>();
  let total = 0;
  let done = 0;
  const stack = [scopeNode];
  while (stack.length) {
    const n = stack.pop()!;
    if (seen.has(n)) continue;
    seen.add(n);
    const kids = tree.children(n);
    const oppToMove = tree.turnAt(n) !== color;
    for (const c of kids) {
      if (oppToMove && soundOnly && c.delta < -SOUND_TOLERANCE_CP && kids[0].delta >= -SOUND_TOLERANCE_CP) continue;
      if (oppToMove) {
        total += 1;
        if ((visits[visitKey(tree, n, c.uci)] ?? 0) > 0) done += 1;
      }
      stack.push(c.node);
    }
  }
  return { total, done };
}
