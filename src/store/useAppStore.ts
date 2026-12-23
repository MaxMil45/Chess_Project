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
const USERNAME_RE = /^[a-zA-Z0-9_-]{2,32}$/;

function safeGetItem(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore storage blocked/quota errors */
  }
}

function safeRemoveItem(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore storage blocked errors */
  }
}

function loadDefaultAccount(): DefaultAccount | null {
  try {
    const raw = safeGetItem(DEFAULT_ACCOUNT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DefaultAccount>;
      const user = typeof parsed.username === 'string' ? parsed.username.trim() : '';
      if ((parsed.site === 'chesscom' || parsed.site === 'lichess') && USERNAME_RE.test(user)) {
        return { site: parsed.site, username: user };
      }
    }
  } catch {
    /* ignore malformed storage */
  }
  // Seamless migration from earlier single-user key
  const legacyChessCom = (safeGetItem('kf-chesscom-user') ?? '').trim();
  if (USERNAME_RE.test(legacyChessCom)) return { site: 'chesscom', username: legacyChessCom };
  const legacyLichess = (safeGetItem('kf-lichess-user') ?? '').trim();
  if (USERNAME_RE.test(legacyLichess)) return { site: 'lichess', username: legacyLichess };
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
  engineError: string | null;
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
  setEngineError: (error: string | null) => void;
  setNemesisDueCount: (count: number) => void;
  setDefaultAccount: (account: DefaultAccount | null) => void;
}

const VALID_THEMES = new Set<BoardTheme>(['green', 'walnut', 'slate', 'midnight']);
const rawSavedTheme = safeGetItem('kf-board-theme') as BoardTheme | null;
const savedTheme: BoardTheme = rawSavedTheme && VALID_THEMES.has(rawSavedTheme) ? rawSavedTheme : 'green';
const savedSound = safeGetItem('kf-sound') !== 'false';
soundFX.enabled = savedSound;

const initialRoute = typeof window !== 'undefined' ? parseLocation() : { tab: 'dashboard' as ActiveTab, section: null };

export const useAppStore = create<AppState>((set, get) => ({
  activeTab: initialRoute.tab,
  activeSection: initialRoute.section,
  boardTheme: savedTheme,
  soundEnabled: savedSound,
  showEvalBar: safeGetItem('kf-eval-bar') !== 'false',
  showPawnGeometry: false,
  showBoardVision: false,
  engineReady: false,
  engineError: null,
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
    safeSetItem('kf-board-theme', boardTheme);
    set({ boardTheme });
  },
  setSoundEnabled: (soundEnabled) => {
    safeSetItem('kf-sound', String(soundEnabled));
    soundFX.enabled = soundEnabled;
    set({ soundEnabled });
  },
  setShowEvalBar: (showEvalBar) => {
    safeSetItem('kf-eval-bar', String(showEvalBar));
    set({ showEvalBar });
  },
  setShowPawnGeometry: (showPawnGeometry) => set({ showPawnGeometry }),
  setShowBoardVision: (showBoardVision) => set({ showBoardVision }),
  setEngineReady: (engineReady) => {
    // Every set() re-renders the whole app, so ignore repeats.
    const cur = get();
    if (cur.engineReady === engineReady && !(engineReady && cur.engineError)) return;
    set({ engineReady, ...(engineReady ? { engineError: null } : {}) });
  },
  setEngineError: (engineError) => set({ engineError }),
  setNemesisDueCount: (nemesisDueCount) => set({ nemesisDueCount }),
  setDefaultAccount: (account) => {
    const clean =
      account && USERNAME_RE.test(account.username.trim())
        ? { site: account.site, username: account.username.trim() }
        : null;
    if (clean) {
      safeSetItem(DEFAULT_ACCOUNT_KEY, JSON.stringify(clean));
    } else {
      safeRemoveItem(DEFAULT_ACCOUNT_KEY);
    }
    set({ defaultAccount: clean });
  },
}));
