import React, { useEffect, useRef, useState } from 'react';
import { Search, Square } from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import type { ReviewedGame } from '../../types/chess';
import { ChessComError, fetchRecentGames } from '../review/chesscom';
import { analyseAndSaveAll, metaFromImported } from '../review/library';
import { fetchLichessGames } from '../review/lichess';
import { btn, primary } from './ui';

const SIZES = [20, 50, 100];

/** Fetches the linked account's games and analyses the ones not seen yet. Each is saved as soon as it is done. */
export const HistoryLoader: React.FC<{ saved: ReviewedGame[]; prominent: boolean }> = ({ saved, prominent }) => {
  const { defaultAccount, setActiveTab } = useAppStore();
  const [size, setSize] = useState(SIZES[0]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [message, setMessage] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  if (!defaultAccount) {
    return (
      <div className="space-y-2">
        <p className="text-xs text-zinc-300">Add your Chess.com or Lichess name on Today, so your games can be searched for mistakes.</p>
        <button className={`${primary} w-full`} onClick={() => setActiveTab('dashboard')}>
          Go to Today
        </button>
      </div>
    );
  }

  const run = async () => {
    const ac = new AbortController();
    abort.current = ac;
    setMessage('');
    setProgress({ done: 0, total: 0 });
    try {
      const { site, username } = defaultAccount;
      const games =
        site === 'lichess'
          ? await fetchLichessGames(username, { limit: size, signal: ac.signal })
          : await fetchRecentGames(username, { limit: size, months: 12, signal: ac.signal });
      const have = new Set(saved.map((g) => g.id));
      const todo = games.filter((g) => !have.has(g.id));
      if (todo.length === 0) {
        setMessage(games.length ? 'All of these games are already searched.' : 'No games found for this account.');
        return;
      }
      setProgress({ done: 0, total: todo.length });
      await analyseAndSaveAll(todo.map(metaFromImported), 12, () => ac.signal.aborted, (done) =>
        setProgress({ done, total: todo.length })
      );
      if (!ac.signal.aborted) setMessage(`Searched ${todo.length} new game${todo.length === 1 ? '' : 's'}.`);
    } catch (e) {
      if (!ac.signal.aborted) setMessage(e instanceof ChessComError ? e.message : 'Something went wrong. The games finished so far are saved.');
    } finally {
      if (abort.current === ac) setProgress(null);
    }
  };

  if (progress) {
    return (
      <div className="space-y-2">
        <div className="h-2 rounded-full bg-[#2a2925] overflow-hidden">
          <div
            className="h-full bg-[#81b64c] transition-all"
            style={{ width: `${progress.total ? Math.max(3, (progress.done / progress.total) * 100) : 3}%` }}
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-zinc-300" aria-live="polite">
            {progress.total ? `Searched ${progress.done} of ${progress.total} games` : 'Getting your games…'}
          </span>
          <button
            className={btn}
            onClick={() => {
              abort.current?.abort();
              setMessage('Stopped. The games finished so far are saved.');
            }}
          >
            <Square className="w-3 h-3" /> Stop
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex gap-1.5" role="group" aria-label="How many games to search">
        {SIZES.map((n) => (
          <button key={n} aria-pressed={size === n} onClick={() => setSize(n)} className={`${size === n ? 'ring-1 ring-[#81b64c]' : ''} ${btn} flex-1`}>
            Last {n}
          </button>
        ))}
      </div>
      <button className={`${prominent ? primary : btn} w-full py-2.5`} onClick={() => void run()}>
        <Search className="w-3.5 h-3.5" /> Search my games for mistakes
      </button>
      {message && (
        <p aria-live="polite" className="text-xs text-zinc-300">
          {message}
        </p>
      )}
    </div>
  );
};
