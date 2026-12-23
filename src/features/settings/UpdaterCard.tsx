import React, { useState } from 'react';
import { RefreshCw } from 'lucide-react';

const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Desktop-only "check for updates" card. Plugin code is imported lazily so the web build never loads it. */
export const UpdaterCard: React.FC = () => {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (!isDesktop) return null;

  const run = async () => {
    setBusy(true);
    setMsg('Checking for updates…');
    try {
      const { check } = await import('@tauri-apps/plugin-updater');
      const update = await check();
      if (!update) {
        setMsg('You are on the latest version.');
        return;
      }
      setMsg(`Downloading v${update.version}…`);
      await update.downloadAndInstall();
      setMsg('Update installed — restarting…');
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    } catch (err) {
      console.error('Update check failed:', err);
      setMsg('Could not check for updates (offline, or no release published yet).');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 flex items-center justify-between gap-4">
      <div>
        <h2 className="text-sm font-bold text-white">App Updates</h2>
        <p className="text-xs text-zinc-400">
          Update checks only run when you press this button (optional Chess.com/Lichess sync and Play rooms make their own requests when used).
        </p>
        {msg && <p className="text-xs text-[#9ad163] pt-1.5">{msg}</p>}
      </div>
      <button
        onClick={run}
        disabled={busy}
        className="px-4 py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] disabled:opacity-50 text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0"
      >
        <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /> Check for updates
      </button>
    </div>
  );
};
