/**
 * Singleton terminal output event bus — survives Vite HMR without duplicate listeners.
 *
 * Output for a process nobody has subscribed to yet is held, bounded, and replayed in order
 * to the first handler that subscribes. A shell's first output (its first prompt, the `133;`
 * markers) can be emitted before the caller that created it has its handler in place. On
 * Windows that output used to open with ConPTY's cursor query, and a dropped query was a dead
 * tab (QA-309); the Rust reader answers that query itself now and keeps it out of the stream
 * (QA-321).
 */

import { isTauriEnvironment } from '$lib/utils/tauri';
import type { TerminalOutput } from '../types';

type OutputHandler = (output: TerminalOutput) => void;

/** What the bus keeps for output nobody has asked for yet. */
export const EARLY_OUTPUT_LIMITS = {
  /** Characters held per process. Later output is dropped (the start of a stream matters most). */
  maxCharsPerProcess: 128 * 1024,
  /** Processes held at once. The oldest go first. */
  maxProcesses: 16,
  /** How long output waits for a subscriber. */
  ttlMs: 30_000,
  /** Processes remembered as released, so their last events are not held. */
  maxReleased: 256,
} as const;

interface EarlyOutput {
  chunks: TerminalOutput[];
  chars: number;
  /** When the first chunk arrived; the TTL runs from here, not from the latest chunk. */
  since: number;
  overflowed: boolean;
}

interface TerminalOutputBusGlobal {
  // A process can have more than one subscriber (e.g. the xterm view and a
  // history/onData tracker). A Set per processId avoids the previous bug where
  // a second subscribe() silently replaced the first handler.
  callbacks?: Map<string, Set<OutputHandler>>;
  /** Output held for processes with no handler yet, oldest process first. */
  early?: Map<string, EarlyOutput>;
  /** Processes that had a handler and let go of it: nobody wants their output. */
  released?: Set<string>;
  sweepTimer?: ReturnType<typeof setTimeout>;
  unsubscribe?: () => void;
  setupPromise?: Promise<void>;
}

const GLOBAL_KEY = '__portal_terminal_output_bus__';

function getGlobal(): TerminalOutputBusGlobal {
  const g = globalThis as unknown as Record<string, TerminalOutputBusGlobal | undefined>;
  if (!g[GLOBAL_KEY]) {
    g[GLOBAL_KEY] = {};
  }
  return g[GLOBAL_KEY]!;
}

function getCallbacks(): Map<string, Set<OutputHandler>> {
  const global = getGlobal();
  if (!global.callbacks) {
    global.callbacks = new Map();
  }
  return global.callbacks;
}

function getEarly(): Map<string, EarlyOutput> {
  const global = getGlobal();
  if (!global.early) {
    global.early = new Map();
  }
  return global.early;
}

function getReleased(): Set<string> {
  const global = getGlobal();
  if (!global.released) {
    global.released = new Set();
  }
  return global.released;
}

/** Drop held output nobody came for. Entries are in arrival order, so the first fresh one ends it. */
function sweepEarly(now: number): void {
  const early = getEarly();
  for (const [processId, held] of early) {
    if (now - held.since <= EARLY_OUTPUT_LIMITS.ttlMs) break;
    early.delete(processId);
  }
}

/** Frees held output once its TTL passes even when no further event arrives to trigger a sweep. */
function armSweep(): void {
  const global = getGlobal();
  if (global.sweepTimer) return;
  const oldest = getEarly().values().next().value;
  if (!oldest) return;
  const wait = Math.max(0, oldest.since + EARLY_OUTPUT_LIMITS.ttlMs - Date.now()) + 1;
  global.sweepTimer = setTimeout(() => {
    global.sweepTimer = undefined;
    sweepEarly(Date.now());
    armSweep();
  }, wait);
}

function holdEarly(output: TerminalOutput): void {
  const processId = output.process_id;
  if (!processId || getReleased().has(processId)) return;

  const now = Date.now();
  sweepEarly(now);
  const early = getEarly();
  let held = early.get(processId);
  if (!held) {
    held = { chunks: [], chars: 0, since: now, overflowed: false };
    early.set(processId, held);
    while (early.size > EARLY_OUTPUT_LIMITS.maxProcesses) {
      const oldest = early.keys().next().value;
      if (oldest === undefined) break;
      early.delete(oldest);
    }
  }

  // The exit marker is always kept: it is one short event, and without it a subscriber
  // that comes late never learns the process ended. Everything else stops at the first
  // chunk that does not fit, so what is replayed is the unbroken start of the stream.
  const isExit = output.output_type === 'exit';
  if (
    !isExit &&
    (held.overflowed || held.chars + output.content.length > EARLY_OUTPUT_LIMITS.maxCharsPerProcess)
  ) {
    if (!held.overflowed) {
      held.overflowed = true;
      console.warn(
        `Terminal output for ${processId} passed ${EARLY_OUTPUT_LIMITS.maxCharsPerProcess} characters before anything subscribed; later output is dropped`
      );
    }
    return;
  }
  held.chunks.push(output);
  held.chars += output.content.length;
  armSweep();
}

