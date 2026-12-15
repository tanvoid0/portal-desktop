import { getErrorMessage } from '$lib/utils/errorMessage';

/** What the backend says when input is sent to a shell that is no longer there. */
const SHELL_GONE = /no stdin handle|process not found/i;

/**
 * What to tell the user who types a command into a tab whose shell has already exited. The
 * command is not sent or listed anywhere (QA-318): the backend dropped the shell's stdin when it
 * ended, so it could only be recorded as running and never finish. Goes into a toast's description.
 */
export function describeExitedShell(exitCode?: number | null): string {
  const code = exitCode == null ? '' : ` (exit code ${exitCode})`;
  return `The shell in this tab has exited${code}, so the command was not run. Open a new tab to keep working.`;
}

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
