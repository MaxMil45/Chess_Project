/** What the player thought of each Arcade game, kept on this device to help choose between them. */
export type GameId = 'quick' | 'flip' | 'endgame' | 'second' | 'check';
export type Verdict = 'no' | 'maybe' | 'yes';
export interface GameRecord {
  plays: number;
  verdict?: Verdict;
}
export type ArcadeRecords = Partial<Record<GameId, GameRecord>>;

const RECORDS_KEY = 'kf-arcade';

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage blocked: the games still work */
  }
}

export const loadRecords = (): ArcadeRecords => {
  const r = read<ArcadeRecords>(RECORDS_KEY);
  return r && typeof r === 'object' ? r : {};
};

export function countPlay(id: GameId): void {
  const all = loadRecords();
  write(RECORDS_KEY, { ...all, [id]: { ...all[id], plays: (all[id]?.plays ?? 0) + 1 } });
}

export function saveVerdict(id: GameId, verdict: Verdict): void {
  const all = loadRecords();
  write(RECORDS_KEY, { ...all, [id]: { plays: all[id]?.plays ?? 0, verdict } });
}
