import { recordLabel, resultLabel } from './gameResult';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Download, Loader2, Trash2, UserCheck } from 'lucide-react';
import type { Color, ReviewedGame } from '../../types/chess';
import { db } from '../../db/database';
import { useAppStore } from '../../store/useAppStore';
import { ChessComError, fetchRecentGames, type ImportedGame, validUsername } from './chesscom';
import { fetchLichessGames, validLichessUsername } from './lichess';
import { aggregatePatterns, TAG_LABEL, PHASES } from './gameStats';
import type { MistakeTag } from '../../types/chess';
import { indexPgn, readPgnFile, type PgnGame } from './pgnCollection';
import { SAMPLE_PGN } from './sample';

type Tab = 'online' | 'pgn' | 'saved';
type Site = 'chesscom' | 'lichess';

const USER_KEY = 'kf-chesscom-user';
const LICHESS_KEY = 'kf-lichess-user';
const SITE_KEY = 'kf-import-site';
const gameCache = new Map<string, ImportedGame[]>();
/** Opening or returning to Review within this time of the last load does not load again. */
const AUTO_LOAD_INTERVAL_MS = 60_000;
const loadedAt = new Map<string, number>();

const RESULT_STYLE = {
  win: 'bg-emerald-500',
  loss: 'bg-rose-500',
  draw: 'bg-zinc-500',
  unknown: 'border border-zinc-400',
} as const;

interface Props {
  busy: boolean;
  analysedIds: Set<string>;
  saved: ReviewedGame[];
  currentId: string | null;
  onOpenImported: (g: ImportedGame) => void;
  onOpenPgn: (pgn: string, color: Color) => string | void;
  onOpenSaved: (g: ReviewedGame) => void;
  onScanPhoto?: (initialFile?: Blob) => void;
}

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp)$/i;
const isImageFile = (file: File) => file.type.startsWith('image/') || IMAGE_EXT.test(file.name);

const when = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

const whenExact = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore storage errors */
  }
}

/** Chess.com and Lichess result codes, worded to follow "Won by" / "Lost by" / "Drew by". */
const HOW: Record<string, string> = {
  checkmated: 'checkmate',
  mate: 'checkmate',
  resigned: 'resignation',
  resign: 'resignation',
  outoftime: 'timeout',
  abandoned: 'abandonment',
  agreed: 'agreement',
  insufficient: 'insufficient material',
  timevsinsufficient: 'timeout with too few pieces',
  '50move': 'the 50-move rule',
};

