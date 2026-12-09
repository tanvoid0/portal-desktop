import { getErrorMessage } from '$lib/utils/errorMessage';

/** What the backend says when input is sent to a shell that is no longer there. */
const SHELL_GONE = /no stdin handle|process not found/i;

/**
 * The reason a send to a shell failed, in words that say what to do. The backend's own message
 * stays in it: it is what to quote when something else is wrong. Goes into a toast's description.
 */
export function describeSendFailure(error: unknown): string {
  const reason = getErrorMessage(error, 'Unknown error');
  return SHELL_GONE.test(reason)
    ? `The shell in this tab has ended — open a new tab. (${reason})`
    : reason;
}
