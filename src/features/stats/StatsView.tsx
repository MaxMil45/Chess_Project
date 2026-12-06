import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, Download, Loader2, Trophy } from 'lucide-react';
import { ChessComError } from '../review/chesscom';
import {
  checkUsername,
  fetchProfile,
  fetchStats,
  loadArchive,
  syncArchive,
  type ChessComProfile,
  type ChessComStats,
} from './statsApi';
import { computeAllTime, scoreOf, type AllTime, type Tally } from './allTime';
import type { ArchiveGame } from '../../types/chess';

const USER_KEY = 'kf-chesscom-user';
const CLASSES = [
  { id: 'chess_rapid', cls: 'rapid', label: 'Rapid' },
  { id: 'chess_blitz', cls: 'blitz', label: 'Blitz' },
  { id: 'chess_bullet', cls: 'bullet', label: 'Bullet' },
  { id: 'chess_daily', cls: 'daily', label: 'Daily' },
] as const;

const fmtDate = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const pct = (x: number) => `${Math.round(x * 100)}%`;
const WIN_TEXT: Record<string, string> = {
  checkmated: 'By checkmate',
  resigned: 'Opponent resigned',
  timeout: 'On time',
  abandoned: 'Opponent left',
};
const LOSS_TEXT: Record<string, string> = {
  checkmated: 'Got checkmated',
  resigned: 'You resigned',
  timeout: 'Ran out of time',
  abandoned: 'You left',
};
const nice = (s: string) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

const Card: React.FC<{ title?: string; children: React.ReactNode; className?: string }> = ({
  title,
  children,
  className = '',
}) => (
  <div className={`rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 ${className}`}>
    {title && <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-2.5">{title}</div>}
    {children}
  </div>
);

const WdlBar: React.FC<{ t: { win: number; draw: number; loss: number } }> = ({ t }) => {
  const n = t.win + t.draw + t.loss || 1;
  return (
    <div className="flex h-2 rounded-full overflow-hidden bg-[#161512]">
      <div className="bg-emerald-500" style={{ width: `${(t.win / n) * 100}%` }} />
      <div className="bg-zinc-500" style={{ width: `${(t.draw / n) * 100}%` }} />
      <div className="bg-rose-500" style={{ width: `${(t.loss / n) * 100}%` }} />
    </div>
  );
};

const Bars: React.FC<{
  rows: { label: string; value: number; note?: string }[];
  color?: string;
  max?: number;
}> = ({ rows, color = '#81b64c', max: fixedMax }) => {
  const max = fixedMax ?? Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="space-y-1.5">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-2 text-[11px]">
          <span className="w-32 shrink-0 text-zinc-300 truncate">{r.label}</span>
          <div className="flex-1 h-2 rounded bg-[#161512] overflow-hidden">
            <div className="h-full" style={{ width: `${(r.value / max) * 100}%`, backgroundColor: color }} />
          </div>
          <span className="w-20 text-right font-mono text-zinc-400">{r.note ?? r.value}</span>
        </div>
      ))}
    </div>
  );
};

const RatingChart: React.FC<{ series: [number, number][] }> = ({ series }) => {
  if (series.length < 2) return <p className="text-xs text-zinc-500">Not enough rated games yet.</p>;
  const step = Math.max(1, Math.floor(series.length / 240));
  const pts = series.filter((_, i) => i % step === 0 || i === series.length - 1);
  const t0 = pts[0][0];
  const t1 = pts[pts.length - 1][0];
  const lo = Math.min(...series.map((p) => p[1]));
  const hi = Math.max(...series.map((p) => p[1]));
  const line = pts
    .map(([t, r]) => `${(((t - t0) / Math.max(1, t1 - t0)) * 600).toFixed(1)},${(110 - ((r - lo) / Math.max(1, hi - lo)) * 100).toFixed(1)}`)
    .join(' ');
  return (
    <div>
      <div className="h-32 rounded-lg bg-[#161512] border border-white/[0.06] overflow-hidden">
        <svg viewBox="0 0 600 120" preserveAspectRatio="none" className="w-full h-full">
          <polyline fill="none" stroke="#81b64c" strokeWidth="2" points={line} />
        </svg>
      </div>
      <div className="mt-1.5 flex justify-between text-[10px] text-zinc-500 font-mono">
        <span>{fmtDate(t0)}</span>
        <span>
          low {lo} • high {hi} • now {series[series.length - 1][1]}
        </span>
        <span>{fmtDate(t1)}</span>
      </div>
    </div>
  );
};

const Record: React.FC<{ label: string; value: string; sub?: string }> = ({ label, value, sub }) => (
  <div className="rounded-xl bg-[#24231f] border border-white/[0.05] p-3">
    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">{label}</div>
    <div className="text-base font-black text-white mt-0.5">{value}</div>
    {sub && <div className="text-[11px] text-zinc-400 mt-0.5 leading-snug">{sub}</div>}
  </div>
);

