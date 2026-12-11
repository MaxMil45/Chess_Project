/**
 * Turns the flat opening book into "courses": one course per opening family
 * (e.g. Four Knights Game) whose chapters are its named variations (Spanish, Scotch, Italian…).
 */
import type { Color, OpeningLine } from '../../types/chess';
import type { NameEntry, OpeningTree } from '../../data/openingTree';
import { tryMoveUci } from '../../utils/chessHelpers';
import { Chess } from 'chess.js';
import { lineQuality, pct, solidScore } from './openingStats';
import { findPlaybookByName } from './playbooks';

/** A request to start a full game from an opening position. */
export interface PlayLaunch {
  ucis: string[];
  color: Color;
  name: string;
}

export interface Chapter {
  key: string;
  title: string;
  /** The line that defines the chapter's starting position. */
  entry: NameEntry;
  /** Named lines inside this chapter. */
  lineCount: number;
  /** How much theory sits below (named lines reachable from the chapter's position). */
  theory: number;
}

export interface Course {
  name: string;
  eco: string;
  entry: NameEntry;
  chapters: Chapter[];
  lineCount: number;
  defaultColor: Color;
}

/** Curated starter repertoire tracks grouped clearly by who plays the opening. */
export const WHITE_STARTERS = [
  'Italian Game',
  'Vienna Game',
  'London System',
  "Queen's Gambit",
  'Scotch Game',
  'Ruy Lopez',
  'Four Knights Game',
  'English Opening',
];

export const BLACK_STARTERS = [
  'Englund Gambit',
  'Caro-Kann Defense',
  'Sicilian Defense',
  'French Defense',
  'Scandinavian Defense',
  "Queen's Gambit Declined",
  'Slav Defense',
  "King's Indian Defense",
];

/** Openings people usually start with, in the order we show them. */
export const START_HERE = [...WHITE_STARTERS, ...BLACK_STARTERS];

function defaultColorFor(name: string, definingPlies?: number): Color {
  const pb = findPlaybookByName(name);
  if (pb) return pb.color;
  if (name === "Queen's Gambit Declined") return 'b';
  if (/Countergambit/i.test(name)) return 'b';
  if (/Defen[cs]e/i.test(name)) return 'b';
  if (/Gambit/i.test(name) && definingPlies !== undefined) {
    return definingPlies % 2 === 0 ? 'b' : 'w';
  }
  return 'w';
}

/** Normalizes split ECO family labels so duplicate courses merge cleanly under one parent opening. */
function canonicalFamily(rawFamily: string): string {
  // Strip ECO ", with ..." qualifier suffixes (e.g. "London System, with Bd3" -> "London System").
  const base = rawFamily.replace(/,\s*with\s+.+$/i, '').trim();
  // Keep Queen's Gambit Declined as its own classic Black defense course, but merge other Accepted/Declined splits.
  if (base === "Queen's Gambit Declined") return base;
  const merged = base.replace(/\s+(Accepted|Declined)$/i, '').trim();
  return merged || base;
}

const byPlies = (a: NameEntry, b: NameEntry) => a.l - b.l;

