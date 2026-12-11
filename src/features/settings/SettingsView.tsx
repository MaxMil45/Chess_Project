import React, { useState } from 'react';
import { Volume2, VolumeX, Download, Upload, Trash2, Check, UserCheck } from 'lucide-react';
import { useAppStore, type AccountSite } from '../../store/useAppStore';
import { isValidAccount, resetAccountBaseline } from '../dashboard/accountProgress';
import type { BoardTheme } from '../../types/chess';
import { UpdaterCard } from './UpdaterCard';
import { LichessTokenCard } from './LichessTokenCard';
import { db, exportAllData, importAllData } from '../../db/database';
import { StorageCard } from './StorageCard';
import { AboutCard } from './AboutCard';

const THEMES: { id: BoardTheme; label: string; light: string; dark: string }[] = [
  { id: 'green', label: 'Tournament Green', light: '#eeeed2', dark: '#769656' },
  { id: 'walnut', label: 'Classic Walnut', light: '#f0d9b5', dark: '#b58863' },
  { id: 'slate', label: 'Tournament Slate', light: '#dee3e6', dark: '#788fa6' },
  { id: 'midnight', label: 'Midnight Steel', light: '#b0b8c4', dark: '#4a5568' },
];

interface SettingsViewProps {
  onDataChanged: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({ onDataChanged }) => {
  const {
    boardTheme,
    setBoardTheme,
    soundEnabled,
    setSoundEnabled,
    showEvalBar,
    setShowEvalBar,
    defaultAccount,
    setDefaultAccount,
  } = useAppStore();

  const [statusMsg, setStatusMsg] = useState('');
  const [acctSite, setAcctSite] = useState<AccountSite>(() => defaultAccount?.site ?? 'chesscom');
  const [acctUser, setAcctUser] = useState(() => defaultAccount?.username ?? '');
  const [acctMsg, setAcctMsg] = useState('');

  const handleSaveAccount = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate = { site: acctSite, username: acctUser.trim() };
    if (!candidate.username) {
      setDefaultAccount(null);
      setAcctMsg('Default account cleared.');
      return;
    }
    if (!isValidAccount(candidate)) {
      setAcctMsg(`Enter a valid ${acctSite === 'lichess' ? 'Lichess' : 'Chess.com'} username.`);
      return;
    }
    setDefaultAccount(candidate);
    setAcctMsg(`Saved @${candidate.username} (${acctSite === 'lichess' ? 'Lichess' : 'Chess.com'}) as your default account.`);
  };

