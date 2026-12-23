import React, { useMemo } from 'react';
import { Crosshair, Radar as RadarIcon, Target, TrendingUp } from 'lucide-react';
import type { PuzzleAttempt } from '../../types/chess';
import { THEME_INFO, themeLabel, type PuzzleBank } from '../../data/puzzleBank';
import { currentRating, themeStats, trainCount, weakestTheme, type ThemeStat } from './puzzleStats';

interface Props {
  bank: PuzzleBank;
  attempts: PuzzleAttempt[];
  onDrillTheme: (theme: string) => void;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

const Radar: React.FC<{ rows: ThemeStat[] }> = ({ rows }) => {
  const n = rows.length;
  const R = 100;
  const pt = (i: number, v: number) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    return { x: Math.cos(a) * R * v, y: Math.sin(a) * R * v };
  };
  const poly = (vals: number[]) => vals.map((v, i) => pt(i, v)).map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox="-170 -140 340 280" className="w-full max-w-[420px] mx-auto">
      {[0.25, 0.5, 0.75, 1].map((r) => (
        <polygon
          key={r}
          points={poly(rows.map(() => r))}
          fill="none"
          stroke="#3f3f46"
          strokeOpacity={r === 1 ? 0.9 : 0.5}
          strokeWidth="1"
        />
      ))}
      {rows.map((_, i) => {
        const p = pt(i, 1);
        return <line key={i} x1="0" y1="0" x2={p.x} y2={p.y} stroke="#3f3f46" strokeOpacity="0.5" />;
      })}
      <polygon points={poly(rows.map((r) => r.expected))} fill="none" stroke="#a1a1aa" strokeDasharray="4 3" strokeWidth="1.5" />
      <polygon points={poly(rows.map((r) => r.accuracy))} fill="rgba(129,182,76,0.28)" stroke="#81b64c" strokeWidth="2" />
      {rows.map((r, i) => {
        const p = pt(i, r.accuracy);
        const lp = pt(i, 1.2);
        const weak = r.gap < -0.08;
        return (
          <g key={r.theme}>
            <circle cx={p.x} cy={p.y} r="3.5" fill={weak ? '#f87171' : '#81b64c'} />
            <text
              x={lp.x}
              y={lp.y}
              fontSize="9.5"
              fontWeight="700"
              fill={weak ? '#fca5a5' : '#d4d4d8'}
              textAnchor={Math.abs(lp.x) < 8 ? 'middle' : lp.x > 0 ? 'start' : 'end'}
              dominantBaseline="middle"
            >
              {themeLabel(r.theme)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

const RatingSpark: React.FC<{ attempts: PuzzleAttempt[] }> = ({ attempts }) => {
  const pts = attempts.filter((a) => a.mode === 'train').map((a) => a.ratingAfter);
  if (pts.length < 3) return <p className="text-xs text-zinc-500">Solve a few rated puzzles to see your rating curve.</p>;
  const step = Math.max(1, Math.floor(pts.length / 200));
  const s = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
  const lo = Math.min(...s);
  const hi = Math.max(...s);
  const line = s
    .map((v, i) => `${((i / Math.max(1, s.length - 1)) * 300).toFixed(1)},${(56 - ((v - lo) / Math.max(1, hi - lo)) * 50).toFixed(1)}`)
    .join(' ');
  return (
    <div>
      <div className="h-16 rounded-lg bg-[#161512] border border-white/[0.06] overflow-hidden">
        <svg viewBox="0 0 300 60" preserveAspectRatio="none" className="w-full h-full">
          <polyline fill="none" stroke="#81b64c" strokeWidth="2" points={line} />
        </svg>
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-zinc-500 font-mono">
        <span>low {lo}</span>
        <span>high {hi}</span>
        <span>now {pts[pts.length - 1]}</span>
      </div>
    </div>
  );
};

/** Where your tactics are strong and weak, judged against what your rating predicts. */
export const ThemeRadar: React.FC<Props> = ({ bank, attempts, onDrillTheme }) => {
  const stats = useMemo(() => themeStats(attempts), [attempts]);
  const weakest = useMemo(() => weakestTheme(stats), [stats]);
  const rating = currentRating(attempts);

  const radarRows = useMemo(
    () => [...stats].sort((a, b) => b.attempts - a.attempts).slice(0, 8).sort((a, b) => a.theme.localeCompare(b.theme)),
    [stats]
  );
  const ranked = useMemo(() => [...stats].sort((a, b) => a.gap - b.gap), [stats]);
  const tried = new Set(stats.map((s) => s.theme));
  const untried = [...bank.countByTheme.keys()].filter((t) => !tried.has(t));

  if (attempts.length === 0) {
    return (
      <div className="h-full flex items-center justify-center p-8 bg-[#161512]">
        <div className="max-w-md text-center space-y-3">
          <RadarIcon className="w-10 h-10 mx-auto text-[#81b64c]" />
          <h2 className="text-lg font-extrabold text-white">Your theme radar is empty</h2>
          <p className="text-sm text-zinc-400">
            Solve some rated puzzles or a Puzzle Rush and this page shows which tactics you spot quickly and which you keep missing,
            compared with what your rating predicts.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-3.5 sm:p-5 lg:p-7">
      <div className="max-w-5xl mx-auto space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold text-white flex items-center gap-2">
              <RadarIcon className="w-5 h-5 text-[#81b64c]" /> Theme radar
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              {attempts.length.toLocaleString()} puzzles attempted · rating {rating} · {trainCount(attempts)} rated
            </p>
          </div>
          {weakest && (
            <button
              onClick={() => onDrillTheme(weakest.theme)}
              className="px-4 py-2.5 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
            >
              <Crosshair className="w-4 h-4" /> Fix my weakest: {themeLabel(weakest.theme)} ({pct(weakest.accuracy)})
            </button>
          )}
        </div>

        <div className="grid lg:grid-cols-[1.1fr_1fr] gap-4">
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Accuracy by theme</span>
              <span className="text-[11px] text-zinc-500 flex items-center gap-3">
                <span className="flex items-center gap-1">
                  <span className="w-3 h-0.5 bg-[#81b64c]" /> you
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-3 border-t border-dashed border-zinc-400" /> expected at your rating
                </span>
              </span>
            </div>
            {radarRows.length >= 3 ? (
              <Radar rows={radarRows} />
            ) : (
              <p className="text-xs text-zinc-500 py-8 text-center">Try at least 3 different themes to draw the radar.</p>
            )}
          </div>

          <div className="space-y-4">
            <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5" /> Puzzle rating
              </div>
              <RatingSpark attempts={attempts} />
            </div>
            {weakest && (
              <div className="rounded-2xl bg-rose-500/[0.07] border border-rose-500/25 p-4 space-y-1.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-rose-300 flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5" /> Biggest leak
                </div>
                <div className="text-sm font-extrabold text-white">{themeLabel(weakest.theme)}</div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  You solve {pct(weakest.accuracy)} of these; players at your rating usually solve about{' '}
                  {pct(weakest.expected)}.
                </p>
                <p className="text-xs text-zinc-400 leading-relaxed">{THEME_INFO[weakest.theme]?.tip}</p>
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] overflow-hidden">
          <div className="hidden md:grid grid-cols-[1.4fr_1fr_90px_70px_70px_80px] gap-2 px-4 py-2 text-[11px] font-bold uppercase tracking-wider text-zinc-500 border-b border-white/[0.06]">
            <span>Theme (weakest first)</span>
            <span>Accuracy</span>
            <span className="text-right">vs expected</span>
            <span className="text-right">Tries</span>
            <span className="text-right">Avg time</span>
            <span />
          </div>
          {ranked.map((s) => {
            const tone = s.gap < -0.08 ? 'text-rose-300' : s.gap > 0.06 ? 'text-emerald-300' : 'text-zinc-300';
            return (
              <div
                key={s.theme}
                className="flex flex-col gap-2 md:grid md:grid-cols-[1.4fr_1fr_90px_70px_70px_80px] md:gap-2 px-3.5 md:px-4 py-2.5 md:items-center text-xs border-b border-white/[0.04] last:border-0"
              >
                <div className="flex items-center justify-between gap-2 md:contents">
                  <span className="font-semibold text-zinc-100 truncate">{themeLabel(s.theme)}</span>
                  <button
                    onClick={() => onDrillTheme(s.theme)}
                    className="md:hidden px-2.5 py-1 rounded-md bg-[#262522] hover:bg-[#33312d] text-[#9ad163] text-[11px] font-bold cursor-pointer shrink-0"
                  >
                    Drill
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex-1 h-1.5 rounded-full bg-[#161512] overflow-hidden">
                    <div
                      className={`h-full ${s.gap < -0.08 ? 'bg-rose-500' : 'bg-[#81b64c]'}`}
                      style={{ width: `${s.accuracy * 100}%` }}
                    />
                  </div>
                  <span className="font-mono text-zinc-300 w-9 text-right">{pct(s.accuracy)}</span>
                </div>
                <div className="flex items-center justify-between text-xs md:contents">
                  <span className={`md:text-right font-mono font-bold ${tone}`}>
                    <span className="md:hidden text-zinc-500 font-sans font-normal mr-1">vs exp:</span>
                    {s.gap >= 0 ? '+' : ''}
                    {Math.round(s.gap * 100)}%
                  </span>
                  <span className="md:text-right font-mono text-zinc-400">
                    <span className="md:hidden text-zinc-500 font-sans mr-1">tries:</span>
                    {s.attempts}
                  </span>
                  <span className="md:text-right font-mono text-zinc-400">
                    <span className="md:hidden text-zinc-500 font-sans mr-1">avg:</span>
                    {secs(s.avgMs)}
                  </span>
                </div>
                <button
                  onClick={() => onDrillTheme(s.theme)}
                  className="hidden md:inline-flex justify-self-end px-2.5 py-1 rounded-md bg-[#262522] hover:bg-[#33312d] text-[#9ad163] text-[11px] font-bold cursor-pointer"
                >
                  Drill
                </button>
              </div>
            );
          })}
        </div>

        {untried.length > 0 && (
          <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.07] p-4 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">Not tried yet</div>
            <div className="flex flex-wrap gap-1.5">
              {untried.map((t) => (
                <button
                  key={t}
                  onClick={() => onDrillTheme(t)}
                  className="px-2.5 py-1 rounded-md bg-[#262522] hover:bg-[#33312d] text-zinc-300 text-xs font-semibold cursor-pointer"
                >
                  {themeLabel(t)}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
