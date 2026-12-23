import { describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../src/store/useAppStore';

describe('engine status', () => {
  // Reporting "ready" again used to re-render the app forever and freeze My Mistakes and Motifs.
  it('does not notify the app when nothing changed', () => {
    const listener = vi.fn();
    const stop = useAppStore.subscribe(listener);
    useAppStore.getState().setEngineReady(true);
    useAppStore.getState().setEngineReady(true);
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
  });
  it('clears an earlier engine error once the engine starts', () => {
    useAppStore.getState().setEngineError('failed');
    useAppStore.getState().setEngineReady(true);
    expect(useAppStore.getState().engineError).toBeNull();
  });
});

it('remembers a hidden evaluation bar after a reload', async () => {
  expect(useAppStore.getState().showEvalBar).toBe(true);
  useAppStore.getState().setShowEvalBar(false);
  vi.resetModules();
  const reloaded = await import('../src/store/useAppStore');
  expect(reloaded.useAppStore.getState().showEvalBar).toBe(false);
});
