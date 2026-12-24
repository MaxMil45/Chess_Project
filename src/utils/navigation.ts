import type { ActiveTab } from '../types/chess';

const VALID_TABS = new Set<ActiveTab>([
  'dashboard',
  'more',
  'overview',
  'train',
  'basics',
  'middlegame',
  'situations',
  'tactics',
  'pawn-races',
  'openings',
  'vision',
  'review',
  'stats',
  'nemesis',
  'settings',
  'playground',
  'arcade',
]);

const TRAIN_SUBTABS = new Set<ActiveTab>(['basics', 'tactics', 'middlegame', 'situations', 'pawn-races', 'vision', 'nemesis']);

export interface AppRoute {
  tab: ActiveTab;
  section: string | null;
}

export function isValidTab(value: unknown): value is ActiveTab {
  return typeof value === 'string' && VALID_TABS.has(value as ActiveTab);
}

/** Normalizes legacy/shortcut training tabs into the unified `train` hub route. */
export function normalizeRoute(tab: ActiveTab, section: string | null = null): AppRoute {
  if (TRAIN_SUBTABS.has(tab)) {
    const sub = section ? `${tab}:${section}` : tab;
    return { tab: 'train', section: sub === 'tactics' ? null : sub };
  }
  return { tab, section: section ?? null };
}

function safeDecode(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/** Reads the active tab and optional sub-section from the URL hash (or ?room= invite link). */
export function parseLocation(loc: Pick<Location, 'hash' | 'search'> = window.location): AppRoute {
  const rawHash = loc.hash.replace(/^#\/?/, '').trim();
  if (rawHash) {
    const [rawTab, rawSection] = rawHash.split('/');
    if (isValidTab(rawTab)) {
      return normalizeRoute(rawTab, safeDecode(rawSection));
    }
  }
  if (new URLSearchParams(loc.search).get('room')) {
    return { tab: 'playground', section: null };
  }
  return { tab: 'dashboard', section: null };
}

export function buildLocationUrl(tab: ActiveTab, section: string | null): string {
  const norm = normalizeRoute(tab, section);
  const url = new URL(window.location.href);
  if (norm.tab !== 'playground') {
    url.searchParams.delete('room');
  }
  if (norm.tab === 'dashboard' && !norm.section) {
    url.hash = '';
  } else {
    url.hash = norm.section ? `#${norm.tab}/${encodeURIComponent(norm.section)}` : `#${norm.tab}`;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function pushRoute(tab: ActiveTab, section: string | null): void {
  if (typeof window === 'undefined') return;
  const norm = normalizeRoute(tab, section);
  const nextUrl = buildLocationUrl(norm.tab, norm.section);
  window.history.pushState(norm satisfies AppRoute, '', nextUrl);
}

export function replaceRoute(tab: ActiveTab, section: string | null): void {
  if (typeof window === 'undefined') return;
  const norm = normalizeRoute(tab, section);
  const nextUrl = buildLocationUrl(norm.tab, norm.section);
  window.history.replaceState(norm satisfies AppRoute, '', nextUrl);
}
