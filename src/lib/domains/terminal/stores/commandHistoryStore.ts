import { generateId } from '$lib/domains/shared/utils';
/**
 * Command History Store
 * Manages command history with input/output tracking, and keeps it in the backend
 * (`save_command_history` / `load_command_history`) so it survives a reload.
 *
 * Reads (`getTabHistory`, ...) never touch the writable's `update()`: that notifies every
 * subscriber, and a subscriber that assigns `$state` (CommandHistory.svelte) throws
 * `state_unsafe_mutation` when the read happens inside a `$derived`.
 */

import { get, writable } from 'svelte/store';
import { createLogger } from '$lib/domains/shared/services/logger';
import { getErrorMessage } from '$lib/utils/errorMessage';
import { invokeClient } from '$lib/utils/invokeClient';
import { toast } from '$lib/utils/toast';
import { cleanTerminalOutput } from '../utils/textUtils';
import {
  capOutput,
  normalizeCommandHistory,
  toCommandHistoryWire,
} from '../utils/normalizeCommandHistory';

/**
 * How a command that has no exit code came to end, when this run knows: its shell process ended
 * (exited or was killed) before reporting it, or the shell reported the end without a code.
 */
export type CommandEndedBy = 'process-exit' | 'shell-report';

export interface CommandHistoryEntry {
  id: string;
  tabId: string;
  timestamp: Date;
  command: string;
  output: string;
  exitCode?: number;
  duration?: number;
  intercepted?: boolean;
  /** Submitted from the command bar and not yet reported finished. Memory only, never stored. */
  running?: boolean;
  /** Why there is no exit code. Memory only, never stored: a row read back from storage has none. */
  endedBy?: CommandEndedBy;
  /** The shell process it was sent to; only that shell can report it finished. Memory only, never stored. */
  processId?: string;
}

export interface CommandHistoryState {
  entries: Record<string, CommandHistoryEntry[]>; // tabId -> entries
  maxEntries: number;
  searchQuery: string;
  filteredEntries: Record<string, CommandHistoryEntry[]>; // tabId -> filtered entries
}

/** What the shell reported for a command that has ended. */
export interface CommandResult {
  command: string;
  output: string;
  exitCode?: number;
  duration?: number;
  /** The shell process that ran it, when known: it only completes rows sent to that process. */
  processId?: string;
}

const initialState: CommandHistoryState = {
  entries: {},
  maxEntries: 100,
  searchQuery: '',
  filteredEntries: {},
};

/** A change is written at most this long after the first unsaved one. */
export const SAVE_DELAY_MS = 1000;
/** A failed save is tried again after this, then twice as long each time. */
export const SAVE_RETRY_DELAY_MS = 2000;
/** Retries after a failed save; after these the tab waits for its next change. */
export const MAX_SAVE_RETRIES = 5;
/** A broken backend fails every save; the user is told once per kind in this window, the log gets every one. */
export const FAILURE_TOAST_COOLDOWN_MS = 60_000;
/** A command submitted this long ago and still not reported finished never will be. */
export const STALE_RUNNING_MS = 10 * 60_000;

const log = createLogger('CommandHistory');

/** Entries already in memory win; stored ones fill in what is missing. Newest first. */
function mergeHistory(
  current: CommandHistoryEntry[],
  stored: CommandHistoryEntry[],
  max: number
): CommandHistoryEntry[] {
  const known = new Set(current.map((entry) => entry.id));
  return [...current, ...stored.filter((entry) => !known.has(entry.id))]
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
    .slice(0, max);
}

