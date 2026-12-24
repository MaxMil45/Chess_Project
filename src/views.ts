import { loadable, type Loadable } from './utils/loadable';

export const TrainingHub = loadable(() => import('./features/training/TrainingHub').then((m) => m.TrainingHub));
export const TacticsHub = loadable(() => import('./features/tactics/TacticsHub').then((m) => m.TacticsHub));
export const OpeningsHub = loadable(() => import('./features/openings/OpeningsHub').then((m) => m.OpeningsHub));
export const GameReviewView = loadable(() => import('./features/review/GameReviewView').then((m) => m.GameReviewView));
export const StatsView = loadable(() => import('./features/stats/StatsView').then((m) => m.StatsView));
export const PlaygroundView = loadable(() => import('./features/playground/PlaygroundView').then((m) => m.PlaygroundView));
export const ArcadeView = loadable(() => import('./features/arcade/ArcadeView').then((m) => m.ArcadeView));
export const SessionPlay = loadable(() => import('./features/session/SessionPlay').then((m) => m.SessionPlay));
export const OverviewView = loadable(() => import('./features/dashboard/DashboardView').then((m) => m.DashboardView));
export const SettingsView = loadable(() => import('./features/settings/SettingsView').then((m) => m.SettingsView));

/** Every top-level tab, most likely next one first. */
export const TAB_VIEWS = [SessionPlay, GameReviewView, TrainingHub, TacticsHub, OpeningsHub, PlaygroundView, ArcadeView, StatsView, OverviewView, SettingsView] as Loadable<never>[];
