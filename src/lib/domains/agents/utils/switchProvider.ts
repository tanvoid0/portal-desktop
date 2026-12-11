import { isHiddenBackend, type ProviderOption } from '$lib/config/agents-tabs';
import type { BackendInfo } from '../generated/BackendInfo';
import type { ThreadView } from '$lib/domains/threads/utils/reducer';

/**
 * The backends an open thread on `current` can move to, with `current` itself (the picker names
 * the open one among them). Only an installed, offered backend is a target.
 */
export function switchTargets(backends: readonly BackendInfo[], current: string): ProviderOption[] {
  return backends
    .filter((b) => b.id === current || (b.available && !isHiddenBackend(b.id)))
    .map((b) => ({ id: b.id, label: b.display_name }));
}

/** Whether `targets` (from `switchTargets`) holds a backend other than `current`. */
export function offersSwitch(targets: readonly ProviderOption[], current: string): boolean {
  return targets.some((t) => t.id !== current);
}

/**
 * The thread is between turns with nothing waiting on an answer: the only state the hub lets a
 * provider switch happen in (`at_rest` in threads/types.rs).
 */
export function canSwitchProvider(
  thread: Pick<ThreadView, 'status' | 'approvals' | 'hostRequests'> | null
): boolean {
  return (
    !!thread &&
    thread.status !== 'running' &&
    thread.status !== 'waiting' &&
    thread.approvals.length === 0 &&
    thread.hostRequests.length === 0
  );
}

/** What the user calls that backend: its display name, the id where the list does not have it. */
export function providerLabel(backends: readonly BackendInfo[], id: string): string {
  return backends.find((b) => b.id === id)?.display_name || id;
}

/** The confirmation's body: what carries over, and what does not. */
export function switchConfirmMessage(label: string): string {
  return `Continue this conversation on ${label}? ${label} gets the earlier conversation as text, not the tool state or reasoning.`;
}