function createCommandHistoryStore() {
  const store = writable<CommandHistoryState>(initialState);
  const { subscribe, update } = store;

  /** Tabs with changes not yet sent to the backend. */
  const dirty = new Set<string>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;
  let unloadHooked = false;
  /** tabId -> the load of its stored history; true once it is in memory. Failed loads are dropped to retry. */
  const loads = new Map<string, Promise<boolean>>();
  /** tabId -> the last save, so two saves of one tab never overlap (each replaces the whole tab). */
  const saves = new Map<string, Promise<unknown>>();
  /** tabId -> failed saves since its last change or success. */
  const retries = new Map<string, number>();
  /** tabId -> bumped when its history is emptied, so a load already under way cannot bring the rows back. */
  const epochs = new Map<string, number>();
  /** Tabs that were closed: their ids are never reused, so nothing more is kept or stored for them. */
  const dropped = new Set<string>();
  const lastFailureToast = new Map<string, number>();

  function reportFailure(what: 'save' | 'load' | 'delete', error: unknown) {
    log.error(`Failed to ${what} command history`, { error });
    const now = Date.now();
    if (now - (lastFailureToast.get(what) ?? -Infinity) < FAILURE_TOAST_COOLDOWN_MS) return;
    lastFailureToast.set(what, now);
    toast.error(
      `Could not ${what} the terminal command history`,
      getErrorMessage(error, 'Unknown error')
    );
  }

  async function readFromBackend(tabId: string): Promise<boolean> {
    const epoch = epochs.get(tabId) ?? 0;
    try {
      const raw = await invokeClient.request<unknown>('load_command_history', {
        data: { tabId },
      });
      const stored = normalizeCommandHistory(raw, tabId);
      if (Array.isArray(raw) && raw.length !== stored.length) {
        log.warn(
          `Skipped ${raw.length - stored.length} unreadable command history rows for tab ${tabId}`
        );
      }
      // Cleared (or the tab closed) while this was under way: the rows are gone on purpose.
      if ((epochs.get(tabId) ?? 0) !== epoch) return true;
      update((state) => ({
        ...state,
        entries: {
          ...state.entries,
          [tabId]: mergeHistory(state.entries[tabId] ?? [], stored, state.maxEntries),
        },
      }));
      return true;
    } catch (error) {
      reportFailure('load', error);
      return false;
    }
  }

  /** true when the tab's history is stored (or there is nothing to store); false when it is not. */
  async function writeToBackend(tabId: string): Promise<boolean> {
    if (dropped.has(tabId)) return true;
    // Saving replaces the tab's stored history, so what is stored has to be read first or
    // it would be overwritten by this session's commands alone.
    if (!(await loadFromBackend(tabId))) {
      log.warn(`Not saving command history for tab ${tabId}: its stored history could not be read`);
      return false;
    }
    if (dropped.has(tabId)) return true;
    try {
      const entries = get(store).entries[tabId] ?? [];
      await invokeClient.request('save_command_history', {
        data: { tabId, entries: entries.map((entry) => toCommandHistoryWire(entry, tabId)) },
      });
      return true;
    } catch (error) {
      reportFailure('save', error);
      return false;
    }
  }

  async function deleteStored(tabId: string): Promise<void> {
    try {
      await invokeClient.request('clear_command_history', { data: { tabId } });
    } catch (error) {
      reportFailure('delete', error);
    }
  }

  function loadFromBackend(tabId: string): Promise<boolean> {
    if (dropped.has(tabId)) return Promise.resolve(true);
    let load = loads.get(tabId);
    if (!load) {
      load = readFromBackend(tabId);
      loads.set(tabId, load);
      const started = load;
      void started.then((ok) => {
        if (!ok && loads.get(tabId) === started) loads.delete(tabId);
      });
    }
    return load;
  }

  /** Never rejects. Resolves true when the tab's history is stored. */
  function saveToBackend(tabId: string): Promise<boolean> {
    const save = (saves.get(tabId) ?? Promise.resolve()).then(() => writeToBackend(tabId));
    saves.set(tabId, save);
    return save;
  }

  function armTimer(delay: number) {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flush();
    }, delay);
  }

  /** A save that failed or was skipped is tried again, later each time, a few times. */
  function scheduleRetry(tabId: string) {
    const attempt = (retries.get(tabId) ?? 0) + 1;
    if (attempt > MAX_SAVE_RETRIES) {
      log.error(
        `Giving up saving command history for tab ${tabId} after ${MAX_SAVE_RETRIES} retries; the next change tries again`
      );
      return;
    }
    retries.set(tabId, attempt);
    dirty.add(tabId);
    armTimer(SAVE_RETRY_DELAY_MS * 2 ** (attempt - 1));
  }

  /** Sends the unsaved tabs now: one, or all of them. */
  async function flush(tabId?: string): Promise<void> {
    const tabs = tabId ? (dirty.has(tabId) ? [tabId] : []) : [...dirty];
    tabs.forEach((tab) => dirty.delete(tab));
    if (dirty.size === 0 && saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    await Promise.all(
      tabs.map(async (tab) => {
        if (await saveToBackend(tab)) retries.delete(tab);
        else scheduleRetry(tab);
      })
    );
  }

  function scheduleSave(tabId: string) {
    if (dropped.has(tabId)) return;
    dirty.add(tabId);
    retries.delete(tabId); // a new change starts the retries over
    if (!unloadHooked && typeof window !== 'undefined') {
      unloadHooked = true;
      // A reload or close must not lose what the timer has not sent yet.
      const flushAll = () => void flush();
      window.addEventListener('pagehide', flushAll);
      window.addEventListener('beforeunload', flushAll);
    }
    armTimer(SAVE_DELAY_MS);
  }

  /** A tab's history was emptied on purpose: stored rows must not be read back in. */
  function forgetStored(tabId: string) {
    epochs.set(tabId, (epochs.get(tabId) ?? 0) + 1);
    loads.set(tabId, Promise.resolve(true));
  }

  function addEntry(
    tabId: string,
    entry: Omit<CommandHistoryEntry, 'id' | 'timestamp' | 'tabId'>
  ): string {
    if (dropped.has(tabId)) return '';
    const id = generateId();
    update((state) => {
      const newEntry: CommandHistoryEntry = {
        ...entry,
        id,
        tabId,
        timestamp: new Date(),
        // Cleaned, and only its tail kept: 100 entries of a build log are not worth the memory.
        output: capOutput(cleanTerminalOutput(entry.output)),
      };

      const tabEntries = state.entries[tabId] || [];
      const newTabEntries = [newEntry, ...tabEntries].slice(0, state.maxEntries);

      return {
        ...state,
        entries: {
          ...state.entries,
          [tabId]: newTabEntries,
        },
      };
    });
    scheduleSave(tabId);
    return id;
  }

  function updateEntry(tabId: string, id: string, updates: Partial<CommandHistoryEntry>) {
    if (dropped.has(tabId)) return;
    update((state) => {
      const tabEntries = state.entries[tabId] || [];
      const updatedTabEntries = tabEntries.map((entry) =>
        entry.id === id ? { ...entry, ...updates } : entry
      );

      return {
        ...state,
        entries: {
          ...state.entries,
          [tabId]: updatedTabEntries,
        },
      };
    });
    scheduleSave(tabId);
  }

  /** Takes an entry out, e.g. a command that was listed as running and could not be sent. */
  function removeEntry(tabId: string, id: string) {
    if (dropped.has(tabId)) return;
    update((state) => ({
      ...state,
      entries: {
        ...state.entries,
        [tabId]: (state.entries[tabId] ?? []).filter((entry) => entry.id !== id),
      },
    }));
    scheduleSave(tabId);
  }

  /** Entries still `running` long after they were submitted will never be reported: stop waiting for them. */
  function expireStaleRunning(tabId: string) {
    const cutoff = Date.now() - STALE_RUNNING_MS;
    const stale = (get(store).entries[tabId] ?? []).filter(
      (entry) => entry.running && entry.timestamp.getTime() < cutoff
    );
    if (stale.length === 0) return;
    // `running` is memory only, so nothing is saved for this.
    update((state) => ({
      ...state,
      entries: {
        ...state.entries,
        [tabId]: (state.entries[tabId] ?? []).map((entry) =>
          stale.includes(entry) ? { ...entry, running: false } : entry
        ),
      },
    }));
  }

  /**
   * The shell process ended (it exited or was killed): what was sent to it and never reported
   * finished will not be, so those entries stop waiting. The exit code stays unknown. Memory
   * only, so nothing is saved for this.
   */
  function settleProcess(processId: string) {
    const waiting = (entry: CommandHistoryEntry) => entry.running && entry.processId === processId;
    if (!Object.values(get(store).entries).some((entries) => entries.some(waiting))) return;
    update((state) => ({
      ...state,
      entries: Object.fromEntries(
        Object.entries(state.entries).map(([tabId, entries]) => [
          tabId,
          entries.map((entry) =>
            waiting(entry) ? { ...entry, running: false, endedBy: 'process-exit' as const } : entry
          ),
        ])
      ),
    }));
  }

  /**
   * A command ended. Completes the entry added when it was submitted, the oldest one first
   * (commands run in order), or adds one for a command typed straight into the terminal.
   *
   * The entry for the same text is preferred. With `anyPending` (the shell itself reported the
   * end, and it may word the command differently: `grep x` for `ls | grep x`, a multi-line
   * paste) the oldest submitted entry is completed otherwise, keeping the text the user sent.
   * A result that names its process leaves alone the entries sent to another one: that shell
   * is not the one that will report them (QA-337).
   * `endedBy` says what ended it, and is kept only when the result has no exit code: that is
   * what the row says about why there is none.
   * Returns the entry that was completed or added, if any.
   */
  function recordCompleted(
    tabId: string,
    result: CommandResult,
    options: { anyPending?: boolean; endedBy?: CommandEndedBy } = {}
  ): CommandHistoryEntry | undefined {
    if (dropped.has(tabId)) return undefined;
    expireStaleRunning(tabId);
    const command = result.command.trim();
    const tabEntries = get(store).entries[tabId] || [];
    let oldestPending: CommandHistoryEntry | undefined;
    let oldestSame: CommandHistoryEntry | undefined;
    for (let i = tabEntries.length - 1; i >= 0; i--) {
      const entry = tabEntries[i];
      if (!entry.running) continue;
      if (result.processId && entry.processId && entry.processId !== result.processId) continue;
      oldestPending ??= entry;
      if (entry.command.trim() === command) {
        oldestSame = entry;
        break;
      }
    }
    const target = oldestSame ?? (options.anyPending ? oldestPending : undefined);
    const endedBy = result.exitCode === undefined ? options.endedBy : undefined;

    if (target) {
      updateEntry(tabId, target.id, {
        output: capOutput(cleanTerminalOutput(result.output)),
        exitCode: result.exitCode,
        duration: result.duration,
        running: false,
        endedBy,
      });
      return get(store).entries[tabId]?.find((entry) => entry.id === target.id);
    }
    if (!command) return undefined; // the shell did not say which command ended
    const id = addEntry(tabId, {
      command: result.command,
      output: result.output,
      exitCode: result.exitCode,
      duration: result.duration,
      intercepted: false,
      endedBy,
    });
    return get(store).entries[tabId]?.find((entry) => entry.id === id);
  }

  return {
    subscribe,

    addEntry,

    clearHistory: (tabId?: string) => {
      const tabs = tabId ? [tabId] : Object.keys(get(store).entries);
      update((state) => {
        if (tabId) {
          // Clear history for specific tab
          const newEntries = { ...state.entries };
          delete newEntries[tabId];
          return {
            ...state,
            entries: newEntries,
          };
        } else {
          // Clear all history
          return {
            ...state,
            entries: {},
          };
        }
      });
      // Saving the empty list is what clears the stored copy too.
      tabs.forEach((tab) => {
        forgetStored(tab);
        scheduleSave(tab);
      });
    },

    /**
     * The tab was closed by the user (its id is never reused, so its history can never be
     * shown again): forget it in memory and delete the stored rows once any save under way is done.
     */
    dropTab: (tabId: string): Promise<void> => {
      dropped.add(tabId);
      dirty.delete(tabId);
      retries.delete(tabId);
      loads.delete(tabId);
      epochs.set(tabId, (epochs.get(tabId) ?? 0) + 1);
      if (dirty.size === 0 && saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      update((state) => {
        const entries = { ...state.entries };
        const filteredEntries = { ...state.filteredEntries };
        delete entries[tabId];
        delete filteredEntries[tabId];
        return { ...state, entries, filteredEntries };
      });
      const removal = (saves.get(tabId) ?? Promise.resolve()).then(() => deleteStored(tabId));
      saves.set(tabId, removal);
      void removal.then(() => {
        if (saves.get(tabId) === removal) saves.delete(tabId);
      });
      return removal;
    },

    getEntry: (tabId: string, id: string): CommandHistoryEntry | undefined => {
      return (get(store).entries[tabId] || []).find((e) => e.id === id);
    },

    updateEntry,

    removeEntry,

    recordCompleted,

    settleProcess,

    getTabHistory: (tabId: string): CommandHistoryEntry[] => {
      return get(store).entries[tabId] || [];
    },

    // Reactive getter for tab history
    getTabHistoryReactive: (tabId: string) => {
      return {
        subscribe: (callback: (entries: CommandHistoryEntry[]) => void) => {
          return subscribe((state) => {
            const entries = state.entries[tabId] || [];
            callback(entries);
          });
        },
      };
    },

    // Search functionality
    setSearchQuery: (query: string) => {
      update((state) => {
        const newState = { ...state, searchQuery: query };

        // Filter entries for each tab
        const filteredEntries: Record<string, CommandHistoryEntry[]> = {};
        Object.keys(state.entries).forEach((tabId) => {
          const entries = state.entries[tabId] || [];
          if (query.trim() === '') {
            filteredEntries[tabId] = entries;
          } else {
            const searchLower = query.toLowerCase();
            filteredEntries[tabId] = entries.filter(
              (entry) =>
                entry.command.toLowerCase().includes(searchLower) ||
                entry.output.toLowerCase().includes(searchLower)
            );
          }
        });

        return {
          ...newState,
          filteredEntries,
        };
      });
    },

    getFilteredHistory: (tabId: string): CommandHistoryEntry[] => {
      const state = get(store);
      return state.filteredEntries[tabId] || state.entries[tabId] || [];
    },

    // Persistence methods

    /** Writes the tab's history now (replacing the stored copy). Failures are reported, not thrown. */
    saveToBackend,

    /** Reads the tab's stored history into memory, once per tab; a failed read is tried again next call. */
    loadFromBackend,

    /** Sends unsaved changes now, e.g. when a tab closes. Without a tab: all of them. */
    flush,
  };
}

export const commandHistoryStore = createCommandHistoryStore();
