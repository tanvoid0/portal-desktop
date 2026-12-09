import { goto } from '$app/navigation';
import { agentTabPath } from '$lib/config/agents-tabs';
import { agentRuns } from '../state/agentRuns.svelte.js';

export interface OpenAgentsSessionOptions {
  cwd: string;
  prompt?: string;
  taskId?: string;
  /** The model the launcher starts on; absent = the backend's default. */
  model?: string;
}

/**
 * Hand off to the Agents workspace: stash cwd/prompt/task into the shared
 * `pendingLaunch` slot `AgentsWorkspace` consumes on mount, then navigate.
 * The shared entry point behind every "Run agent here" action — sibling to
 * coder's `openCoderSession`.
 */
export function openAgentsSession(opts: OpenAgentsSessionOptions, backendId?: string): void {
  agentRuns.pendingLaunch = opts;
  void goto(agentTabPath(backendId));
}

/** Jumps straight to an existing session; the page finds its provider from the thread list. */
export function openAgentsSessionById(id: string): void {
  void goto(`/ai/coder?session=${encodeURIComponent(id)}`);
}