/** Hand what was held for `processId` to its first handler, in the order it arrived. */
function replayEarly(processId: string, handler: OutputHandler): void {
  const early = getEarly();
  const held = early.get(processId);
  if (!held) return;
  // Gone before the first chunk is handed over: nothing can be replayed twice.
  early.delete(processId);
  for (const output of held.chunks) {
    try {
      handler(output);
    } catch (error) {
      console.error('Terminal output handler failed on held output', error);
    }
  }
}

function emit(output: TerminalOutput): void {
  const handlers = getCallbacks().get(output.process_id);
  if (!handlers) {
    holdEarly(output);
    return;
  }
  // One handler throwing must not keep the process's other subscribers from this chunk.
  for (const handler of handlers) {
    try {
      handler(output);
    } catch (error) {
      console.error('Terminal output handler failed', error);
    }
  }
}

function normalizeOutput(raw: TerminalOutput & { processId?: string }): TerminalOutput {
  return {
    ...raw,
    process_id: raw.process_id ?? raw.processId ?? '',
    output_type: raw.output_type ?? (raw as { outputType?: string }).outputType ?? 'stdout',
    content: raw.content ?? '',
    timestamp: raw.timestamp ?? new Date().toISOString(),
  };
}

async function ensureListener(): Promise<void> {
  const global = getGlobal();
  if (!global.setupPromise) {
    const setup = (async () => {
      if (!isTauriEnvironment()) return;

      global.unsubscribe?.();
      global.unsubscribe = undefined;

      const { listen } = await import('@tauri-apps/api/event');
      global.unsubscribe = await listen<TerminalOutput>('terminal-output', (event) => {
        emit(normalizeOutput(event.payload as TerminalOutput & { processId?: string }));
      });
    })();
    global.setupPromise = setup;
    // A failed registration is not kept: the next caller tries again rather than
    // awaiting the same rejection for the life of the page.
    setup.catch(() => {
      if (global.setupPromise === setup) global.setupPromise = undefined;
    });
  }
  await global.setupPromise;
}

export async function subscribeTerminalOutput(
  processId: string,
  handler: OutputHandler
): Promise<() => void> {
  await ensureListener();
  const callbacks = getCallbacks();
  let handlers = callbacks.get(processId);
  const isFirst = !handlers;
  if (!handlers) {
    handlers = new Set();
    callbacks.set(processId, handlers);
  }
  handlers.add(handler);
  getReleased().delete(processId);
  // Registered above, replayed here, with nothing awaited in between: live output cannot
  // overtake what was held.
  if (isFirst) replayEarly(processId, handler);

  return () => {
    const set = getCallbacks().get(processId);
    if (!set) return;
    set.delete(handler);
    if (set.size > 0) return;
    getCallbacks().delete(processId);
    const released = getReleased();
    released.add(processId);
    if (released.size > EARLY_OUTPUT_LIMITS.maxReleased) {
      const oldest = released.values().next().value;
      if (oldest !== undefined) released.delete(oldest);
    }
  };
}

export function dispatchTerminalOutput(output: TerminalOutput): void {
  emit(output);
}

/**
 * Resolves once the Tauri `terminal-output` listener is registered. Await it before
 * starting a process: Tauri does not queue events for a listener that is not there yet.
 */
export async function ensureTerminalOutputListener(): Promise<void> {
  await ensureListener();
}

/** Tear down the global Tauri listener and clear all subscribers. */
export function disposeTerminalOutputBus(): void {
  const global = getGlobal();
  global.unsubscribe?.();
  global.unsubscribe = undefined;
  global.setupPromise = undefined;
  global.callbacks?.clear();
  global.early?.clear();
  global.released?.clear();
  if (global.sweepTimer) clearTimeout(global.sweepTimer);
  global.sweepTimer = undefined;
}

// Drop the singleton listener on HMR so reloads don't stack duplicate listeners.
if (import.meta.hot) {
  import.meta.hot.dispose(() => disposeTerminalOutputBus());
}
