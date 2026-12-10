import { untrack } from 'svelte';
import type { ShortcutAction } from '../utils/coderShortcuts.js';

/** The controls a shortcut can open. Each one is a component that is mounted only where it exists. */
export type Openable = 'palette' | 'model' | 'permission';

/** The actions that open a control; the rest (new thread, jump to Working) need only a page to carry them out. */
const OPENS: Partial<Record<ShortcutAction, Openable>> = {
  palette: 'palette',
  model: 'model',
  permission: 'permission',
};

/**
 * How a shortcut (or a button elsewhere) reaches a control that owns its own open state: the
 * request bumps a counter, and the control, which registered while mounted, opens when it sees it.
 * `has` says whether a control is on screen, so a caller can say "not here" instead of doing nothing.
 */
class ShortcutBus {
  private requests = $state<Record<Openable, number>>({ palette: 0, model: 0, permission: 0 });
  private mounted = $state<Record<Openable, number>>({ palette: 0, model: 0, permission: 0 });

  has(kind: Openable): boolean {
    return this.mounted[kind] > 0;
  }

  /** The number of requests so far; a control compares it with the last one it handled. */
  count(kind: Openable): number {
    return this.requests[kind];
  }

  /** Ask the control to open. False when none is mounted. */
  request(kind: Openable): boolean {
    if (!this.has(kind)) return false;
    this.requests[kind] += 1;
    return true;
  }

  register(kind: Openable): () => void {
    // `+=` reads the count it writes: left tracked, the effect that registers would re-run on its own write.
    untrack(() => (this.mounted[kind] += 1));
    return () => untrack(() => (this.mounted[kind] -= 1));
  }

  /** The page handlers that carry out an action, the newest last. A counter says whether one is there. */
  private runners: Array<(action: ShortcutAction) => void> = [];
  private runnerCount = $state(0);

  /** Make `run` the page's way of carrying out an action; the returned function takes it back. */
  setRunner(run: (action: ShortcutAction) => void): () => void {
    untrack(() => {
      this.runners.push(run);
      this.runnerCount = this.runners.length;
    });
    return () =>
      untrack(() => {
        this.runners = this.runners.filter((r) => r !== run);
        this.runnerCount = this.runners.length;
      });
  }

  /** Whether `perform(action)` would do something here: a page handler, and the control the action opens. */
  canPerform(action: ShortcutAction): boolean {
    if (this.runnerCount === 0) return false;
    const opens = OPENS[action];
    return !opens || this.has(opens);
  }

  /** Do what the shortcut for `action` does. False when this page has no handler for it. */
  perform(action: ShortcutAction): boolean {
    const run = this.runners.at(-1);
    if (!run) return false;
    run(action);
    return true;
  }
}

export const shortcutBus = new ShortcutBus();

/**
 * Call once while a component initialises: while it is mounted, `run` is how this page carries out
 * a shortcut action, for the keys and for the composer's `/` commands alike.
 */
export function useShortcutRunner(run: (action: ShortcutAction) => void): void {
  $effect(() => shortcutBus.setRunner(run));
}

/**
 * Call once while a component initialises: it counts as the `kind` control while mounted, and
 * `onRequest` runs each time someone asks for it. Requests made before it mounted are not replayed.
 */
export function useShortcutRequests(kind: Openable, onRequest: () => void): void {
  let handled = untrack(() => shortcutBus.count(kind));
  $effect(() => shortcutBus.register(kind));
  $effect(() => {
    const n = shortcutBus.count(kind);
    if (n === handled) return;
    handled = n;
    untrack(onRequest);
  });
}
