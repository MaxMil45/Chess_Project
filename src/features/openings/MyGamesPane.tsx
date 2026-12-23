import React, { useEffect, useState } from 'react';
import { CalendarPlus, Swords, Target } from 'lucide-react';
import type { VariationDeck } from './learn';
import type { RepNode } from './replyTrainer';
import { loadLeakReport, type LeakReport } from './gameLeaks';

export const MyGamesPane: React.FC<{
  root: RepNode;
  deck: VariationDeck;
  onPractise: (ucis: string[]) => void;
  onSchedule: (cardIds: string[]) => void;
  onOffBook: (afterUcis: string[]) => void;
}> = ({ root, deck, onPractise, onSchedule, onOffBook }) => {
  const [report, setReport] = useState<LeakReport | null>(null);
  const [error, setError] = useState('');
  const [scheduled, setScheduled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadLeakReport(root, deck.color, deck.baseUcis)
      .then((r) => !cancelled && setReport(r))
      .catch(() => !cancelled && setError('Could not read your saved games.'));
    return () => {
      cancelled = true;
    };
  }, [root, deck.color, deck.baseUcis]);

  if (error) return <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-5 text-sm text-rose-300">{error}</div>;
  if (!report) return <div className="text-xs text-zinc-400">Looking through your analysed games…</div>;

  if (report.games === 0) {
    return (
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-5 space-y-2 max-w-2xl">
        <div className="text-sm font-extrabold text-white">No analysed games with {deck.name} yet</div>
        <p className="text-xs text-zinc-400 leading-relaxed">
          This tab compares your real games with your repertoire. Import your games in the <strong className="text-zinc-200">Review</strong> tab
          and analyse them. Games where you played {deck.color === 'w' ? 'White' : 'Black'} and started with this opening will show up
          here, with the exact move where you left your preparation.
        </p>
      </div>
    );
  }

  const { record } = report;
  // A sound alternative is a matter of taste, not something to drill out of you.
  const toSchedule = [...new Set(report.leaks.filter((l) => !l.soundAlternative).map((l) => l.cardId))];
  return (
    <div className="space-y-4 max-w-3xl">
      <div className="rounded-2xl bg-[#1e1d1a] border border-white/[0.08] p-4 space-y-2">
        <div className="text-sm font-extrabold text-white">
          {report.games} analysed game{report.games === 1 ? '' : 's'} with {deck.name}
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs font-bold">
          <span className="px-2 py-0.5 rounded-full bg-[#81b64c]/20 text-[#9ad163]">{record.win} won</span>
          <span className="px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-300">{record.loss} lost</span>
          <span className="px-2 py-0.5 rounded-full bg-zinc-500/20 text-zinc-300">{record.draw} drawn</span>
          <span className="px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300">
            Followed your repertoire to the end in {report.followedBook}
          </span>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">Where YOU left your repertoire</div>
          {toSchedule.length > 0 && (
            <button
              onClick={() => {
                onSchedule(toSchedule);
                setScheduled(true);
              }}
              disabled={scheduled}
              className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] disabled:hover:bg-[#262522] disabled:cursor-default text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
            >
              <CalendarPlus className="w-3.5 h-3.5 text-[#81b64c]" />
              {scheduled
                ? 'Added to today’s practice'
                : `Add ${toSchedule.length} position${toSchedule.length === 1 ? '' : 's'} to today’s practice`}
            </button>
          )}
        </div>
        {report.leaks.length === 0 ? (
          <p className="text-xs text-zinc-400">You never left it. Nice work. Keep drilling so it stays that way.</p>
        ) : (
          report.leaks.slice(0, 8).map((l) => (
            <div key={`${l.ucis.join(' ')}>${l.playedUci}`} className="rounded-xl bg-[#1e1d1a] border border-white/[0.07] p-3.5 space-y-1.5">
              <div className="text-xs text-zinc-200 leading-relaxed">
                At <strong className="text-white">{l.label}</strong> you played <strong className="text-amber-300">{l.playedSan}</strong>, but your
                repertoire plays <strong className="text-[#9ad163]">{l.repertoireSan}</strong>.
              </div>
              <div className="text-xs text-zinc-400">
                {l.count} time{l.count === 1 ? '' : 's'}
                {l.losses > 0 ? ` · ${l.losses} lost` : ''}
                {l.avgCpLoss !== null ? ` · cost you about ${(l.avgCpLoss / 100).toFixed(1)} pawns on average` : ''}
                {l.soundAlternative ? ' · this is a sound alternative, switch your repertoire move if you prefer it' : ''}
              </div>
              <button
                onClick={() => onPractise(l.ucis)}
                className="px-2.5 py-1.5 rounded-lg bg-[#81b64c] hover:bg-[#8fc455] text-[#161512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Target className="w-3.5 h-3.5" /> Practise this position
              </button>
            </div>
          ))
        )}
      </div>

      <div className="space-y-2">
        <div className="text-xs font-bold uppercase tracking-wider text-zinc-500">Opponent moves your map has no answer for</div>
        {report.unprepared.length === 0 ? (
          <p className="text-xs text-zinc-400">Every opponent move in your games was covered by your map.</p>
        ) : (
          report.unprepared.slice(0, 8).map((u) => (
            <div key={u.after.join(' ')} className="rounded-xl bg-[#1e1d1a] border border-white/[0.07] p-3.5 space-y-1.5">
              <div className="text-xs text-zinc-200 leading-relaxed">
                They played <strong className="text-white">{u.label}</strong>, which is not in your map.
              </div>
              <div className="text-xs text-zinc-400">
                {u.count} time{u.count === 1 ? '' : 's'}
                {u.losses > 0 ? ` · you lost ${u.losses}` : ''}
              </div>
              <button
                onClick={() => onOffBook(u.after)}
                className="px-2.5 py-1.5 rounded-lg bg-[#262522] hover:bg-[#33312d] text-xs font-bold text-zinc-100 flex items-center gap-1.5 cursor-pointer"
              >
                <Swords className="w-3.5 h-3.5" /> Practise against the engine from here
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
