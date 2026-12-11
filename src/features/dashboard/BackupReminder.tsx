import React, { useState } from 'react';
import { X } from 'lucide-react';

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000;
const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

const read = (key: string): number => {
  try {
    return Number(localStorage.getItem(key) ?? 0);
  } catch {
    return 0;
  }
};

/** Web only: nudges users with saved progress to export a backup every 30 days. */
export const BackupReminder: React.FC<{ hasData: boolean }> = ({ hasData }) => {
  const [hidden, setHidden] = useState(false);
  if (isDesktop || hidden || !hasData) return null;
  const last = Math.max(read('kf-last-export-at'), read('kf-backup-snooze-at'));
  if (last && Date.now() - last < THIRTY_DAYS) return null;

  const dismiss = () => {
    try {
      localStorage.setItem('kf-backup-snooze-at', String(Date.now()));
    } catch {
      /* storage blocked */
    }
    setHidden(true);
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-[#81b64c]/10 border border-[#81b64c]/30 px-4 py-2.5 text-xs text-zinc-200">
      <span>Your progress is saved in this browser only. Export a backup from Settings so you never lose it.</span>
      <button onClick={dismiss} aria-label="Dismiss" className="text-zinc-400 hover:text-white cursor-pointer">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
};
