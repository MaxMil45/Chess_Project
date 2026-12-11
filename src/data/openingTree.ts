/**
 * Opening book as a move tree (a DAG: transpositions share a node) built offline by
 * scripts/build-opening-tree.mjs from the public-domain Lichess chess-openings list, with a
 * Stockfish 19 evaluation at every position. Loaded lazily - nothing is fetched at runtime.
 */
import type { Color } from '../types/chess';
import openingTreeUrl from './openingTree.json?url';

export interface NameEntry {
  e: string; // ECO
  n: string; // name
  p: string; // SAN pgn
  l: number; // plies
  node: number; // node reached
  pe: number; // eval (cp, White POV) of the position BEFORE the last move
}

interface RawTree {
  depth: number;
  nodes: [number, [string, number][], number][];
  names: NameEntry[];
}

export interface ChildInfo {
  uci: string;
  node: number;
  /** Engine eval after this move, centipawns, White's POV. */
  eval: number;
  /** How much worse this move is for the side playing it than the best book move (<= 0, cp). */
  delta: number;
  /** Named lines reachable below (a proxy for how much theory/popularity it has). */
  size: number;
  name: NameEntry | null;
}

export interface OpeningTree {
  depth: number;
  names: NameEntry[];
  nodeCount: number;
  root: 0;
  evalOf(node: number): number;
  turnAt(node: number): Color;
  nameAt(node: number): NameEntry | null;
  sizeOf(node: number): number;
  children(node: number): ChildInfo[];
  /** Follow a UCI path from the start position; null if it leaves the book. */
  walk(ucis: string[]): number | null;
}

let cache: Promise<OpeningTree> | null = null;

export function loadOpeningTree(): Promise<OpeningTree> {
  if (!cache) {
    cache = fetch(openingTreeUrl)
      .then((response) => {
        if (!response.ok) throw new Error(`Opening tree request failed (${response.status}).`);
        return response.json() as Promise<RawTree>;
      })
      .then(buildTree);
    cache.catch(() => {
      cache = null; // allow a retry
    });
  }
  return cache;
}

function buildTree(raw: RawTree): OpeningTree {
  const n = raw.nodes.length;
  const kids: [string, number][][] = raw.nodes.map((x) => x[1]);

  // Side to move per node (BFS parity from the start position: a position's turn is fixed).
  const turn = new Uint8Array(n); // 0 = white to move
  const seen = new Uint8Array(n);
  seen[0] = 1;
  const queue = [0];
  for (let qi = 0; qi < queue.length; qi++) {
    const cur = queue[qi];
    for (const [, ch] of kids[cur]) {
      if (!seen[ch]) {
        seen[ch] = 1;
        turn[ch] = turn[cur] ^ 1;
        queue.push(ch);
      }
    }
  }

  // Named lines reachable below each node (memoised DFS; guards against cycles).
  const sizeMemo = new Int32Array(n).fill(-1);
  const visiting = new Uint8Array(n);
  const sizeOf = (i: number): number => {
    if (sizeMemo[i] >= 0) return sizeMemo[i];
    if (visiting[i]) return 0;
    visiting[i] = 1;
    let s = raw.nodes[i][2] >= 0 ? 1 : 0;
    for (const [, ch] of kids[i]) s += sizeOf(ch);
    visiting[i] = 0;
    sizeMemo[i] = s;
    return s;
  };

  const pov = (cp: number, t: number) => (t === 0 ? cp : -cp);

  return {
    depth: raw.depth,
    names: raw.names,
    nodeCount: n,
    root: 0,
    evalOf: (i) => raw.nodes[i][0],
    turnAt: (i) => (turn[i] === 0 ? 'w' : 'b'),
    nameAt: (i) => (raw.nodes[i][2] >= 0 ? raw.names[raw.nodes[i][2]] : null),
    sizeOf,
    children(i) {
      const t = turn[i];
      const out = kids[i].map(([uci, node]) => ({
        uci,
        node,
        eval: raw.nodes[node][0],
        delta: 0,
        size: sizeOf(node),
        name: raw.nodes[node][2] >= 0 ? raw.names[raw.nodes[node][2]] : null,
      }));
      let best = -Infinity;
      for (const c of out) best = Math.max(best, pov(c.eval, t));
      for (const c of out) c.delta = pov(c.eval, t) - best;
      out.sort((a, b) => b.delta - a.delta || b.size - a.size);
      return out;
    },
    walk(ucis) {
      let cur = 0;
      for (const u of ucis) {
        const hit = kids[cur].find(([m]) => m === u);
        if (!hit) return null;
        cur = hit[1];
      }
      return cur;
    },
  };
}
