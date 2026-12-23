import React, { useEffect, useState } from 'react';

const Spinner: React.FC = () => (
  <div className="h-full w-full flex items-center justify-center">
    <div className="h-8 w-8 rounded-full border-2 border-[#81b64c]/30 border-t-[#81b64c] animate-spin" />
  </div>
);

export type Loadable<P> = React.FC<P> & { preload: () => Promise<unknown> };

/**
 * A view in its own chunk. Unlike React.lazy, a chunk that is already here renders at once, and one that
 * is not shows its content the moment it arrives: Suspense holds a spinner on screen for at least 300 ms.
 */
export function loadable<P extends object>(load: () => Promise<React.ComponentType<P>>): Loadable<P> {
  let loaded: React.ComponentType<P> | null = null;
  let pending: Promise<unknown> | null = null;
  const preload = () => {
    if (!pending) {
      pending = load().then((c) => {
        loaded = c;
      });
      pending.catch(() => {
        pending = null; // allow a retry
      });
    }
    return pending;
  };

  const View: React.FC<P> = (props) => {
    const [Component, setComponent] = useState(() => loaded);
    const [error, setError] = useState<Error | null>(null);
    useEffect(() => {
      if (Component) return;
      let gone = false;
      preload().then(
        () => !gone && setComponent(() => loaded),
        (e: Error) => !gone && setError(e)
      );
      return () => {
        gone = true;
      };
    }, [Component]);
    if (error) throw error; // shown by the ErrorBoundary around the view
    return Component ? <Component {...props} /> : <Spinner />;
  };
  return Object.assign(View, { preload });
}

let background = 0;
/** True while chunks are being fetched ahead of time, when a failure must stay silent. */
export const isPreloading = () => background > 0;

/** Fetches views one at a time while the browser has nothing better to do. */
export function preloadWhenIdle(views: Loadable<never>[]): () => void {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
  if (saveData || !navigator.onLine) return () => {};
  const idle = window.requestIdleCallback ?? ((fn: () => void) => window.setTimeout(fn, 200));
  let stopped = false;
  const next = (i: number) => {
    if (stopped || i >= views.length) return;
    idle(async () => {
      if (stopped) return;
      background++;
      try {
        await views[i].preload();
      } catch {
        return; // offline or redeployed: the view loads normally when it is opened
      } finally {
        background--;
      }
      next(i + 1);
    });
  };
  next(0);
  return () => {
    stopped = true;
  };
}
