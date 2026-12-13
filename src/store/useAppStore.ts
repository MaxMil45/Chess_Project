import { create } from 'zustand';
import type { ActiveTab, BoardTheme } from '../types/chess';
import { soundFX } from '../utils/sound';
import { normalizeRoute, parseLocation, pushRoute } from '../utils/navigation';

export type AccountSite = 'chesscom' | 'lichess';

export interface DefaultAccount {
  site: AccountSite;
  username: string;
}

const DEFAULT_ACCOUNT_KEY = 'kf-default-account';

function loadDefaultAccount(): DefaultAccount | null {
  try {
    const raw = localStorage.getItem(DEFAULT_ACCOUNT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DefaultAccount>;
      if ((parsed.site === 'chesscom' || parsed.site === 'lichess') && typeof parsed.username === 'string' && parsed.username.trim()) {
        return { site: parsed.site, username: parsed.username.trim() };
      }
    }
  } catch {
    /* ignore malformed storage */
  }
  // Seamless migration from earlier single-user key
  const legacyChessCom = (localStorage.getItem('kf-chesscom-user') ?? '').trim();
  if (legacyChessCom) return { site: 'chesscom', username: legacyChessCom };
  const legacyLichess = (localStorage.getItem('kf-lichess-user') ?? '').trim();
  if (legacyLichess) return { site: 'lichess', username: legacyLichess };
  return null;
}

interface AppState {
  activeTab: ActiveTab;
  activeSection: string | null;
  boardTheme: BoardTheme;
  soundEnabled: boolean;
  showEvalBar: boolean;
  showPawnGeometry: boolean;
  showBoardVision: boolean;
  engineReady: boolean;
  nemesisDueCount: number;
  defaultAccount: DefaultAccount | null;

  setActiveTab: (tab: ActiveTab, section?: string | null) => void;
  setActiveSection: (section: string | null) => void;
  syncFromHistory: (tab: ActiveTab, section: string | null) => void;
  setBoardTheme: (theme: BoardTheme) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setShowEvalBar: (show: boolean) => void;
  setShowPawnGeometry: (show: boolean) => void;
  setShowBoardVision: (show: boolean) => void;
  setEngineReady: (ready: boolean) => void;
  setNemesisDueCount: (count: number) => void;
  setDefaultAccount: (account: DefaultAccount | null) => void;
}

const savedTheme = (localStorage.getItem('kf-board-theme') as BoardTheme) || 'green';
const savedSound = localStorage.getItem('kf-sound') !== 'false';
soundFX.enabled = savedSound;

const initialRoute = typeof window !== 'undefined' ? parseLocation() : { tab: 'dashboard' as ActiveTab, section: null };

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: initialRoute.tab,
  activeSection: initialRoute.section,
  boardTheme: savedTheme,
  soundEnabled: savedSound,
  showEvalBar: true,
  showPawnGeometry: false,
  showBoardVision: false,
  engineReady: false,
  nemesisDueCount: 0,
  defaultAccount: loadDefaultAccount(),

  setActiveTab: (activeTab, section = null) => {
    const norm = normalizeRoute(activeTab, section ?? null);
    const cur = get();
    if (cur.activeTab === norm.tab && cur.activeSection === norm.section) return;
    pushRoute(norm.tab, norm.section);
    set({ activeTab: norm.tab, activeSection: norm.section });
  },
  setActiveSection: (section) => {
    const cur = get();
    const nextSection = section ?? null;
    if (cur.activeSection === nextSection) return;
    pushRoute(cur.activeTab, nextSection);
    set({ activeSection: nextSection });
  },
  syncFromHistory: (activeTab, activeSection) => {
    const norm = normalizeRoute(activeTab, activeSection);
    set({ activeTab: norm.tab, activeSection: norm.section });
  },
  setBoardTheme: (boardTheme) => {
    localStorage.setItem('kf-board-theme', boardTheme);
    set({ boardTheme });
  },
  setSoundEnabled: (soundEnabled) => {
    localStorage.setItem('kf-sound', String(soundEnabled));
    soundFX.enabled = soundEnabled;
    set({ soundEnabled });
  },
  setShowEvalBar: (showEvalBar) => set({ showEvalBar }),
  setShowPawnGeometry: (showPawnGeometry) => set({ showPawnGeometry }),
  setShowBoardVision: (showBoardVision) => set({ showBoardVision }),
  setEngineReady: (engineReady) => set({ engineReady }),
  setNemesisDueCount: (nemesisDueCount) => set({ nemesisDueCount }),
  setDefaultAccount: (account) => {
    const clean =
      account && account.username.trim()
        ? { site: account.site, username: account.username.trim() }
        : null;
    if (clean) {
      localStorage.setItem(DEFAULT_ACCOUNT_KEY, JSON.stringify(clean));
    } else {
      localStorage.removeItem(DEFAULT_ACCOUNT_KEY);
    }
    set({ defaultAccount: clean });
  },
}));
