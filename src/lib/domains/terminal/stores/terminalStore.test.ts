import { beforeEach, describe, expect, it, vi } from 'vitest';

const { dropTab } = vi.hoisted(() => ({
  dropTab: vi.fn((_tabId: string) => Promise.resolve()),
}));

// What closing a tab also does outside the store; its own tests cover them.
vi.mock('../services/terminalService', () => ({
  TerminalService: { killProcess: vi.fn(() => Promise.resolve()) },
}));
vi.mock('./sessionStore', () => ({
  sessionStore: { deleteSession: vi.fn(() => Promise.resolve()) },
}));
vi.mock('./commandHistoryStore', () => ({ commandHistoryStore: { dropTab } }));

import { get } from 'svelte/store';
import { terminalActions, terminalStore } from './terminalStore';

/** A tab with its process, the way ProjectTerminal and the workspace open one. */
function open(title: string, resource?: { name: string; id: string }) {
  return terminalActions.createTabWithProcess({
    title,
    workingDirectory: 'D:/x',
    shell: 'powershell.exe',
    resourceName: resource?.name,
    resourceId: resource?.id,
  });
}

describe('terminalActions.closeTabsForResource (QA-208)', () => {
  beforeEach(() => {
    terminalActions.clearAll();
    dropTab.mockClear();
  });

  it('closes a deleted project tabs and their processes, and nothing else', () => {
    const gone = open('Gone Terminal 1', { name: 'project', id: '7' });
    const goneToo = open('Gone Terminal 2', { name: 'project', id: '7' });
    const other = open('Other Terminal 1', { name: 'project', id: '8' });
    const global = open('Terminal 1');

    terminalActions.closeTabsForResource('project', '7');

    const state = get(terminalStore);
    expect(state.tabs.map((t) => t.id).sort()).toEqual([other, global].sort());
    expect(state.processes.map((p) => p.tabId).sort()).toEqual([other, global].sort());
    // The history of each closed tab is dropped, as the close button does.
    expect(dropTab.mock.calls.map(([id]) => id).sort()).toEqual([gone, goneToo].sort());
  });

  it('leaves the state alone when the resource has no tabs', () => {
    open('Terminal 1');
    const before = get(terminalStore).tabs.length;

    terminalActions.closeTabsForResource('project', '404');

    expect(get(terminalStore).tabs).toHaveLength(before);
  });
});