  const handleExport = async () => {
    const json = await exportAllData();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `knightforge-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    try {
      localStorage.setItem('kf-last-export-at', String(Date.now()));
    } catch {
      /* storage blocked */
    }
    setStatusMsg('Backup JSON downloaded.');
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await importAllData(text);
      onDataChanged();
      setStatusMsg('Progress & custom drills restored successfully!');
    } catch (error) {
      setStatusMsg(error instanceof Error ? error.message : 'Could not restore this backup.');
    } finally {
      e.target.value = '';
    }
  };

  const handleResetAll = async () => {
    if (!window.confirm('Reset all local drill progress, custom FENs, and Nemesis cards?')) return;
    await Promise.all([
      db.nemesisCards.clear(),
      db.drillProgress.clear(),
      db.customSituations.clear(),
      db.customRepertoires.clear(),
      db.activityLog.clear(),
    ]);
    onDataChanged();
    setStatusMsg('All local training data cleared.');
  };

  return (
    <div className="h-full overflow-y-auto bg-[#161512] p-6 lg:p-10">
      <div className="max-w-2xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-extrabold text-white tracking-tight">Settings</h1>
          <p className="text-xs text-zinc-400 mt-1">
            All preferences and training history stay 100% locally on your device.
          </p>
        </div>

        {/* Default Chess Account */}
        <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#81b64c]" /> Default Chess Account
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Used automatically on Home for progression updates and in Openings for personal recommendations. Checking other players in Review or Stats won’t change this.
              </p>
            </div>
          </div>
          <form onSubmit={handleSaveAccount} className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-lg bg-[#161512] p-0.5 border border-white/[0.08]">
              {(['chesscom', 'lichess'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setAcctSite(s)}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold cursor-pointer transition ${
                    acctSite === s ? 'bg-[#81b64c] text-[#161512]' : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {s === 'chesscom' ? 'Chess.com' : 'Lichess'}
                </button>
              ))}
            </div>
            <input
              value={acctUser}
              onChange={(e) => setAcctUser(e.target.value)}
              placeholder={acctSite === 'lichess' ? 'Lichess username' : 'Chess.com username'}
              spellCheck={false}
              className="flex-1 min-w-[180px] rounded-xl bg-[#161512] border border-white/10 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-[#81b64c]"
            />
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-[#81b64c] hover:bg-[#95c961] text-[#161512] text-xs font-extrabold cursor-pointer"
            >
              Save
            </button>
            {defaultAccount && (
              <button
                type="button"
                onClick={() => {
                  resetAccountBaseline(defaultAccount);
                  setAcctMsg('Progression baseline reset to today.');
                }}
                className="px-3 py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-300 text-xs font-semibold cursor-pointer"
              >
                Reset baseline
              </button>
            )}
          </form>
          {acctMsg && <p className="text-xs text-[#9ad163]">{acctMsg}</p>}
        </div>

        {/* Board Theme Picker */}
        <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white">Board Theme</h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {THEMES.map((t) => {
              const active = boardTheme === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setBoardTheme(t.id)}
                  className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                    active
                      ? 'bg-[#2a2925] border-[#81b64c] ring-1 ring-[#81b64c]/40'
                      : 'bg-[#181714] border-white/[0.06] hover:border-white/20'
                  }`}
                >
                  <div className="grid grid-cols-2 w-full aspect-square rounded-md overflow-hidden mb-2">
                    <div style={{ background: t.light }} />
                    <div style={{ background: t.dark }} />
                    <div style={{ background: t.dark }} />
                    <div style={{ background: t.light }} />
                  </div>
                  <div className="text-[11px] font-semibold text-zinc-200 flex items-center justify-between">
                    <span className="truncate">{t.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-[#81b64c] shrink-0" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Audio & Display Toggles */}
        <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-sm font-bold text-white">Tactile Board Audio</div>
              <div className="text-xs text-zinc-400">
                Synthesized wood move, capture, check, and promotion cues
              </div>
            </div>
            <button
              onClick={() => setSoundEnabled(!soundEnabled)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                soundEnabled
                  ? 'bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/40'
                  : 'bg-[#2b2a26] text-zinc-400 border border-white/10'
              }`}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {soundEnabled ? 'Enabled' : 'Muted'}
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-white/[0.06] pt-4">
            <div>
              <div className="text-sm font-bold text-white">Evaluation Bar</div>
              <div className="text-xs text-zinc-400">
                Show live Stockfish 19 win-probability bar beside the board
              </div>
            </div>
            <button
              onClick={() => setShowEvalBar(!showEvalBar)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer ${
                showEvalBar
                  ? 'bg-[#81b64c]/20 text-[#9ad163] border border-[#81b64c]/40'
                  : 'bg-[#2b2a26] text-zinc-400 border border-white/10'
              }`}
            >
              {showEvalBar ? 'Visible' : 'Hidden'}
            </button>
          </div>
        </div>

        <LichessTokenCard />
        <UpdaterCard />
        <StorageCard />
        <AboutCard />

        {/* Data Ownership */}
        <div className="rounded-2xl bg-[#1f1e1a] border border-white/[0.07] p-5 space-y-3">
          <h2 className="text-sm font-bold text-white">Local Data Backup</h2>
          <p className="text-xs text-zinc-400">
            Export or restore your Nemesis Deck, custom FEN scenarios, imported PGNs, and drill progress.
          </p>
          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              onClick={handleExport}
              className="px-4 py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" /> Export JSON Backup
            </button>
            <label className="px-4 py-2 rounded-xl bg-[#2c2a26] hover:bg-[#383631] text-zinc-100 text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-4 h-4" /> Restore Backup
              <input type="file" accept=".json" onChange={handleImport} className="hidden" />
            </label>
            <button
              onClick={handleResetAll}
              className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer ml-auto"
            >
              <Trash2 className="w-4 h-4" /> Reset All Data
            </button>
          </div>
          {statusMsg && <p className="text-xs text-[#9ad163] pt-1">{statusMsg}</p>}
        </div>
      </div>
    </div>
  );
};
