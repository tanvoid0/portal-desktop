/**
 * Puts failures on screen, so a button whose handler rejects does not look like it
 * did nothing. Display only: the app log gets these through
 * `domains/logs/services/logForwarder` and the shared logger.
 */
import { goto } from '$app/navigation';
import { get } from 'svelte/store';
import { toastStore } from '$lib/domains/shared/stores/toastStore';
import { getErrorMessage } from './errorMessage';
import { toast } from './toast';

const UNHANDLED = 'Something went wrong in Portal';
let installed = false;

const textOf = (error: unknown) => getErrorMessage(error, String(error));

/** A failure already on screen is not stacked again; once dismissed, it shows next time. */
const showing = (title: string, description: string) =>
  get(toastStore).toasts.some((t) => t.title === title && t.description === description);

/** An error nobody handled: a fault in Portal rather than something the user did. */
export function reportFailure(error: unknown): void {
  const message = textOf(error);
  // A browser notice raised as an error event, not a failure.
  if (message.startsWith('ResizeObserver loop') || showing(UNHANDLED, message)) return;
  toast.error(UNHANDLED, {
    description: message,
    action: { label: 'View logs', onClick: () => void goto('/logs') },
  });
}

/** For a `.catch` the screen can carry on from: says what failed, then returns `fallback`. */
export function warnAndUse<T>(what: string, fallback: T): (error: unknown) => T {
  return (error) => {
    const message = textOf(error);
    if (!showing(what, message)) toast.warning(what, message);
    return fallback;
  };
}

export function installFailureToasts(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', (e) => reportFailure(e.error ?? e.message));
  window.addEventListener('unhandledrejection', (e) => reportFailure(e.reason));
}
