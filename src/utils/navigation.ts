import type { ActiveTab } from '../types/chess';

const VALID_TABS = new Set<ActiveTab>([
  'dashboard',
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
]);

export interface AppRoute {
  tab: ActiveTab;
  section: string | null;
}

export function isValidTab(value: unknown): value is ActiveTab {
  return typeof value === 'string' && VALID_TABS.has(value as ActiveTab);
}

/** Reads the active tab and optional sub-section from the URL hash (or ?room= invite link). */
export function parseLocation(loc: Pick<Location, 'hash' | 'search'> = window.location): AppRoute {
  const rawHash = loc.hash.replace(/^#\/?/, '').trim();
  if (rawHash) {
    const [rawTab, rawSection] = rawHash.split('/');
    if (isValidTab(rawTab)) {
      return { tab: rawTab, section: rawSection ? decodeURIComponent(rawSection) : null };
    }
  }
  if (new URLSearchParams(loc.search).get('room')) {
    return { tab: 'playground', section: null };
  }
  return { tab: 'dashboard', section: null };
}

export function buildLocationUrl(tab: ActiveTab, section: string | null): string {
  const url = new URL(window.location.href);
  if (tab !== 'playground') {
    url.searchParams.delete('room');
  }
  if (tab === 'dashboard' && !section) {
    url.hash = '';
  } else {
    url.hash = section ? `#${tab}/${encodeURIComponent(section)}` : `#${tab}`;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

export function pushRoute(tab: ActiveTab, section: string | null): void {
  if (typeof window === 'undefined') return;
  const nextUrl = buildLocationUrl(tab, section);
  window.history.pushState({ tab, section } satisfies AppRoute, '', nextUrl);
}

export function replaceRoute(tab: ActiveTab, section: string | null): void {
  if (typeof window === 'undefined') return;
  const nextUrl = buildLocationUrl(tab, section);
  window.history.replaceState({ tab, section } satisfies AppRoute, '', nextUrl);
}
