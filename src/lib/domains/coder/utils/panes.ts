import type { WorkspacePanel } from '../state/coderWorkspaceStore.svelte.js';
import type { ShortcutAction } from './coderShortcuts.js';

/** The four panes the workspace picker offers, in the order Claude Code lists them. */
export type PaneId = 'changes' | 'browser' | 'files' | 'terminal';

export interface PaneDef {
  id: PaneId;
  label: string;
  /** The coder shortcut that opens (and closes) it. */
  shortcut: ShortcutAction;
}

export const PANES: readonly PaneDef[] = [
  { id: 'changes', label: 'Changes', shortcut: 'paneChanges' },
  { id: 'browser', label: 'Browser', shortcut: 'paneBrowser' },
  { id: 'files', label: 'Files', shortcut: 'paneFiles' },
  { id: 'terminal', label: 'Terminal', shortcut: 'paneTerminal' },
];

/** What a pane opens on: the session and the folder it runs in. Either can be missing. */
export interface PaneTarget {
  threadId: string | null;
  workspaceRoot: string;
}

/** The pane a shortcut action opens, or null when the action is not a pane's. */
export function paneForAction(action: ShortcutAction): PaneId | null {
  return PANES.find((p) => p.shortcut === action)?.id ?? null;
}

/** Why a pane cannot open yet, in words for a tooltip, or null when it can. */
export function paneBlockedReason(id: PaneId, target: PaneTarget): string | null {
  if (id === 'browser') return null;
  if (!target.workspaceRoot.trim()) return 'Pick a project first.';
  if (id === 'terminal' && !target.threadId) return 'Start a session first.';
  return null;
}

/** The workspace panel a pane shows: Changes is the Git view, the agent's own list is another row. */
export function panelOfPane(id: PaneId): WorkspacePanel {
  return id === 'changes' ? 'git-changes' : id;
}

/** Whether `panel` is the one `id` shows. */
export function isPaneActive(id: PaneId, panel: WorkspacePanel): boolean {
  return panel === panelOfPane(id);
}
