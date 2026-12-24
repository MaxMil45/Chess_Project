import React, { useState } from 'react';
import { useAppStore, type AccountSite } from '../../store/useAppStore';
import { isValidAccount } from '../dashboard/accountProgress';
import { btn, primary } from '../arcade/ui';

export const AccountForm: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
  const { defaultAccount, setDefaultAccount } = useAppStore();
  const [site, setSite] = useState<AccountSite>(defaultAccount?.site ?? 'chesscom');
  const [name, setName] = useState(defaultAccount?.username ?? '');
  const [error, setError] = useState('');
  const siteName = site === 'lichess' ? 'Lichess' : 'Chess.com';
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        const account = { site, username: name.trim() };
        if (!isValidAccount(account)) {
          setError(`That doesn’t look like a ${siteName} username.`);
          return;
        }
        setDefaultAccount(account);
        onDone?.();
      }}
    >
      <div className="flex gap-1.5" role="group" aria-label="Where you play">
        {(['chesscom', 'lichess'] as const).map((s) => (
          <button key={s} type="button" aria-pressed={site === s} onClick={() => setSite(s)} className={`${btn} flex-1 ${site === s ? 'ring-1 ring-[#81b64c]' : ''}`}>
            {s === 'chesscom' ? 'Chess.com' : 'Lichess'}
          </button>
        ))}
      </div>
      <input
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          setError('');
        }}
        aria-label={`Your ${siteName} username`}
        placeholder={`Your ${siteName} username`}
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        className="w-full rounded-xl bg-[#161512] border border-white/15 px-3.5 py-3 text-base text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
      />
      {error && (
        <p role="alert" className="text-xs text-rose-300">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="submit" className={`${primary} flex-1 py-3 text-sm`}>
          Use my games
        </button>
        {onDone && (
          <button type="button" className={btn} onClick={onDone}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
};
