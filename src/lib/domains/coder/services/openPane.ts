import { toast } from '$lib/utils/toast';
import type { CoderWorkspaceStore } from '../state/coderWorkspaceStore.svelte.js';
import { coderTerminalStore } from '../state/coderTerminalStore.svelte.js';
import { isPaneActive, paneBlockedReason, type PaneId, type PaneTarget } from '../utils/panes.js';

/**
 * Show a pane in the workspace panel. With `toggle`, a pane that is already showing closes instead
 * and the chat takes the room back, which is what its shortcut does; a click only ever opens.
 * False when the pane cannot open yet: the reason is said in a toast, not swallowed.
 */
export function openPane(
  store: CoderWorkspaceStore,
  id: PaneId,
  target: PaneTarget,
  options: { toggle?: boolean } = {}
): boolean {
  if (options.toggle && isPaneActive(id, store.activePanel)) {
    store.openChat();
    return true;
  }
  const blocked = paneBlockedReason(id, target);
  if (blocked) {
    toast.info(blocked);
    return false;
  }
  switch (id) {
    case 'changes':
      store.openGitChanges();
      return true;
    case 'browser':
      store.openBrowser();
      return true;
    case 'files':
      store.openFiles();
      return true;
    case 'terminal': {
      // paneBlockedReason has said a session is there; the check narrows the type for the call.
      if (!target.threadId) return false;
      const tab = coderTerminalStore.ensureDefault(target.threadId, target.workspaceRoot);
      store.openTerminal(target.threadId, tab.id, tab.label);
      return true;
    }
  }
}
