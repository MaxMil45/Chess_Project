/**
 * Fetches live progression for the user's default Chess.com or Lichess account and
 * computes what changed since their last KnightForge session (rating deltas, new games,
 * recent record, best win, and opening alerts). 100% public APIs, zero AI.
 */
import type { DefaultAccount } from '../../store/useAppStore';
import { fetchRecentGames, validUsername, type ImportedGame } from '../review/chesscom';
import { fetchLichessGames, validLichessUsername } from '../review/lichess';
import { fetchStats, type ChessComStats } from '../stats/statsApi';

export interface RatingDelta {
  key: string;
  label: string;
  current: number;
  best?: number;
  delta: number | null;
}

export interface AccountSnapshot {
  capturedAt: number;
  lastGameEndTime: number;
  ratings: Record<string, number>;
}

interface StoredSnapshotState {
  /** Baseline shown as "since last visit" for the current session. */
  baseline: AccountSnapshot;
  /** Most recent fetch, promoted to `baseline` on the next visit. */
  latest: AccountSnapshot;
  /** Timestamp of the session that locked in `baseline`. */
  sessionStartedAt: number;
}

export interface ProgressionUpdate {
  account: DefaultAccount;
  fetchedAt: number;
  isFirstVisit: boolean;
  sinceLabel: string;
  ratings: RatingDelta[];
  /** Games played since the previous visit (empty if none played yet). */
  newGames: ImportedGame[];
  /** Latest games regardless of cutoff, used as fallback when no new games since last visit. */
  recentGames: ImportedGame[];
  newRecord: { games: number; win: number; draw: number; loss: number };
  bestWin: ImportedGame | null;
  /** If 2+ recent losses share an opening, call it out with a direct course link. */
  troubleOpening: { name: string; losses: number } | null;
}

const SESSION_WINDOW_MS = 15 * 60 * 1000; // Keep the same "since last visit" baseline for 15m of tab-switching
const CACHE_TTL_MS = 2 * 60 * 1000; // Auto-check for newly played games when returning to Home after 2m
const cache = new Map<string, ProgressionUpdate>();

const snapKey = (a: DefaultAccount) => `kf-account-snap:${a.site}:${a.username.toLowerCase()}`;

