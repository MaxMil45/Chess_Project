import { create } from 'zustand';
import type { ActiveTab, BoardTheme } from '../types/chess';
import { soundFX } from '../utils/sound';

interface AppState {
  activeTab: ActiveTab;
  boardTheme: BoardTheme;
  soundEnabled: boolean;
  showEvalBar: boolean;
  showPawnGeometry: boolean;
  showBoardVision: boolean;
  engineReady: boolean;
  nemesisDueCount: number;

  setActiveTab: (tab: ActiveTab) => void;
  setBoardTheme: (theme: BoardTheme) => void;
  setSoundEnabled: (enabled: boolean) => void;
  setShowEvalBar: (show: boolean) => void;
  setShowPawnGeometry: (show: boolean) => void;
  setShowBoardVision: (show: boolean) => void;
  setEngineReady: (ready: boolean) => void;
  setNemesisDueCount: (count: number) => void;
}

const savedTheme = (localStorage.getItem('kf-board-theme') as BoardTheme) || 'green';
const savedSound = localStorage.getItem('kf-sound') !== 'false';
soundFX.enabled = savedSound;

export const useAppStore = create<AppState>((set) => ({
  activeTab: 'dashboard',
  boardTheme: savedTheme,
  soundEnabled: savedSound,
  showEvalBar: true,
  showPawnGeometry: false,
  showBoardVision: false,
  engineReady: false,
  nemesisDueCount: 0,

  setActiveTab: (activeTab) => set({ activeTab }),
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
}));
