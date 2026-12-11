import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { requestPersistentStorage } from '../../db/database';

const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** Web only: shows whether the browser may clear saved progress, and lets the user ask it not to. */
export const StorageCard: React.FC = () => {
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    if (isDesktop) return;
    navigator.storage?.persisted?.().then(setPersisted, () => setPersisted(null));
  }, []);

  if (isDesktop || typeof navigator === 'undefined' || !navigator.storage?.persist) return null;

  return (
    <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-3">
      <h2 className="text-sm font-bold text-white flex items-center gap-2">
        <ShieldCheck className="w-4 h-4 text-[#81b64c]" /> Your data
      </h2>
      <p className="text-xs text-zinc-400 leading-relaxed">
        Progress is stored in this browser only. Export a backup to move it to another device or browser.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-zinc-300">
          {persisted === null
            ? 'Storage status unknown.'
            : persisted
              ? 'Protected from automatic clearing.'
              : 'The browser may clear this data if storage runs low.'}
        </span>
        {!persisted && (
          <button
            onClick={async () => setPersisted(await requestPersistentStorage())}
            className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
          >
            Protect my data
          </button>
        )}
      </div>
    </div>
  );
};
