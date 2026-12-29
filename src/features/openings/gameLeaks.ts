/**
 * Compare your analysed games with your repertoire to find (a) where YOU leave it and what it cost, and
 * (b) which opponent moves your repertoire map has no answer for yet.
 */
import { db } from '../../db/database';
import type { OpeningTree } from '../../data/openingTree';
import type { AnalyzedMove, Color, ReviewedGame } from '../../types/chess';
import { uciToSan } from '../../utils/chessHelpers';
import { SOUND_TOLERANCE_CP } from './openingStats';
import { moveLabel, type RepEdge, type RepNode } from './replyTrainer';

export interface BookExit {
  /** The first move that is not in the book. */
  ply: number;
  /** Good book moves in that position; empty if the book simply ended there. */
  bookSans: string[];
  /** The position to practise from, when it was you who left the book. */
  practiseUcis: string[] | null;
}

/** Where a game left the opening book; null if it never did. */
export function bookExit(tree: OpeningTree, moves: AnalyzedMove[], userColor?: Color): BookExit | null {
  const ucis = moves.map((m) => m.uci);
  let node = tree.walk([]);
  for (let i = 0; i < ucis.length && node !== null; i++) {
    const next = tree.walk(ucis.slice(0, i + 1));
    if (next === null) {
      const known = tree.children(node).filter((c) => c.delta >= -SOUND_TOLERANCE_CP);
      return {
        ply: i + 1,
        bookSans: known.slice(0, 3).map((c) => uciToSan(moves[i].fenBefore, c.uci)),
        practiseUcis: known.length > 0 && moves[i].color === userColor ? ucis.slice(0, i) : null,
      };
    }
    node = next;
  }
  return null;
}

export interface Leak {
  /** The practice card for this position. */
  cardId: string;
  /** Path to the position where you went wrong (before your move). */
  ucis: string[];
  label: string;
  playedSan: string;
  playedUci: string;
  repertoireSan: string;
  count: number;
  losses: number;
  /** Average centipawns you lost on that move (from the game analysis). */
  avgCpLoss: number | null;
  /** Another sound book move that you may simply prefer. */
  soundAlternative: boolean;
}

export interface Unprepared {
  /** Path to the position BEFORE their move. */
  ucis: string[];
  /** Path including their move (where you would answer). */
  after: string[];
  label: string;
  theirSan: string;
  count: number;
  losses: number;
}

export interface LeakReport {
  games: number;
  record: { win: number; loss: number; draw: number };
  followedBook: number;
  leaks: Leak[];
  unprepared: Unprepared[];
}

const san = (g: ReviewedGame, ply: number) => g.moves[ply]?.san ?? '';

export function analyseGames(games: ReviewedGame[], root: RepNode, color: Color, baseUcis: string[]): LeakReport {
  const report: LeakReport = { games: 0, record: { win: 0, loss: 0, draw: 0 }, followedBook: 0, leaks: [], unprepared: [] };
  const leakMap = new Map<string, Leak & { cpSum: number; cpN: number }>();
  const unMap = new Map<string, Unprepared>();

  for (const g of games) {
    if (g.userColor !== color || g.moves.length < baseUcis.length) continue;
    if (!baseUcis.every((u, i) => g.moves[i]?.uci === u)) continue;
    report.games += 1;
    if (g.result !== 'unknown') report.record[g.result] += 1;
    const lost = g.result === 'loss' ? 1 : 0;

    let node: RepNode | null = root;
    let finished = true;
    for (let i = baseUcis.length; i < g.moves.length && node; i++) {
      if (node.edges.length === 0) break; // book is over, nothing more to compare
      const m = g.moves[i];
      const before = g.moves.slice(0, i).map((x) => x.uci);
      if (node.mine) {
        const want: RepEdge = node.edges[0];
        if (m.uci === want.uci) {
          node = want.child;
          continue;
        }
        finished = false;
        const key = `${node.key}>${m.uci}`;
        const prev = leakMap.get(key);
        const cp = typeof m.cpLoss === 'number' ? m.cpLoss : null;
        if (prev) {
          prev.count += 1;
          prev.losses += lost;
          if (cp !== null) {
            prev.cpSum += cp;
            prev.cpN += 1;
          }
        } else {
          leakMap.set(key, {
            cardId: node.key,
            ucis: before,
            label: moveLabel(before, san(g, i)),
            playedSan: san(g, i),
            playedUci: m.uci,
            repertoireSan: want.san,
            count: 1,
            losses: lost,
            avgCpLoss: null,
            soundAlternative: node.alternatives.some((a) => a.uci === m.uci),
            cpSum: cp ?? 0,
            cpN: cp !== null ? 1 : 0,
          });
        }
        break;
      }
      const e: RepEdge | undefined = node.edges.find((x) => x.uci === m.uci);
      if (!e) {
        finished = false;
        const key = `${node.key}>${m.uci}`;
        const prev = unMap.get(key);
        if (prev) {
          prev.count += 1;
          prev.losses += lost;
        } else {
          unMap.set(key, {
            ucis: before,
            after: [...before, m.uci],
            label: moveLabel(before, san(g, i)),
            theirSan: san(g, i),
            count: 1,
            losses: lost,
          });
        }
        break;
      }
      node = e.child;
    }
    if (finished) report.followedBook += 1;
  }

  report.leaks = [...leakMap.values()]
    .map(({ cpSum, cpN, ...l }) => ({ ...l, avgCpLoss: cpN > 0 ? Math.round(cpSum / cpN) : null }))
    .sort((a, b) => b.losses - a.losses || b.count - a.count);
  report.unprepared = [...unMap.values()].sort((a, b) => b.losses - a.losses || b.count - a.count);
  return report;
}

/** Load your analysed games (Review tab) and compare them with this repertoire. */
export async function loadLeakReport(root: RepNode, color: Color, baseUcis: string[]): Promise<LeakReport> {
  const all = await db.reviewedGames.toArray();
  return analyseGames(all, root, color, baseUcis);
}

