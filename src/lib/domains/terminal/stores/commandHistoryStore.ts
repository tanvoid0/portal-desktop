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
import { normalizeCommandHistory, toCommandHistoryWire } from '../utils/normalizeCommandHistory';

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
}

const initialState: CommandHistoryState = {
  entries: {},
  maxEntries: 100,
  searchQuery: '',
  filteredEntries: {},
};

/** A change is written at most this long after the first unsaved one. */
export const SAVE_DELAY_MS = 1000;
/** A broken backend fails every save; the user is told once per kind in this window, the log gets every one. */
export const FAILURE_TOAST_COOLDOWN_MS = 60_000;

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
  const saves = new Map<string, Promise<void>>();
  const lastFailureToast = new Map<string, number>();

  function reportFailure(what: 'save' | 'load', error: unknown) {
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

  /** Never rejects: a failed save is reported, not thrown into whatever scheduled it. */
  async function writeToBackend(tabId: string): Promise<void> {
    // Saving replaces the tab's stored history, so what is stored has to be read first or
    // it would be overwritten by this session's commands alone.
    if (!(await loadFromBackend(tabId))) {
      log.warn(`Not saving command history for tab ${tabId}: its stored history could not be read`);
      return;
    }
    try {
      const entries = get(store).entries[tabId] ?? [];
      await invokeClient.request('save_command_history', {
        data: { tabId, entries: entries.map((entry) => toCommandHistoryWire(entry, tabId)) },
      });
    } catch (error) {
      reportFailure('save', error);
    }
  }

  function loadFromBackend(tabId: string): Promise<boolean> {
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

  function saveToBackend(tabId: string): Promise<void> {
    const save = (saves.get(tabId) ?? Promise.resolve()).then(() => writeToBackend(tabId));
    saves.set(tabId, save);
    return save;
  }

  /** Sends the unsaved tabs now: one, or all of them. */
  async function flush(tabId?: string): Promise<void> {
    const tabs = tabId ? (dirty.has(tabId) ? [tabId] : []) : [...dirty];
    tabs.forEach((tab) => dirty.delete(tab));
    if (dirty.size === 0 && saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    await Promise.all(tabs.map(saveToBackend));
  }

  function scheduleSave(tabId: string) {
    dirty.add(tabId);
    if (!unloadHooked && typeof window !== 'undefined') {
      unloadHooked = true;
      // A reload or close must not lose what the timer has not sent yet.
      const flushAll = () => void flush();
      window.addEventListener('pagehide', flushAll);
      window.addEventListener('beforeunload', flushAll);
    }
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flush();
    }, SAVE_DELAY_MS);
  }

  /** A tab's history was emptied on purpose: stored rows must not be read back in. */
  function forgetStored(tabId: string) {
    loads.set(tabId, Promise.resolve(true));
  }

  function addEntry(
    tabId: string,
    entry: Omit<CommandHistoryEntry, 'id' | 'timestamp' | 'tabId'>
  ): string {
    const id = generateId();
    update((state) => {
      const newEntry: CommandHistoryEntry = {
        ...entry,
        id,
        tabId,
        timestamp: new Date(),
        output: cleanTerminalOutput(entry.output), // Clean the output before storing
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

    getEntry: (tabId: string, id: string): CommandHistoryEntry | undefined => {
      return (get(store).entries[tabId] || []).find((e) => e.id === id);
    },

    updateEntry,

    /**
     * A command ended. Completes the entry added when it was submitted (oldest first, they run
     * in order) or, for a command typed straight into the terminal, adds one.
     */
    recordCompleted: (tabId: string, result: CommandResult) => {
      const command = result.command.trim();
      if (!command) return; // the shell did not say which command ended
      const tabEntries = get(store).entries[tabId] || [];
      let pending: CommandHistoryEntry | undefined;
      for (let i = tabEntries.length - 1; i >= 0; i--) {
        if (tabEntries[i].running && tabEntries[i].command.trim() === command) {
          pending = tabEntries[i];
          break;
        }
      }
      if (pending) {
        updateEntry(tabId, pending.id, {
          output: cleanTerminalOutput(result.output),
          exitCode: result.exitCode,
          duration: result.duration,
          running: false,
        });
      } else {
        addEntry(tabId, {
          command: result.command,
          output: result.output,
          exitCode: result.exitCode,
          duration: result.duration,
          intercepted: false,
        });
      }
    },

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