export const ImportPanel: React.FC<Props> = ({
  busy,
  analysedIds,
  saved,
  currentId,
  onOpenImported,
  onOpenPgn,
  onOpenSaved,
  onScanPhoto,
}) => {
  const { defaultAccount } = useAppStore();
  const [tab, setTab] = useState<Tab>(defaultAccount ? 'online' : 'pgn');
  const [site, setSite] = useState<Site>(() =>
    defaultAccount?.site ?? (readStorage(SITE_KEY) === 'lichess' ? 'lichess' : 'chesscom')
  );
  const [username, setUsername] = useState(() =>
    defaultAccount?.username ??
    readStorage(site === 'lichess' ? LICHESS_KEY : USER_KEY) ??
    ''
  );
  const [games, setGames] = useState<ImportedGame[]>(() => {
    const initialUser =
      defaultAccount?.username ??
      readStorage((defaultAccount?.site ?? site) === 'lichess' ? LICHESS_KEY : USER_KEY) ??
      '';
    const key = `${defaultAccount?.site ?? site}:${initialUser.toLowerCase()}`;
    return gameCache.get(key) ?? [];
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [loadedNote, setLoadedNote] = useState('');
  const [pgn, setPgn] = useState('');
  const [color, setColor] = useState<Color>('w');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const switchSite = (next: Site) => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setSite(next);
    writeStorage(SITE_KEY, next);
    const savedUser =
      (defaultAccount?.site === next ? defaultAccount.username : '') ||
      readStorage(next === 'lichess' ? LICHESS_KEY : USER_KEY) ||
      '';
    setUsername(savedUser);
    setGames(gameCache.get(`${next}:${savedUser.toLowerCase()}`) ?? []);
    setError('');
    setLoadedNote('');
  };

  const loadFor = async (targetSite: Site, targetUser: string) => {
    const name = targetUser.trim();
    const valid = targetSite === 'lichess' ? validLichessUsername(name) : validUsername(name);
    if (!valid) {
      setError(`Enter a ${targetSite === 'lichess' ? 'Lichess' : 'Chess.com'} username (letters, numbers, - and _).`);
      return;
    }
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);
    setError('');
    setLoadedNote('');
    let incomplete = false;
    let staleSince: number | null = null;
    try {
      const list =
        targetSite === 'lichess'
          ? await fetchLichessGames(name, { signal: ac.signal })
          : await fetchRecentGames(name, {
              signal: ac.signal,
              onIncomplete: () => {
                incomplete = true;
              },
              onStale: (confirmedAt) => {
                staleSince = confirmedAt;
              },
            });
      if (abortRef.current !== ac || ac.signal.aborted) return;
      const key = `${targetSite}:${name.toLowerCase()}`;
      gameCache.set(key, list);
      setGames(list);
      if (incomplete) {
        setError("Could not load this month's Chess.com games, so your newest ones may be missing. Press Load to retry.");
        return;
      }
      loadedAt.set(key, Date.now());
      if (list.length === 0) {
        setError('No recent standard games found for that player.');
      } else if (staleSince !== null) {
        setLoadedNote(
          `${list.length} recent games · newest ${whenExact(list[0].endTime)}. Chess.com is still sending an older list${
            staleSince ? ` (from ${whenExact(staleSince)})` : ''
          }, so a game you just finished can take up to half an hour to show.`
        );
      } else {
        setLoadedNote(
          `Updated · ${list.length} recent game${list.length === 1 ? '' : 's'} · newest ${whenExact(list[0].endTime)}`
        );
      }
    } catch (e) {
      if ((e as Error).name === 'AbortError' || abortRef.current !== ac) return;
      setError(e instanceof ChessComError ? e.message : 'Something went wrong loading games.');
    } finally {
      if (abortRef.current === ac) setLoading(false);
    }
  };

  const load = () => loadFor(site, username);

  const isScoutingOther =
    !!defaultAccount &&
    (site !== defaultAccount.site ||
      username.trim().toLowerCase() !== defaultAccount.username.toLowerCase());

  const autoLoad = () => {
    // Never replace another player's list, or restart a load already running.
    if (!defaultAccount || isScoutingOther || loading) return;
    const key = `${defaultAccount.site}:${defaultAccount.username.toLowerCase()}`;
    if (Date.now() - (loadedAt.get(key) ?? 0) < AUTO_LOAD_INTERVAL_MS) return;
    void loadFor(defaultAccount.site, defaultAccount.username);
  };
  const autoLoadRef = useRef(autoLoad);
  useEffect(() => {
    autoLoadRef.current = autoLoad;
  });

  // Load the linked account's latest games when Review opens, and when the player returns to it after a game.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') autoLoadRef.current();
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);

  const patterns = useMemo(() => aggregatePatterns(saved), [saved]);
  const worstTags = useMemo(
    () => (Object.entries(patterns.tags) as [MistakeTag, number][]).sort((a, b) => b[1] - a[1]).slice(0, 3),
    [patterns]
  );

  const tabBtn = (id: Tab, label: string) => (
    <button
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`flex-1 py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
        tab === id ? 'bg-[#2c2a26] text-white ring-1 ring-white/15' : 'text-zinc-400 hover:text-zinc-200'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="flex flex-col gap-2.5 shrink-0">
      <div role="tablist" aria-label="Game source" className="flex gap-1 p-1 rounded-lg bg-[#161512]">
        {tabBtn('online', 'Import')}
        {tabBtn('pgn', 'File / PGN')}
        {tabBtn('saved', `My games${saved.length ? ` (${saved.length})` : ''}`)}
      </div>

      {onScanPhoto && (
        <button
          type="button"
          disabled={busy}
          onClick={() => onScanPhoto()}
          className="w-full py-2 px-3 rounded-xl bg-[#252420] hover:bg-[#2f2d28] border border-white/[0.08] disabled:opacity-50 text-zinc-100 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
        >
          <Camera className="w-3.5 h-3.5 text-[#81b64c]" /> Scan board photo / screenshot
        </button>
      )}

      {tab === 'online' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#161512] border border-white/[0.06]">
            {(
              [
                { id: 'chesscom', label: 'Chess.com' },
                { id: 'lichess', label: 'Lichess' },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => switchSite(s.id)}
                className={`py-1 rounded-md text-[11px] font-bold cursor-pointer transition ${
                  site === s.id ? 'bg-[#81b64c]/20 text-[#9ad163]' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void load();
            }}
          >
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={site === 'lichess' ? 'Any Lichess username' : 'Any Chess.com username'}
              spellCheck={false}
              className="flex-1 min-w-0 rounded-lg bg-[#161512] border border-white/10 px-2.5 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#81b64c]"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-3 rounded-lg bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-50 text-[#161512] text-xs font-extrabold flex items-center gap-1 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              Load
            </button>
          </form>
          {isScoutingOther && defaultAccount && (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[#161512] border border-white/[0.06] px-2.5 py-1.5 text-[11px] text-zinc-400">
              <span>Scouting another player</span>
              <button
                type="button"
                onClick={() => {
                  setSite(defaultAccount.site);
                  setUsername(defaultAccount.username);
                  void loadFor(defaultAccount.site, defaultAccount.username);
                }}
                className="text-[#9ad163] hover:underline font-bold flex items-center gap-1 cursor-pointer"
              >
                <UserCheck className="w-3 h-3" /> @{defaultAccount.username}
              </button>
            </div>
          )}
          <p className="text-[11px] text-zinc-500 leading-snug">
            Check your own games or scout any player on {site === 'lichess' ? 'Lichess' : 'Chess.com'} — searching
            someone else won’t change your default account.
          </p>
          {error && <p className="text-xs text-rose-400">{error}</p>}
          {!error && loadedNote && <p className="text-[11px] text-[#9ad163]">{loadedNote}</p>}

          <div className="space-y-1 lg:max-h-[340px] lg:overflow-y-auto pr-0.5">
            {games.map((g) => {
              const opp = g.userColor === 'w' ? g.black : g.white;
              const oppElo = g.userColor === 'w' ? g.blackElo : g.whiteElo;
              const done = analysedIds.has(g.id);
              return (
                <button
                  key={g.id}
                  disabled={busy}
                  onClick={() => onOpenImported(g)}
                  className={`w-full text-left p-2 rounded-lg border transition cursor-pointer disabled:opacity-50 ${
                    currentId === g.id
                      ? 'bg-[#2a2925] border-[#81b64c]/60'
                      : 'bg-[#21201d] border-white/[0.05] hover:bg-[#2a2925]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${RESULT_STYLE[g.result]}`} />
                    <span className="text-xs font-semibold text-zinc-100 truncate">
                      vs {opp}
                      {oppElo ? <span className="text-zinc-500 font-normal"> ({oppElo})</span> : null}
                    </span>
                    {done && <CheckCircle2 className="w-3.5 h-3.5 text-[#81b64c] shrink-0 ml-auto" />}
                  </div>
                  <div className="mt-0.5 text-[11px] text-zinc-500 truncate">
                    {g.result === 'win' ? 'Won' : g.result === 'loss' ? 'Lost' : 'Drew'} by {HOW[g.how] ?? g.how} •{' '}
                    {g.timeClass} • {when(g.endTime)}
                    {g.opening ? ` • ${g.opening}` : ''}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {tab === 'pgn' && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-1.5">
            {(['w', 'b'] as const).map((c) => (
              <button
                key={c}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                className={`py-1.5 rounded-lg text-xs font-bold border cursor-pointer transition ${
                  color === c
                    ? 'bg-[#81b64c]/20 border-[#81b64c] text-[#9ad163]'
                    : 'bg-[#252420] border-white/[0.06] text-zinc-400'
                }`}
              >
                I played {c === 'w' ? 'White' : 'Black'}
              </button>
            ))}
          </div>
          <PgnEntry
            pgn={pgn}
            setPgn={setPgn}
            busy={busy}
            onAnalyse={text => onOpenPgn(text, color)}
            onImageFile={onScanPhoto}
          />
        </div>
      )}

      {tab === 'saved' && (
        <div className="space-y-2.5">
          {saved.length === 0 ? (
            <p className="text-xs text-zinc-500 leading-snug">
              Every game you analyse is kept here, so you can reopen it without re-running the engine and see
              your habits across games.
            </p>
          ) : (
            <>
              {patterns.games >= 2 && (
                <div className="rounded-xl bg-[#22211d] border border-white/[0.06] p-2.5 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                    Your habits • {patterns.games} games
                  </div>
                  <div className="text-xs text-zinc-300">
                    {recordLabel(patterns.record, patterns.games)}
                    {patterns.accuracy !== null && ` • avg accuracy ${patterns.accuracy}%`}
                  </div>
                  <div className="space-y-0.5">
                    {PHASES.map((p) => {
                      const ph = patterns.phases[p];
                      const rate = ph.moves ? Math.round((ph.errors / ph.moves) * 100) : 0;
                      return (
                        <div key={p} className="flex items-center gap-2 text-xs">
                          <span className="w-16 capitalize text-zinc-400">{p}</span>
                          <div className="flex-1 h-1.5 rounded bg-[#161512] overflow-hidden">
                            <div className="h-full bg-amber-400" style={{ width: `${Math.min(100, rate * 3)}%` }} />
                          </div>
                          <span className="w-16 text-right font-mono text-zinc-300">{rate}% errors</span>
                        </div>
                      );
                    })}
                  </div>
                  {worstTags.length > 0 && (
                    <div className="text-xs text-zinc-300">
                      Most common: {worstTags.map(([t, n]) => `${TAG_LABEL[t]} ×${n}`).join(', ')}
                    </div>
                  )}
                </div>
              )}
              <div className="space-y-1 lg:max-h-[300px] lg:overflow-y-auto pr-0.5">
                {saved.map((g) => {
                  const opp = g.userColor === 'w' ? g.black : g.white;
                  return (
                    <div
                      key={g.id}
                      className={`flex items-center gap-1 rounded-lg border transition ${
                        currentId === g.id
                          ? 'bg-[#2a2925] border-[#81b64c]/60'
                          : 'bg-[#21201d] border-white/[0.05] hover:bg-[#2a2925]'
                      }`}
                    >
                      <button
                        disabled={busy}
                        onClick={() => onOpenSaved(g)}
                        className="flex-1 min-w-0 text-left p-2 cursor-pointer disabled:opacity-50"
                      >
                        <div className="flex items-center gap-2">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${RESULT_STYLE[g.result]}`} />
                          <span className="text-xs font-semibold text-zinc-100 truncate">vs {opp}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-zinc-500 truncate">
                          {resultLabel[g.result]} &middot; {when(g.playedAt)}
                          {g.opening ? ` • ${g.opening}` : ''}
                        </div>
                      </button>
                      <button
                        title="Remove from library"
                        aria-label={`Remove game vs ${opp}`}
                        onClick={() => {
                          if (window.confirm(`Remove saved review vs ${opp}?`)) {
                            void db.reviewedGames.delete(g.id);
                          }
                        }}
                        className="p-2 text-zinc-600 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export function PgnEntry({ pgn, setPgn, busy, onAnalyse, onImageFile }: {
  pgn: string;
  setPgn: (value: string) => void;
  busy: boolean;
  onAnalyse: (text: string) => string | void;
  onImageFile?: (file: Blob) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const pending = useRef<AbortController | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState('');
  const [collection, setCollection] = useState<{ text: string; games: PgnGame[] } | null>(null);
  useEffect(() => () => pending.current?.abort(), []);

  function choose(text: string, game: PgnGame) {
    const selected = text.slice(game.start, game.end).trim();
    const problem = onAnalyse(selected);
    setError(problem || '');
    if (!problem) {
      setCollection(null);
      setPgn(selected);
    }
  }

  async function open(source: File | string) {
    if (typeof source !== 'string' && isImageFile(source)) {
      if (onImageFile) {
        setError('');
        onImageFile(source);
      } else {
        setError('That is an image file. Use "Scan board photo / screenshot" to load it.');
      }
      return;
    }
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setReading(true);
    setError('');
    try {
      const text = typeof source === 'string' ? source : await readPgnFile(source);
      if (controller.signal.aborted) return;
      const games = await indexPgn(text, controller.signal);
      if (controller.signal.aborted) return;
      if (games.length === 1) choose(text, games[0]);
      else setCollection({ text, games });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error && !(cause instanceof DOMException)
          ? cause.message : 'Could not read this file. Try opening it again.');
      }
    } finally {
      if (!controller.signal.aborted) setReading(false);
    }
  }

  const movesRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    // A phone keyboard can shrink the visible area without resizing the layout.
    const viewport = window.visualViewport;
    const revealEntry = () => {
      const box = movesRef.current;
      if (box && document.activeElement === box && window.matchMedia('(max-width: 63.99rem)').matches) {
        box.scrollIntoView({ block: 'center' });
      }
    };
    viewport?.addEventListener('resize', revealEntry);
    return () => viewport?.removeEventListener('resize', revealEntry);
  }, []);

  if (collection) {
    return <GamePicker games={collection.games} busy={busy} error={error}
      choose={game => choose(collection.text, game)}
      back={() => { setCollection(null); setError(''); }} />;
  }

  return (
    <>
      <input hidden type="file" accept=".pgn" ref={fileRef} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void open(file);
      }} />
      <button type="button" disabled={busy || reading} onClick={() => fileRef.current?.click()}
        className="block w-full py-2 rounded-xl bg-[#35332e] text-xs font-bold text-white cursor-pointer disabled:opacity-50">
        Open a .pgn file
      </button>
      {(!pgn.trim() || pgn === SAMPLE_PGN) && (
        <button
          type="button"
          disabled={busy || reading}
          onClick={() => { setError(''); setPgn(pgn.trim() ? '' : SAMPLE_PGN); }}
          className="block text-xs font-semibold text-[#a3d160] hover:underline cursor-pointer"
        >
          {pgn.trim() ? 'Clear sample game' : 'Load a sample game'}
        </button>
      )}
      <p className="text-xs leading-relaxed text-zinc-300">
        On Lichess, copy the PGN below the analysis board. On the Chess.com website, choose Share → PGN → Download.
      </p>
      <textarea
        ref={movesRef}
        aria-label="Game moves (PGN)"
        value={pgn}
        readOnly={reading}
        onChange={(e) => { setError(''); setPgn(e.target.value); }}
        onPaste={event => {
          if (!onImageFile) return;
          const data = event.clipboardData;
          for (const item of data?.items ?? []) {
            if (item.type.startsWith('image/')) {
              const blob = item.getAsFile();
              if (blob) {
                event.preventDefault();
                setError('');
                onImageFile(blob);
                return;
              }
            }
          }
          for (const file of data?.files ?? []) {
            if (isImageFile(file)) {
              event.preventDefault();
              setError('');
              onImageFile(file);
              return;
            }
          }
        }}
        onDragOver={event => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={event => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          if (busy || reading) return;
          if (event.dataTransfer.files.length !== 1) setError('Drop one PGN file at a time.');
          else void open(event.dataTransfer.files[0]);
        }}
        rows={4}
        placeholder="Paste PGN, drop a .pgn file, or paste/drop a board screenshot…"
        className="w-full scroll-mb-16 rounded-xl bg-[#161512] border border-white/10 p-2.5 text-base lg:text-xs font-mono text-zinc-200 focus:outline-none focus:border-[#81b64c] resize-none"
      />
      {error && <p role="alert" className="text-xs text-rose-400">{error}</p>}
      <button
        disabled={busy || reading || !pgn.trim()}
        onClick={() => void open(pgn)}
        className="w-full py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-50 text-[#161512] text-xs font-extrabold cursor-pointer"
      >
        {reading ? 'Reading games…' : 'Analyse this game'}
      </button>
    </>
  );
}

const PAGE_SIZE = 10;

function GamePicker({ games, busy, error, choose, back }: {
  games: PgnGame[];
  busy: boolean;
  error: string;
  choose: (game: PgnGame) => void;
  back: () => void;
}) {
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? games.filter(game => Object.values(game.tags).some(value => value.toLowerCase().includes(term))) : games;
  }, [games, query]);
  const start = page * PAGE_SIZE;
  const link = 'text-[#a3d160] font-semibold disabled:text-zinc-500 cursor-pointer py-1';
  const known = (text?: string) => text && !/^[?.*]+$/.test(text) ? text : undefined;
  return (
    <div className="space-y-2 text-xs text-zinc-300">
      <div className="flex items-center justify-between">
        <strong>Choose a game ({games.length})</strong>
        <button className={link} onClick={back}>Back to PGN</button>
      </div>
      {games.length > PAGE_SIZE && (
        <input autoFocus aria-label="Search games" placeholder="Search players, date, event or result"
          value={query} onChange={event => { setQuery(event.target.value); setPage(0); }}
          className="w-full p-2 rounded-lg bg-[#161512] text-base lg:text-xs" />
      )}
      {matches.length > PAGE_SIZE && (
        <div className="flex items-center justify-between">
          <button className={link} disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <span aria-live="polite">{start + 1}–{Math.min(start + PAGE_SIZE, matches.length)} of {matches.length}</span>
          <button className={link} disabled={start + PAGE_SIZE >= matches.length} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
      {!matches.length && <p>No matching games.</p>}
      {error && <p role="alert" className="text-rose-400">{error}</p>}
      {matches.slice(start, start + PAGE_SIZE).map((game, i) => {
        const t = game.tags;
        return (
          <button key={game.start} autoFocus={!i && games.length <= PAGE_SIZE} disabled={busy}
            onClick={() => choose(game)}
            className="block w-full rounded-lg bg-[#2c2a26] hover:bg-[#383631] p-2.5 text-left cursor-pointer">
            <strong className="block truncate text-white">{start + i + 1}. {known(t.White) || 'White'} vs {known(t.Black) || 'Black'}</strong>
            <span className="block truncate">{[known(t.Result) || 'Result unknown', known(t.Date) || known(t.UTCDate), known(t.Event)].filter(Boolean).join(' · ')}</span>
          </button>
        );
      })}
    </div>
  );
}
