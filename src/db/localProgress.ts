/**
 * Progress and preferences that live in localStorage rather than IndexedDB. They travel with the
 * backup file so moving to another device keeps rush bests and opening mastery too.
 * The Lichess token is a credential and must never be added here.
 */
type Merge = (local: unknown, incoming: unknown) => unknown;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Keeps the latest runs plus each mode's personal best, however old. `runs` is in time order. */
export function trimRushRuns<T extends { mode?: unknown; score?: unknown }>(runs: T[]): T[] {
  const recent = runs.slice(-60);
  const best = new Map<unknown, T>();
  for (const run of runs) if (num(run.score) > num(best.get(run.mode)?.score)) best.set(run.mode, run);
  return [...[...best.values()].filter((run) => !recent.includes(run)), ...recent];
}

const mergeRushRuns: Merge = (local, incoming) => {
  const valid = (v: unknown) =>
    Array.isArray(v)
      ? v.filter((r) => isObject(r) && typeof r.mode === 'string' && typeof r.score === 'number' && typeof r.at === 'number')
      : [];
  const byKey = new Map<string, Record<string, unknown>>();
  for (const run of [...valid(incoming), ...valid(local)] as Record<string, unknown>[]) {
    byKey.set(`${run.mode}|${run.at}|${run.score}`, run);
  }
  return trimRushRuns([...byKey.values()].sort((a, b) => num(a.at) - num(b.at))).slice(-63);
};

const mergeMastery: Merge = (local, incoming) => {
  const out: Record<string, unknown> = isObject(local) ? { ...local } : {};
  if (!isObject(incoming)) return out;
  for (const [id, row] of Object.entries(incoming)) {
    if (!isObject(row) || id === '__proto__') continue;
    const mine = out[id];
    if (!isObject(mine) || num(row.lastPracticedAt) > num(mine.lastPracticedAt)) out[id] = row;
  }
  return out;
};

const mergeCounts: Merge = (local, incoming) => {
  const out: Record<string, unknown> = isObject(local) ? { ...local } : {};
  if (!isObject(incoming)) return out;
  for (const [k, v] of Object.entries(incoming)) {
    if (k !== '__proto__' && typeof v === 'number') out[k] = Math.max(num(out[k]), v);
  }
  return out;
};

const JSON_KEYS: Record<string, Merge> = {
  'kf-rush-runs': mergeRushRuns,
  'kf-opening-variation-mastery-v1': mergeMastery,
  'kf-opening-visits': mergeCounts,
  'kf-second-chance': mergeMastery,
  'kf-quick-check': mergeMastery,
  'kf-reactions': (a,b) => {
    const runs = [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]
      .filter(r => isObject(r) && Array.isArray(r.ids) && Array.isArray(r.missed) && typeof r.at === 'number');
    const sorted = [...new Map(runs.map(r => [r.at, r])).values()].sort((x,y) => x.at - y.at);
    return sorted.length>100?[sorted[0],...sorted.slice(-99)]:sorted;
  },
  'kf-game-confidence': mergeMastery,
  'kf-middlegame-battles': (a,b) => {
    const merged = mergeMastery(a,b) as Record<string, unknown>;
    for (const [id,row] of Object.entries(merged)) {
      if (!isObject(row)) continue;
      const left = isObject(a) && a[id];
      const right = isObject(b) && b[id];
      merged[id] = { ...row, cleared: !!((isObject(left) && left.cleared) || (isObject(right) && right.cleared)) };
    }
    return merged;
  },
  'kf-battle-history': (a,b) => {
    const runs = [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]
      .filter(r => isObject(r) && Array.isArray(r.skills) && typeof r.at === 'number');
    return [...new Map(runs.map(r => [r.at, r])).values()].sort((x,y) => x.at - y.at).slice(-100);
  },
  'kf-endgames': mergeMastery,
  'kf-flip-quick': mergeRushRuns,
  'kf-sessions': mergeRushRuns,
};

/** Plain settings: restored only when this device has no value of its own. */
const PREFERENCE_KEYS = [
  'kf-default-account',
  'kf-middle-view',
  'kf-chesscom-user',
  'kf-lichess-user',
  'kf-board-theme',
  'kf-sound',
  'kf-eval-bar',
  'kf-human-bracket',
  'kf-player-name',
];

function parse(raw: string | null): unknown {
  try {
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

export function exportLocalProgress(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (const key of [...Object.keys(JSON_KEYS), ...PREFERENCE_KEYS]) {
      const raw = localStorage.getItem(key);
      if (raw !== null) out[key] = raw;
    }
  } catch {
    /* storage blocked: the rest of the backup is still useful */
  }
  return out;
}

export function importLocalProgress(value: unknown): void {
  if (!isObject(value)) return;
  try {
    for (const [key, merge] of Object.entries(JSON_KEYS)) {
      const raw = value[key];
      if (typeof raw !== 'string' || raw.length > 2_000_000) continue;
      const incoming = parse(raw);
      if (incoming === null) continue;
      localStorage.setItem(key, JSON.stringify(merge(parse(localStorage.getItem(key)), incoming)));
    }
    for (const key of PREFERENCE_KEYS) {
      const raw = value[key];
      if (typeof raw === 'string' && raw.length <= 500 && localStorage.getItem(key) === null) localStorage.setItem(key, raw);
    }
  } catch {
    /* storage blocked or full: the database part of the restore already succeeded */
  }
}