function readStored(a: DefaultAccount): StoredSnapshotState | null {
  try {
    const raw = localStorage.getItem(snapKey(a));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSnapshotState;
    if (!parsed?.baseline || !parsed?.latest) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStored(a: DefaultAccount, state: StoredSnapshotState) {
  try {
    localStorage.setItem(snapKey(a), JSON.stringify(state));
  } catch {
    /* ignore quota errors */
  }
}

export function formatRelativeTime(ms: number): string {
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 90) return 'just now';
  const min = Math.round(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.round(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 30) return `${days} days ago`;
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface LichessUserResponse {
  perfs?: Record<string, { rating?: number; games?: number }>;
}

async function fetchLiveRatings(
  account: DefaultAccount,
  signal?: AbortSignal
): Promise<{ ratings: Record<string, number>; bests: Record<string, number>; labels: Record<string, string> }> {
  if (account.site === 'chesscom') {
    const s: ChessComStats = await fetchStats(account.username, signal);
    const defs = [
      { key: 'rapid', label: 'Rapid', side: s.chess_rapid },
      { key: 'blitz', label: 'Blitz', side: s.chess_blitz },
      { key: 'bullet', label: 'Bullet', side: s.chess_bullet },
      { key: 'daily', label: 'Daily', side: s.chess_daily },
    ];
    const ratings: Record<string, number> = {};
    const bests: Record<string, number> = {};
    const labels: Record<string, string> = {};
    for (const d of defs) {
      if (d.side?.last?.rating) {
        ratings[d.key] = d.side.last.rating;
        labels[d.key] = d.label;
        if (d.side.best?.rating) bests[d.key] = d.side.best.rating;
      }
    }
    return { ratings, bests, labels };
  }

  // Lichess public profile endpoint
  const lichessName = account.username.trim();
  if (!validLichessUsername(lichessName)) {
    throw new Error('Enter a valid Lichess username.');
  }
  const res = await fetch(`https://lichess.org/api/user/${encodeURIComponent(lichessName)}`, {
    signal,
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(res.status === 404 ? 'Lichess player not found.' : `Lichess error (${res.status}).`);
  const data = (await res.json()) as LichessUserResponse;
  const defs = [
    { key: 'rapid', label: 'Rapid' },
    { key: 'blitz', label: 'Blitz' },
    { key: 'bullet', label: 'Bullet' },
    { key: 'classical', label: 'Classical' },
  ];
  const ratings: Record<string, number> = {};
  const labels: Record<string, string> = {};
  for (const d of defs) {
    const p = data.perfs?.[d.key];
    if (p?.rating && (p.games ?? 0) > 0) {
      ratings[d.key] = p.rating;
      labels[d.key] = d.label;
    }
  }
  return { ratings, bests: {}, labels };
}

export function isValidAccount(a: DefaultAccount): boolean {
  return a.site === 'lichess' ? validLichessUsername(a.username) : validUsername(a.username);
}

export function getCachedProgression(account: DefaultAccount): ProgressionUpdate | null {
  return cache.get(snapKey(account)) ?? null;
}

export async function fetchAccountProgression(
  account: DefaultAccount,
  opts: { force?: boolean; signal?: AbortSignal } = {}
): Promise<ProgressionUpdate> {
  const key = snapKey(account);
  const cached = cache.get(key);
  if (!opts.force && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) return cached;

  let ratingInfo: Awaited<ReturnType<typeof fetchLiveRatings>>;
  let recentGames: ImportedGame[];
  if (account.site === 'chesscom') {
    // Chess.com allows unlimited serial requests but rate-limits parallel bursts (429).
    ratingInfo = await fetchLiveRatings(account, opts.signal);
    recentGames = await fetchRecentGames(account.username, { limit: 25, signal: opts.signal });
  } else {
    [ratingInfo, recentGames] = await Promise.all([
      fetchLiveRatings(account, opts.signal),
      fetchLichessGames(account.username, { limit: 25, signal: opts.signal }),
    ]);
  }

  const now = Date.now();
  const newestGameTime = recentGames[0]?.endTime ?? 0;
  const currentSnap: AccountSnapshot = {
    capturedAt: now,
    lastGameEndTime: newestGameTime,
    ratings: ratingInfo.ratings,
  };

  const stored = readStored(account);
  let baseline: AccountSnapshot;
  let isFirstVisit = false;

  if (!stored) {
    isFirstVisit = true;
    baseline = currentSnap;
    writeStored(account, {
      baseline: currentSnap,
      latest: currentSnap,
      sessionStartedAt: now,
    });
  } else {
    // If the user returned after >15 minutes, promote last session's `latest` to the new `baseline`
    const isNewSession = now - stored.sessionStartedAt > SESSION_WINDOW_MS;
    baseline = isNewSession ? stored.latest : stored.baseline;
    writeStored(account, {
      baseline,
      latest: currentSnap,
      sessionStartedAt: isNewSession ? now : stored.sessionStartedAt,
    });
  }

  const ratings: RatingDelta[] = Object.keys(ratingInfo.ratings).map((k) => {
    const current = ratingInfo.ratings[k];
    const prev = baseline.ratings[k];
    return {
      key: k,
      label: ratingInfo.labels[k] ?? k,
      current,
      best: ratingInfo.bests[k],
      delta: !isFirstVisit && typeof prev === 'number' ? current - prev : null,
    };
  });

  const newGames = isFirstVisit
    ? []
    : recentGames.filter((g) => g.endTime > baseline.lastGameEndTime);

  const sampleForSummary = newGames.length > 0 ? newGames : recentGames.slice(0, 10);
  const newRecord = { games: sampleForSummary.length, win: 0, draw: 0, loss: 0 };
  for (const g of sampleForSummary) newRecord[g.result]++;

  const bestWin =
    sampleForSummary
      .filter((g) => g.result === 'win')
      .sort((a, b) => {
        const ae = a.userColor === 'w' ? a.blackElo ?? 0 : a.whiteElo ?? 0;
        const be = b.userColor === 'w' ? b.blackElo ?? 0 : b.whiteElo ?? 0;
        return be - ae;
      })[0] ?? null;

  // Detect any opening that caused 2+ losses in the recent window
  const lossByOpening = new Map<string, number>();
  const { resolveCourseName } = await import('../../analysis/openingAdvisor');
  for (const g of sampleForSummary) {
    if (g.result === 'loss' && g.opening) {
      const name = resolveCourseName(g.opening);
      lossByOpening.set(name, (lossByOpening.get(name) ?? 0) + 1);
    }
  }
  const topTrouble = [...lossByOpening.entries()]
    .filter(([, n]) => n >= 2)
    .sort((a, b) => b[1] - a[1])[0];

  const update: ProgressionUpdate = {
    account,
    fetchedAt: now,
    isFirstVisit,
    sinceLabel: isFirstVisit
      ? 'Baseline saved — next time you open KnightForge you’ll see your progress since today'
      : `Since your last visit (${formatRelativeTime(baseline.capturedAt)})`,
    ratings,
    newGames,
    recentGames,
    newRecord,
    bestWin,
    troubleOpening: topTrouble ? { name: topTrouble[0], losses: topTrouble[1] } : null,
  };

  cache.set(key, update);
  return update;
}

/** Explicitly mark the current live snapshot as the new baseline ("Reset baseline"). */
export function resetAccountBaseline(account: DefaultAccount) {
  const key = snapKey(account);
  const stored = readStored(account);
  if (stored) {
    writeStored(account, {
      baseline: stored.latest,
      latest: stored.latest,
      sessionStartedAt: Date.now(),
    });
  }
  cache.delete(key);
}
