/**
 * Shells left running by an earlier page of the app (QA-311).
 *
 * A shell is started when its tab's terminal mounts and ended when it unmounts. A reload (the
 * header's "Refresh page", F5) or a closed browser tab skips every unmount, so the page that
 * goes away leaves its shells running under the app, and the next page starts new ones: one more
 * PowerShell and conhost for every tab per reload, holding the project's folder open.
 *
 * Tabs are restored under the same id, so what the backend still runs for a restored tab and
 * started before this page loaded belongs to no terminal. It cannot be reattached (the output
 * it printed is gone), so it is ended.
 */
import { get } from 'svelte/store';
import { invoke } from '$lib/backend';
import { logger } from '$lib/domains/shared/services/logger';
import { getErrorMessage } from '$lib/utils/errorMessage';
import { toast } from '$lib/utils/toast';
import { terminalStore } from '../stores/terminalStore';
import type { TerminalProcess } from '../types';
import { TerminalService } from './terminalService';

const log = logger.createScoped('OrphanedShells');

/** A process the backend still has a shell for: it is `starting` until its PID is known. */
const LIVE = new Set(['starting', 'running']);

/** When the backend started a process, in ms since the epoch (`NaN` when unreadable). */
function startedAt(process: TerminalProcess): number {
  // The backend writes nanoseconds; not every webview's date parser takes more than milliseconds.
  return Date.parse(process.start_time.replace(/(\.\d{3})\d+/, '$1'));
}

/**
 * The live shells of `tabIds` that were started before `pageLoadedAt` (ms since the epoch): the
 * ones an earlier page left. Anything this page started is later than it, so a shell the page
 * is starting right now is never taken for one of them, whatever order the calls come in.
 * Processes of other ids (a script's one-shot terminal) are not a tab's shell and stay.
 */
export function findOrphanedShells(
  processes: readonly TerminalProcess[],
  tabIds: ReadonlySet<string>,
  pageLoadedAt: number
): TerminalProcess[] {
  return processes.filter(
    (process) =>
      LIVE.has(process.status) &&
      tabIds.has(process.tab_id) &&
      // An unreadable start is not proof that the shell is an old one.
      startedAt(process) < pageLoadedAt
  );
}

export interface OrphanSweepResult {
  /** The shells that were ended. */
  ended: number;
  /** The ones that could not be, with why. */
  failed: { processId: string; error: unknown }[];
}

/** Ends the shells an earlier page left for `tabIds`. Throws when the backend cannot be asked. */
export async function sweepOrphanedShells(
  tabIds: ReadonlySet<string>,
  pageLoadedAt: number
): Promise<OrphanSweepResult> {
  if (tabIds.size === 0) return { ended: 0, failed: [] };

  const processes = await invoke<TerminalProcess[]>('get_terminal_processes');
  const orphans = findOrphanedShells(processes, tabIds, pageLoadedAt);

  const results = await Promise.allSettled(
    orphans.map((process) => TerminalService.killProcess(process.id))
  );
  const failed = results.flatMap((result, i) =>
    result.status === 'rejected' ? [{ processId: orphans[i].id, error: result.reason }] : []
  );
  return { ended: orphans.length - failed.length, failed };
}

/**
 * Ends the shells the page this one replaced left for the terminal tabs it restored. Once, when
 * the app starts, whatever page is showing: nobody has to open a terminal for them to go. A
 * failure is shown, not swallowed: the shells would stay until the app is closed.
 */
export async function reapOrphanedShells(pageLoadedAt = performance.timeOrigin): Promise<void> {
  const tabIds = new Set(get(terminalStore).tabs.map((tab) => tab.id));
  try {
    const { ended, failed } = await sweepOrphanedShells(tabIds, pageLoadedAt);
    if (ended > 0) log.info('Ended shells left by an earlier page', { ended });
    if (failed.length > 0) {
      log.warn('Could not end shells left by an earlier page', { failed });
      toast.error(
        'Could not close some terminal shells left over from before the reload',
        getErrorMessage(failed[0].error, 'Unknown error')
      );
    }
  } catch (error) {
    log.warn('Could not look for shells left by an earlier page', { error });
    toast.error(
      'Could not check for terminal shells left over from before the reload',
      getErrorMessage(error, 'Unknown error')
    );
  }
}
