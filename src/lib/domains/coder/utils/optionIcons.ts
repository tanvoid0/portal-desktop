import type { Component } from 'svelte';
import Shield from '~icons/fa6-solid/shield';
import FilePen from '~icons/fa6-solid/pen-to-square';
import ListCheck from '~icons/fa6-solid/list-check';
import Bolt from '~icons/fa6-solid/bolt';
import List from '~icons/fa6-solid/list';
import Filter from '~icons/fa6-solid/filter';
import Leaf from '~icons/fa6-solid/leaf';
import Wand from '~icons/fa6-solid/wand-magic-sparkles';
import Bug from '~icons/fa6-solid/bug';
import Branch from '~icons/fa6-solid/code-branch';
import Question from '~icons/fa6-solid/circle-question';
import type { CoderAgentMode } from '../types.js';
import type { FeedVerbosity } from './feedBlocks.js';

/** An icon the chip menus can draw (what `~icons` gives). */
export type OptionIcon = Component<{ class?: string }>;

/** A permission mode's mark: what it lets the agent do without asking. */
export function permissionModeIcon(id: string, auto = false): OptionIcon {
  if (id === 'plan') return ListCheck;
  if (id === 'acceptEdits') return FilePen;
  return auto ? Bolt : Shield;
}

export const FEED_VERBOSITY_ICONS: Record<FeedVerbosity, OptionIcon> = {
  all: List,
  'hide-successful': Filter,
  zen: Leaf,
};

export const AGENT_MODE_ICONS: Record<CoderAgentMode, OptionIcon> = {
  plan: ListCheck,
  debug: Bug,
  multitask: Branch,
  ask: Question,
  auto: Wand,
};
