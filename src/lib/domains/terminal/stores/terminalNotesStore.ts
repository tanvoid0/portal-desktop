import { writable } from 'svelte/store';
import { invoke } from '$lib/backend';

type NotesByTabId = Record<string, string>;

function createTerminalNotesStore() {
  const { subscribe, update } = writable<NotesByTabId>({});

  let cache: NotesByTabId = {};
  const loadedTabs = new Set<string>();

  // Keep a local cache for synchronous get.
  subscribe((value) => {
    cache = value;
  });

  return {
    subscribe,

    getNote: (tabId: string): string => cache[tabId] ?? '',

    loadNote: async (tabId: string): Promise<void> => {
      if (loadedTabs.has(tabId)) return;
      try {
        const markdown = await invoke<string>('load_terminal_note', { tabId });

        update((state) => ({
          ...state,
          [tabId]: markdown || '',
        }));
      } catch {
        // If no row exists yet, treat as empty note.
        update((state) => ({
          ...state,
          [tabId]: '',
        }));
      } finally {
        loadedTabs.add(tabId);
      }
    },

    saveNote: async (tabId: string, markdown: string): Promise<void> => {
      // Always upsert local cache first for instant UI response.
      update((state) => ({
        ...state,
        [tabId]: markdown,
      }));

      try {
        await invoke('save_terminal_note', { tabId, markdown });
        loadedTabs.add(tabId);
      } catch {
        // Keep local cache; user can retry on next input.
        update((state) => ({
          ...state,
          [tabId]: state[tabId] ?? markdown,
        }));
      }
    },
  };
}

export const terminalNotesStore = createTerminalNotesStore();