export function buildCourses(tree: OpeningTree): Course[] {
  const families = new Map<string, NameEntry[]>();
  for (const e of tree.names) {
    const rawFamily = e.n.split(':')[0].trim();
    if (rawFamily === 'Formation') continue;
    const f = canonicalFamily(rawFamily);
    const list = families.get(f);
    if (list) list.push(e);
    else families.set(f, [e]);
  }

  const courses: Course[] = [];
  for (const [name, entries] of families) {
    const sorted = [...entries].sort(byPlies);
    const main = sorted.find((e) => e.n === name) ?? sorted[0];

    // Group the variations: "Family: Variation, Sub-variation" -> chapter "Variation".
    const groups = new Map<string, NameEntry[]>();
    for (const e of sorted) {
      const idx = e.n.indexOf(':');
      let key = '';
      if (idx >= 0) {
        key = e.n.slice(idx + 1).split(',')[0].trim();
      } else if (e.n !== name) {
        // Merged sibling like "Englund Gambit Declined" or "London System, with Bd3" becomes a chapter!
        key = e.n.replace(name, '').replace(/^[\s,:]+/, '').trim();
      }
      if (!key) continue;
      const list = groups.get(key);
      if (list) list.push(e);
      else groups.set(key, [e]);
    }
    // "Scotch Variation Accepted" belongs with "Scotch Variation".
    const keys = [...groups.keys()].sort((a, b) => a.length - b.length);
    const merged = new Map<string, NameEntry[]>();
    for (const k of keys) {
      const parent = [...merged.keys()].find((p) => k.startsWith(`${p} `));
      if (parent) merged.get(parent)!.push(...groups.get(k)!);
      else merged.set(k, [...groups.get(k)!]);
    }

    const chapters: Chapter[] = [];
    for (const [key, list] of merged) {
      const own = list.filter((e) => e.n.slice(e.n.indexOf(':') + 1).trim() === key).sort(byPlies);
      const entry = own[0] ?? [...list].sort(byPlies)[0];
      chapters.push({ key, title: key, entry, lineCount: list.length, theory: tree.sizeOf(entry.node) });
    }
    chapters.sort((a, b) => b.theory - a.theory || a.entry.l - b.entry.l || a.title.localeCompare(b.title));

    courses.push({
      name,
      eco: sorted.map((e) => e.e).sort()[0],
      entry: main,
      chapters,
      lineCount: entries.length,
      defaultColor: defaultColorFor(name, main.l),
    });
  }
  return courses;
}

/**
 * Exact lines to drill for a saved opening: the book lines below `scopeNode`, skipping lines where
 * someone blunders, interleaved across the first branches so one sideline can't crowd out the rest.
 */
export function collectDrillLines(
  tree: OpeningTree,
  scopeNode: number,
  scopeUcis: string[],
  color: Color,
  repId: string,
  cap = 40
): OpeningLine[] {
  interface Leaf {
    ucis: string[];
    entry: NameEntry;
    score: number;
    sound: boolean;
  }
  const branches: Leaf[][] = [];
  const seen = new Set<number>([scopeNode]);

  const walk = (node: number, path: string[], out: Leaf[]) => {
    const kids = tree.children(node);
    if (kids.length === 0) {
      const entry = tree.nameAt(node);
      if (entry) {
        out.push({
          ucis: path,
          entry,
          score: solidScore(tree, entry, color),
          sound: !lineQuality(tree, entry).unsound,
        });
      }
      return;
    }
    for (const c of kids) {
      if (seen.has(c.node)) continue;
      seen.add(c.node);
      walk(c.node, [...path, c.uci], out);
    }
  };

  const rootKids = tree.children(scopeNode);
  if (rootKids.length === 0) {
    const entry = tree.nameAt(scopeNode);
    if (entry) branches.push([{ ucis: scopeUcis, entry, score: solidScore(tree, entry, color), sound: true }]);
  } else {
    for (const c of rootKids) {
      if (seen.has(c.node)) continue;
      seen.add(c.node);
      const out: Leaf[] = [];
      walk(c.node, [...scopeUcis, c.uci], out);
      if (out.length) branches.push(out);
    }
  }

  // Prefer sound lines; fall back to everything if a branch has none.
  const prepared = branches.map((b) => {
    const good = b.filter((l) => l.sound);
    return (good.length ? good : b).sort((x, y) => y.score - x.score);
  });

  const picked: Leaf[] = [];
  for (let i = 0; picked.length < cap; i++) {
    let any = false;
    for (const b of prepared) {
      if (i < b.length && picked.length < cap) {
        picked.push(b[i]);
        any = true;
      }
    }
    if (!any) break;
  }

  const lines: OpeningLine[] = [];
  picked.forEach((l, i) => {
    const ch = new Chess();
    const sans: string[] = [];
    for (const u of l.ucis) {
      const m = tryMoveUci(ch, u);
      if (!m) break;
      sans.push(m.san);
    }
    if (sans.length !== l.ucis.length) return;
    lines.push({
      id: `${repId}:${i}`,
      repertoireId: repId,
      name: l.entry.n,
      eco: l.entry.e,
      playerColor: color,
      movesUci: l.ucis,
      movesSan: sans,
      keyIdea: `Book line, ${l.ucis.length} plies. Engine rates it ${pct(l.score)} for you.`,
    });
  });
  return lines;
}
