import React, { useState } from 'react';
import { Trash2, Users } from 'lucide-react';
import { getLichessToken, isValidLichessToken, setLichessToken } from '../openings/humanExplorer';

/** Optional Lichess token that unlocks "what real players choose" in Openings. */
export const LichessTokenCard: React.FC = () => {
  const [hasToken, setHasToken] = useState(() => Boolean(getLichessToken()));
  const [draft, setDraft] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) {
      setMsg({ kind: 'error', text: 'Paste a Lichess personal token starting with lip_…' });
      return;
    }
    if (!isValidLichessToken(trimmed)) {
      setMsg({ kind: 'error', text: 'Invalid token format. Lichess personal tokens start with lip_ followed by letters and numbers.' });
      return;
    }
    if (setLichessToken(trimmed)) {
      setHasToken(true);
      setDraft('');
      setMsg({ kind: 'ok', text: 'Token saved locally.' });
    } else {
      setMsg({ kind: 'error', text: 'Could not save token to browser storage.' });
    }
  };

  const handleRemove = () => {
    setLichessToken('');
    setHasToken(false);
    setDraft('');
    setMsg({ kind: 'ok', text: 'Token removed from this device.' });
  };

  return (
    <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-4 sm:p-5 space-y-3">
      <div>
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Users className="w-4 h-4 text-[#81b64c]" /> Real-player opening data (optional)
        </h2>
        <p className="text-xs text-zinc-400 mt-0.5 leading-relaxed">
          Shows what players of your rating really play in each position, and lets the Play opponent copy them.
          Lichess asks for a free personal token: create one at lichess.org/account/oauth/token with no
          permissions ticked, then paste it here. It is stored only in this browser and sent only to Lichess.
        </p>
      </div>
      {hasToken && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#161512] border border-[#81b64c]/30 px-3 py-2 text-xs">
          <span className="text-[#9ad163] font-semibold">Lichess token saved on this device (lip_••••••••)</span>
          <button
            type="button"
            onClick={handleRemove}
            className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-bold flex items-center gap-1 cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" /> Remove token
          </button>
        </div>
      )}
      <form onSubmit={handleSave} className="flex flex-wrap items-center gap-2">
        <input
          type="password"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={hasToken ? 'Paste a new lip_… token to replace' : 'lip_…'}
          spellCheck={false}
          autoComplete="off"
          aria-label="Lichess personal access token"
          className="w-full sm:w-auto sm:flex-1 min-w-0 sm:min-w-[220px] rounded-xl bg-[#161512] border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
        >
          {hasToken ? 'Replace' : 'Save'}
        </button>
      </form>
      {msg && (
        <p className={`text-xs ${msg.kind === 'error' ? 'text-rose-400' : 'text-[#9ad163]'}`}>{msg.text}</p>
      )}
    </div>
  );
};