export const StatsView: React.FC = () => {
  const [username, setUsername] = useState(() => localStorage.getItem(USER_KEY) ?? '');
  const [profile, setProfile] = useState<ChessComProfile | null>(null);
  const [stats, setStats] = useState<ChessComStats | null>(null);
  const [archive, setArchive] = useState<ArchiveGame[]>([]);
  const [loading, setLoading] = useState(false);
  const [sync, setSync] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState('');
  const [chartClass, setChartClass] = useState('rapid');
  const abortRef = useRef<AbortController | null>(null);

  const allTime: AllTime | null = useMemo(() => computeAllTime(archive), [archive]);

  const load = useCallback(async (name: string) => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setLoading(true);
    setError('');
    try {
      const user = checkUsername(name);
      const [p, s] = await Promise.all([fetchProfile(user, ac.signal), fetchStats(user, ac.signal)]);
      localStorage.setItem(USER_KEY, name.trim());
      setProfile(p);
      setStats(s);
      setArchive(await loadArchive(user));
    } catch (e) {
      if ((e as Error).name === 'AbortError') return;
      setProfile(null);
      setStats(null);
      setError(e instanceof ChessComError ? e.message : 'Something went wrong loading stats.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const saved = localStorage.getItem(USER_KEY);
    if (saved) void load(saved);
    return () => abortRef.current?.abort();
  }, [load]);

  const runSync = async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    setError('');
    setSync({ done: 0, total: 0 });
    try {
      await syncArchive(username, (done, total) => setSync({ done, total }), ac.signal);
      setArchive(await loadArchive(username));
    } catch (e) {
      if ((e as Error).name !== 'AbortError')
        setError(e instanceof ChessComError ? e.message : 'Downloading your history failed. Try again.');
    } finally {
      setSync(null);
    }
  };

  const classes = allTime ? Object.keys(allTime.ratings).sort((a, b) => allTime.ratings[b].length - allTime.ratings[a].length) : [];
  const activeClass = classes.includes(chartClass) ? chartClass : classes[0];

  const openings = allTime?.openings.filter((o) => o.tally.games >= 5) ?? [];
  const bestOpening = [...openings].sort((a, b) => scoreOf(b.tally) - scoreOf(a.tally))[0];
  const worstOpening = [...openings].sort((a, b) => scoreOf(a.tally) - scoreOf(b.tally))[0];
  const tallyText = (t: Tally) => `${t.win}W ${t.draw}D ${t.loss}L`;

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-6">
      <div className="max-w-4xl mx-auto space-y-4">
        <div className="flex items-end justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              <BarChart3 className="w-5 h-5 text-[#81b64c]" /> Your Chess.com stats
            </h2>
            <p className="text-xs text-zinc-400">All-time records and trends from Chess.com’s free public data.</p>
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void load(username);
            }}
          >
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Chess.com username"
              spellCheck={false}
              className="w-52 rounded-lg bg-[#1e1d1a] border border-white/10 px-3 py-2 text-xs text-zinc-100 focus:outline-none focus:border-[#81b64c]"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-3.5 py-2 rounded-lg bg-[#81b64c] hover:bg-[#95c961] disabled:opacity-50 text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />} Load
            </button>
          </form>
        </div>

        {error && <p className="text-xs text-rose-400">{error}</p>}

        {!profile && !loading && !error && (
          <Card>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Type your Chess.com username to see your best ratings, records for every time control, puzzle highs,
              and, after downloading your history, streaks, openings and when you play best. Only the username is
              sent to Chess.com.
            </p>
          </Card>
        )}

        {profile && (
          <Card>
            <div className="flex items-center gap-4 flex-wrap">
              <div className="flex-1 min-w-[200px]">
                <div className="text-base font-extrabold text-white">
                  {profile.title && <span className="mr-1.5 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-black align-middle">{profile.title}</span>}
                  {profile.name || profile.username}
                </div>
                <div className="text-[11px] text-zinc-400">
                  @{profile.username}
                  {profile.location ? ` • ${profile.location}` : ''}
                </div>
              </div>
              <div className="flex gap-6 text-[11px] text-zinc-400">
                {profile.joined && (
                  <div>
                    <div className="font-bold text-zinc-200">{fmtDate(profile.joined * 1000)}</div>joined
                  </div>
                )}
                {profile.followers !== undefined && (
                  <div>
                    <div className="font-bold text-zinc-200">{profile.followers.toLocaleString()}</div>followers
                  </div>
                )}
                {stats?.fide ? (
                  <div>
                    <div className="font-bold text-zinc-200">{stats.fide}</div>FIDE
                  </div>
                ) : null}
              </div>
            </div>
          </Card>
        )}

        {stats && (
          <>
            <div className="grid sm:grid-cols-2 gap-4">
              {CLASSES.map(({ id, label }) => {
                const s = stats[id];
                if (!s || !s.record) return null;
                const r = s.record;
                const games = r.win + r.loss + r.draw;
                return (
                  <Card key={id} title={label}>
                    <div className="flex items-end justify-between">
                      <div>
                        <div className="text-3xl font-black font-mono text-white">{s.last?.rating ?? '—'}</div>
                        <div className="text-[10px] text-zinc-500">current</div>
                      </div>
                      {s.best && (
                        <div className="text-right">
                          <div className="text-sm font-black font-mono text-amber-300 flex items-center gap-1 justify-end">
                            <Trophy className="w-3.5 h-3.5" /> {s.best.rating}
                          </div>
                          <div className="text-[10px] text-zinc-500">best • {fmtDate(s.best.date * 1000)}</div>
                        </div>
                      )}
                    </div>
                    <div className="mt-3 space-y-1.5">
                      <WdlBar t={r} />
                      <div className="flex justify-between text-[11px] text-zinc-400">
                        <span className="font-mono">{r.win.toLocaleString()}W {r.draw.toLocaleString()}D {r.loss.toLocaleString()}L</span>
                        <span>
                          {games ? `${pct((r.win + r.draw / 2) / games)} score` : ''}
                          {r.timeout_percent ? ` • ${r.timeout_percent}% timeouts` : ''}
                        </span>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>

            {(stats.tactics?.highest || stats.puzzle_rush?.best) && (
              <div className="grid sm:grid-cols-3 gap-3">
                {stats.tactics?.highest && (
                  <Record label="Best puzzle rating" value={String(stats.tactics.highest.rating)} sub={fmtDate(stats.tactics.highest.date * 1000)} />
                )}
                {stats.puzzle_rush?.best && (
                  <Record label="Puzzle Rush best" value={`${stats.puzzle_rush.best.score}`} sub={`from ${stats.puzzle_rush.best.total_attempts} attempts`} />
                )}
                {stats.fide ? <Record label="FIDE rating" value={String(stats.fide)} /> : null}
              </div>
            )}

            {/* Full history */}
            <Card title="All-time deep dive">
              <div className="flex items-center gap-3 flex-wrap">
                <button
                  onClick={() => (sync ? abortRef.current?.abort() : void runSync())}
                  className="px-3.5 py-2 rounded-lg bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  {sync ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5 text-[#81b64c]" />}
                  {sync ? 'Stop' : archive.length ? 'Update my history' : 'Download my full game history'}
                </button>
                <span className="text-[11px] text-zinc-400">
                  {sync
                    ? sync.total
                      ? `Month ${Math.min(sync.done + 1, sync.total)} of ${sync.total}…`
                      : 'Finding your archive…'
                    : archive.length
                    ? `${archive.length.toLocaleString()} games stored on this computer.`
                    : 'Unlocks streaks, openings, rating history and more. Saved locally, so later updates are quick.'}
                </span>
              </div>
              {sync && sync.total > 0 && (
                <div className="mt-3 h-2 rounded-full bg-[#161512] overflow-hidden">
                  <div className="h-full bg-[#81b64c] transition-all" style={{ width: `${(sync.done / sync.total) * 100}%` }} />
                </div>
              )}
            </Card>
          </>
        )}

        {allTime && (
          <>
            <Card title="All your games">
              <div className="grid sm:grid-cols-4 gap-4">
                <div>
                  <div className="text-3xl font-black font-mono text-white">{allTime.total.games.toLocaleString()}</div>
                  <div className="text-[11px] text-zinc-400">games since {fmtDate(allTime.firstGame)}</div>
                </div>
                <div>
                  <div className="text-3xl font-black font-mono text-white">{pct(scoreOf(allTime.total))}</div>
                  <div className="text-[11px] text-zinc-400">score • {tallyText(allTime.total)}</div>
                </div>
                {(['w', 'b'] as const).map((c) => (
                  <div key={c}>
                    <div className="text-3xl font-black font-mono text-white">{pct(scoreOf(allTime.byColor[c]))}</div>
                    <div className="text-[11px] text-zinc-400">as {c === 'w' ? 'White' : 'Black'} • {allTime.byColor[c].games.toLocaleString()} games</div>
                  </div>
                ))}
              </div>
              <div className="mt-3"><WdlBar t={allTime.total} /></div>
            </Card>

            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-2">Records</div>
              <div className="grid sm:grid-cols-3 gap-3">
                <Record
                  label="Longest win streak"
                  value={`${allTime.bestWinStreak.length} in a row`}
                  sub={allTime.bestWinStreak.length ? fmtDate(allTime.bestWinStreak.from) : undefined}
                />
                <Record
                  label="Longest losing streak"
                  value={`${allTime.worstLossStreak.length} in a row`}
                  sub={allTime.worstLossStreak.length ? fmtDate(allTime.worstLossStreak.from) : undefined}
                />
                {allTime.biggestUpset && (
                  <Record
                    label="Biggest upset"
                    value={`Beat ${allTime.biggestUpset.oppElo}`}
                    sub={`${allTime.biggestUpset.opponent}, ${(allTime.biggestUpset.oppElo ?? 0) - (allTime.biggestUpset.myElo ?? 0)} points above you • ${fmtDate(allTime.biggestUpset.endTime)}`}
                  />
                )}
                {allTime.topScalp && (
                  <Record
                    label="Highest-rated win"
                    value={`${allTime.topScalp.oppElo}`}
                    sub={`${allTime.topScalp.opponent} • ${nice(allTime.topScalp.timeClass)} • ${fmtDate(allTime.topScalp.endTime)}`}
                  />
                )}
                {allTime.busiestDay && (
                  <Record label="Busiest day" value={`${allTime.busiestDay.games} games`} sub={allTime.busiestDay.date} />
                )}
                {allTime.bestMonth && (
                  <Record
                    label="Best month"
                    value={allTime.bestMonth.month}
                    sub={`${pct(allTime.bestMonth.score)} score over ${allTime.bestMonth.games} games`}
                  />
                )}
              </div>
            </div>

            {activeClass && (
              <Card title="Rating history (rated games)">
                <div className="flex gap-1 mb-3">
                  {classes.map((c) => (
                    <button
                      key={c}
                      onClick={() => setChartClass(c)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold capitalize cursor-pointer ${
                        activeClass === c ? 'bg-[#81b64c]/20 text-[#9ad163] ring-1 ring-[#81b64c]/50' : 'bg-[#252420] text-zinc-400'
                      }`}
                    >
                      {c} ({allTime.ratings[c].length.toLocaleString()})
                    </button>
                  ))}
                </div>
                <RatingChart series={allTime.ratings[activeClass]} />
              </Card>
            )}

            <div className="grid md:grid-cols-2 gap-4">
              <Card title="How you win">
                <Bars color="#22c55e" rows={allTime.wins.slice(0, 6).map(([k, v]) => ({ label: WIN_TEXT[k] ?? nice(k), value: v }))} />
              </Card>
              <Card title="How you lose">
                <Bars color="#ef4444" rows={allTime.losses.slice(0, 6).map(([k, v]) => ({ label: LOSS_TEXT[k] ?? nice(k), value: v }))} />
              </Card>
            </div>

            {openings.length > 0 && (
              <Card title="Your openings (5+ games)">
                <Bars
                  rows={openings.slice(0, 8).map((o) => ({
                    label: o.name,
                    value: o.tally.games,
                    note: `${o.tally.games} • ${pct(scoreOf(o.tally))}`,
                  }))}
                />
                {bestOpening && worstOpening && bestOpening.name !== worstOpening.name && (
                  <p className="mt-3 text-[11px] text-zinc-400 leading-snug">
                    Best results: <strong className="text-emerald-300">{bestOpening.name}</strong> ({pct(scoreOf(bestOpening.tally))}). Toughest:{' '}
                    <strong className="text-rose-300">{worstOpening.name}</strong> ({pct(scoreOf(worstOpening.tally))}). Study it in Openings.
                  </p>
                )}
              </Card>
            )}

            <div className="grid md:grid-cols-2 gap-4">
              <Card title="Score by day of the week">
                <Bars
                  max={1}
                  rows={['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d, i) => ({
                    label: d,
                    value: allTime.weekday[i].games ? scoreOf(allTime.weekday[i]) : 0,
                    note: allTime.weekday[i].games ? `${pct(scoreOf(allTime.weekday[i]))} (${allTime.weekday[i].games})` : '—',
                  }))}
                />
              </Card>
              <Card title="Score by time of day">
                <Bars
                  max={1}
                  rows={[
                    { name: 'Night (0-6)', from: 0, to: 6 },
                    { name: 'Morning (6-12)', from: 6, to: 12 },
                    { name: 'Afternoon (12-18)', from: 12, to: 18 },
                    { name: 'Evening (18-24)', from: 18, to: 24 },
                  ].map((b) => {
                    const t: Tally = { games: 0, win: 0, draw: 0, loss: 0 };
                    for (let h = b.from; h < b.to; h++) {
                      const x = allTime.hour[h];
                      t.games += x.games;
                      t.win += x.win;
                      t.draw += x.draw;
                      t.loss += x.loss;
                    }
                    return { label: b.name, value: t.games ? scoreOf(t) : 0, note: t.games ? `${pct(scoreOf(t))} (${t.games})` : '—' };
                  })}
                />
              </Card>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
