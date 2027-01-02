const MAX_BYTES = 10 * 1024 * 1024;
const MAX_GAMES = 50_000;

export async function readPgnFile(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error('Choose a smaller PGN file (10 MiB maximum).');
  const bytes = await file.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Older Windows exports often use Western European single-byte names.
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export interface PgnGame {
  start: number;
  end: number;
  tags: Record<string, string>;
}

// Match whole quoted tags and comments before looking for main-line boundaries.
// Parentheses inside comments and brackets inside variations have no effect.
function* tokens(text: string, comments = false) {
  const pattern = /\{[^}]*\}?|;[^\r\n]*|^%[^\r\n]*|\[([A-Za-z0-9_]+)[ \t]+"((?:\\[^\r\n]|[^"\\\r\n])*)"[ \t]*\]|[()]|[^\s{}();[]+|[^\s]/gm;
  let depth = 0;
  for (const match of text.matchAll(pattern)) {
    const first = match[0][0];
    if (first === '(') depth++;
    else if (first === ')') depth = Math.max(0, depth - 1);
    else if (!depth && first !== '%' && (comments || (first !== '{' && first !== ';'))) yield match;
  }
}

export function startingTags(text: string) {
  const tags = new Map<string, string>();
  for (const [, key, value] of tokens(text)) {
    if (!key) break;
    tags.set(key.toLowerCase(), value);
  }
  return { fen: tags.get('fen'), setup: tags.get('setup') };
}

// Keep offsets into one string. Yield between batches, even on slower phones.
export async function indexPgn(text: string, signal?: AbortSignal): Promise<PgnGame[]> {
  signal?.throwIfAborted();
  if (text.length > MAX_BYTES) throw new Error('Paste at most 10,485,760 characters at a time.');
  if (!text.trim()) throw new Error('This PGN is empty. Choose a file with game moves.');
  const games: PgnGame[] = [];
  let start = 0;
  let tags: Record<string, string> = {};
  let moves = false;
  let finished = false;
  let count = 0;
  let lastYield = performance.now();
  function finish(end: number) {
    if (games.length >= MAX_GAMES) throw new Error('Choose a collection with at most 50,000 games.');
    games.push({ start, end, tags });
    start = end;
    tags = {};
    moves = finished = false;
  }
  for (const match of tokens(text)) {
    if (++count % 512 === 0 && performance.now() - lastYield > 8) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      lastYield = performance.now();
    }
    const [word, key, value] = match;
    const restart = moves && /^1\.(?!\.)/.test(word) &&
      /\r?\n\s*\r?\n\s*$/.test(text.slice(Math.max(start, match.index - 64), match.index));
    if (finished || (moves && key) || restart) {
      finish(match.index);
    }
    if (key) {
      if (/^(White|Black|Date|UTCDate|Event|Result)$/.test(key)) {
        tags[key] = value.replace(/\\(["\\])/g, '$1');
      }
    } else {
      moves = true;
      if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) {
        tags.Result ??= word;
        finished = true;
      }
    }
  }
  finish(text.length);
  return games;
}

/** chess.js accepts only one comment per move. Keep main-line notes and clock times separately,
 * including the starting position (ply zero) for notes, and leave SAN validation to it. */
export function readMainline(text: string) {
  const comments = new Map<number, string[]>();
  const clocks = new Map<number, number>();
  const parts: string[] = [];
  let start = 0;
  let ply = 0;
  let result: string | undefined;
  for (const match of tokens(text, true)) {
    const [word, key, value] = match;
    if (key) {
      if (key === 'Result') result = value;
    } else if (word.startsWith('{') || word.startsWith(';')) {
      if (word.startsWith('{') && !word.endsWith('}')) continue;
      parts.push(text.slice(start, match.index), ' ');
      start = match.index + word.length;
      const body = word.slice(1, word.startsWith('{') ? -1 : undefined);
      if (ply > 0) {
        for (const clk of body.matchAll(/\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g)) {
          const sec = Number(clk[1]) * 3600 + Number(clk[2]) * 60 + Number(clk[3]);
          if (Number.isFinite(sec)) clocks.set(ply, sec);
        }
      }
      const note = body
        .replace(/\[%[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
      if (note) {
        const notes = comments.get(ply) ?? [];
        notes.push(note);
        comments.set(ply, notes);
      }
    } else if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(word)) {
      result = word;
    } else if (/^(?:\d+\.+)?(?:[a-hKQRBN]|O-O|0-0)/.test(word)) {
      ply++;
    }
  }
  parts.push(text.slice(start));
  return { movesText: parts.join(''), comments, clocks, result, ply };
}
