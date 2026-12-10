import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const KEY = 'portal-coder-feed-verbosity';
const store = new Map<string, string>();

/** A fresh store module, so the constructor reads whatever `localStorage` holds now. */
async function load() {
  vi.resetModules();
  return (await import('./feedVerbosity.svelte')).feedVerbosity;
}

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
});

afterEach(() => vi.unstubAllGlobals());

describe('feedVerbosity', () => {
  it('starts on All, and saves a change for the next load', async () => {
    const first = await load();
    expect(first.value).toBe('all');
    first.set('zen');
    expect(store.get(KEY)).toBe('zen');
    expect((await load()).value).toBe('zen');
  });

  it('ignores a saved value it does not know', async () => {
    store.set(KEY, 'whisper');
    expect((await load()).value).toBe('all');
  });

  it('still applies a change when nothing can be saved', async () => {
    const state = await load();
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    state.set('hide-successful');
    expect(state.value).toBe('hide-successful');
  });
});
