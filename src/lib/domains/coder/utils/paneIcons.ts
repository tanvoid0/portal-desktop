import PlusMinus from '~icons/fa6-solid/plus-minus';
import Globe from '~icons/fa6-solid/globe';
import Folder from '~icons/fa6-solid/folder';
import FileLines from '~icons/fa6-solid/file-lines';
import Terminal from '~icons/fa6-solid/terminal';
import Robot from '~icons/fa6-solid/robot';
import Message from '~icons/fa6-solid/message';
import type { WorkspacePanel } from '../state/coderWorkspaceStore.svelte.js';
import type { OptionIcon } from './optionIcons.js';
import type { PaneId } from './panes.js';

/** The mark of a pane in the picker. */
export const PANE_ICONS: Record<PaneId, OptionIcon> = {
  changes: PlusMinus,
  browser: Globe,
  files: Folder,
  terminal: Terminal,
};

/** The mark of an open tab: what its panel shows. */
export const PANEL_ICONS: Record<WorkspacePanel, OptionIcon> = {
  chat: Message,
  'git-changes': PlusMinus,
  changes: Robot,
  browser: Globe,
  files: Folder,
  file: FileLines,
  terminal: Terminal,
};
