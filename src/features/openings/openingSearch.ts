/**
 * Smart opening search supporting:
 * - Diacritic & punctuation folding ("grunfeld" -> Grünfeld, "queens gambit" -> Queen's Gambit, "caro kan" -> Caro-Kann)
 * - Common nicknames & spelling aliases ("england" -> Englund, "scandi" -> Scandinavian, "spanish" -> Ruy Lopez, "fried liver" -> Italian Game, "kid" -> King's Indian Defense)
 * - Move-sequence search ("1.d4 e5", "d4 e5", "e4 c6", "e4 e5 Nf3")
 * - Typo-tolerant fuzzy token matching (Levenshtein distance <= 1 for 5+ chars, <= 2 for 7+ chars)
 * - Variation, ECO code, GM name, style, and "why play" weapon/trap matching.
 */

export function foldText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’`-]/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Strips move numbers and punctuation from PGN/move queries: "1. d4 e5 2. dxe5" -> "d4 e5 dxe5". */
export function normalizeMoves(raw: string): string {
  return raw
    .replace(/\d+\.(\.\.)?/g, ' ')
    .replace(/[+#!?]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** True when a query looks like chess moves (e.g. "1.d4 e5", "e4 c6", "Nf3 d5"). */
export function looksLikeMoveQuery(raw: string): boolean {
  const tokens = normalizeMoves(raw).split(' ').filter(Boolean);
  if (tokens.length === 0) return false;
  const moveRe = /^(o-o-o|o-o|[nbrqk]?[a-h]?[1-8]?x?[a-h][1-8](=[nbrq])?)$/i;
  return tokens.every((t) => moveRe.test(t));
}

/** Bounded Levenshtein distance for short typo checks. */
function editDistance(a: string, b: string, maxDist: number): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  const dp: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    let rowMin = dp[0];
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
      if (dp[j] < rowMin) rowMin = dp[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[b.length];
}

function fuzzyTokenMatch(term: string, targetWords: string[]): boolean {
  if (term.length < 4) return false;
  const maxDist = term.length >= 7 ? 2 : 1;
  for (const w of targetWords) {
    if (w.startsWith(term)) return true;
    if (editDistance(term, w, maxDist) <= maxDist) return true;
  }
  return false;
}

/** Well-known aliases, nicknames, abbreviations, and common misspellings -> canonical opening keywords. */
const ALIASES: Record<string, { target: string; label: string }> = {
  england: { target: 'englund gambit', label: 'Englund Gambit' },
  'england gambit': { target: 'englund gambit', label: 'Englund Gambit' },
  'fried liver': { target: 'italian game', label: 'Fried Liver (Italian Game)' },
  scandi: { target: 'scandinavian defense', label: 'Scandinavian Defense' },
  spanish: { target: 'ruy lopez', label: 'Spanish (Ruy Lopez)' },
  'spanish game': { target: 'ruy lopez', label: 'Spanish (Ruy Lopez)' },
  petroff: { target: 'petrov s defense', label: "Petrov's Defense" },
  russian: { target: 'petrov s defense', label: "Russian (Petrov's Defense)" },
  kid: { target: 'king s indian defense', label: "King's Indian Defense" },
  qgd: { target: 'queen s gambit declined', label: "Queen's Gambit Declined" },
  qg: { target: 'queen s gambit', label: "Queen's Gambit" },
  qga: { target: 'queen s gambit', label: "Queen's Gambit" },
  ck: { target: 'caro kann defense', label: 'Caro-Kann Defense' },
  caro: { target: 'caro kann defense', label: 'Caro-Kann Defense' },
  'caro kan': { target: 'caro kann defense', label: 'Caro-Kann Defense' },
  sicillian: { target: 'sicilian defense', label: 'Sicilian Defense' },
  jobava: { target: 'rapport jobava system', label: 'Jobava London' },
  'jobava london': { target: 'rapport jobava system', label: 'Jobava London' },
  gotham: { target: 'vienna game', label: 'Vienna / Caro-Kann' },
  'elephant trap': { target: 'queen s gambit declined', label: 'Elephant Trap' },
  'blackburne': { target: 'italian game', label: 'Blackburne Shilling' },
  'hillbilly': { target: 'caro kann defense', label: 'Hillbilly Attack' },
  'qb4': { target: 'englund gambit', label: 'Qb4+ Englund Fork' },
  'qc1': { target: 'englund gambit', label: 'Qc1# Englund Trap' },
};

export interface SearchableOpening {
  name: string;
  eco: string;
  pgn: string;
  chapters?: string[];
  famousPlayers?: string[];
  style?: string;
  whyPlay?: string;
  hasPlaybook?: boolean;
}

export interface SearchMatch {
  score: number;
  reason?: string;
}

/** Scores how well `item` matches `rawQuery`, returning null if it doesn't match. */
export function matchOpeningQuery(item: SearchableOpening, rawQuery: string): SearchMatch | null {
  const trimmed = rawQuery.trim();
  if (!trimmed) return { score: 0 };

  const foldedQuery = foldText(trimmed);
  if (!foldedQuery) return { score: 0 };

  const foldedName = foldText(item.name);
  const nameWords = foldedName.split(' ').filter(Boolean);
  const foldedEco = item.eco.toLowerCase();

  // 1. Direct alias lookup (e.g. "england gambit", "fried liver", "scandi", "spanish", "kid").
  const alias = ALIASES[foldedQuery];
  if (alias && foldedName.includes(alias.target)) {
    return { score: 120 + (item.hasPlaybook ? 10 : 0), reason: alias.label };
  }

  // 2. Move-sequence search ("1.d4 e5", "d4 e5", "e4 c6", "e4 e5 Nf3").
  if (looksLikeMoveQuery(trimmed)) {
    const moveQ = normalizeMoves(trimmed);
    const itemMoves = normalizeMoves(item.pgn);
    if (itemMoves === moveQ) {
      return { score: 130, reason: `Exact moves: ${item.pgn}` };
    }
    if (itemMoves.startsWith(moveQ)) {
      return { score: 105 - Math.min(20, itemMoves.length - moveQ.length), reason: `Starts with ${trimmed}` };
    }
  }

  // 3. Exact ECO code match ("A40", "C50").
  if (foldedEco === foldedQuery) {
    return { score: 115, reason: `ECO ${item.eco}` };
  }

  // Expand single-word aliases inside multi-word queries ("england trap" -> "englund trap").
  const queryTerms = foldedQuery.split(' ').map((t) => (t === 'england' ? 'englund' : t));

  // 4. Direct / prefix name match.
  if (foldedName === queryTerms.join(' ')) {
    return { score: 140 };
  }
  if (foldedName.startsWith(queryTerms.join(' '))) {
    return { score: 110 + (item.hasPlaybook ? 8 : 0) };
  }
  if (queryTerms.every((t) => foldedName.includes(t))) {
    return { score: 95 + (item.hasPlaybook ? 8 : 0) };
  }

  // 5. Fuzzy typo match on opening name ("englnd", "sicillian", "viena", "italain").
  if (queryTerms.every((t) => foldedName.includes(t) || fuzzyTokenMatch(t, nameWords))) {
    return { score: 80 + (item.hasPlaybook ? 8 : 0), reason: 'Closest spelling match' };
  }

  // 6. Chapter / variation name match ("Najdorf", "Stockholm", "Dragon", "Advance").
  if (item.chapters?.length) {
    const hit = item.chapters.find((ch) => {
      const f = foldText(ch);
      return queryTerms.every((t) => f.includes(t));
    });
    if (hit) return { score: 70, reason: `Variation: ${hit}` };
  }

  // 7. Famous player match ("Magnus Carlsen", "Fischer", "Rosen").
  if (item.famousPlayers?.length) {
    const gm = item.famousPlayers.find((p) => {
      const f = foldText(p);
      return queryTerms.every((t) => f.includes(t));
    });
    if (gm) return { score: 65, reason: `Played by ${gm}` };
  }

  // 8. Style or Why-Play / weapon keyword match ("fork", "trap", "gambit", "f7", "pin").
  const styleFolded = item.style ? foldText(item.style) : '';
  if (styleFolded && queryTerms.every((t) => styleFolded.includes(t))) {
    return { score: 55, reason: `Style: ${item.style}` };
  }
  if (item.whyPlay) {
    const whyFolded = foldText(item.whyPlay);
    if (queryTerms.every((t) => whyFolded.includes(t))) {
      return { score: 45, reason: 'Matches opening goal' };
    }
  }

  return null;
}
