import React, { useState } from 'react';
import { Users } from 'lucide-react';
import { getLichessToken, setLichessToken } from '../openings/humanExplorer';

/** Optional Lichess token that unlocks "what real players choose" in Openings. */
export const LichessTokenCard: React.FC = () => {
  const [token, setToken] = useState(getLichessToken);
  const [saved, setSaved] = useState(false);

  return (
    <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-3">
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
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setLichessToken(token);
          setSaved(true);
          setTimeout(() => setSaved(false), 2000);
        }}
        className="flex flex-wrap items-center gap-2"
      >
        <input
          type="password"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          placeholder="lip_…"
          spellCheck={false}
          autoComplete="off"
          className="flex-1 min-w-[220px] rounded-xl bg-[#161512] border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
        />
        <button
          type="submit"
          className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
        >
          {saved ? 'Saved' : 'Save'}
        </button>
      </form>
    </div>
  );
};
