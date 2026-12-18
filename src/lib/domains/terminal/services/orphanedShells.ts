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
 *
 * Two things keep that from ending a shell somebody is using:
 *  - Two pages of the same browser profile share the stored tab ids (dev:web in two browser
 *    tabs), so each holds a Web Lock for as long as it lives, and a page that finds another
 *    holder leaves everything alone. A reload is not such a holder: its old page is gone.
 *  - A shell is an orphan only if it started before this page loaded. The page and the backend
 *    run on the same machine (the mobile client never gets here), so their clocks agree; the
 *    alternatives, a nonce passed to every shell as an environment variable or holding every
 *    shell's start back until this sweep is done, cost more than a skew that cannot happen.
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

/** The name every page of this app holds a shared lock under while it is open. */
const PAGE_LOCK = 'portal-terminal-page';

/** Set once the lock is held, so that a second look does not count this page twice. */
let pageLock: Promise<boolean> | null = null;

function holdPageLock(locks: LockManager): Promise<boolean> {
  pageLock ??= new Promise<boolean>((held) => {
    locks
      // Shared, so that pages never wait for one another; the callback never returns, which keeps
      // the lock until the page is gone, however it goes (unload, reload, crash).
      .request(PAGE_LOCK, { mode: 'shared' }, () => {
        held(true);
        return new Promise<never>(() => {});
      })
      .catch(() => held(false));
  });
  return pageLock;
}

/**
 * Whether another page of this browser profile is open. This page takes its lock first, so
 * that two pages that load together see each other and neither ends the other's shells. Where
 * Web Locks are not there (an old webview) there is no way to tell, and it says no.
 */
export async function anotherPageIsOpen(
  locks: LockManager | null | undefined = globalThis.navigator?.locks
): Promise<boolean> {
  if (!locks) return false;
  if (!(await holdPageLock(locks))) return false;
  const { held } = await locks.query();
  return (held ?? []).filter((lock) => lock.name === PAGE_LOCK).length > 1;
}

/** The tabs this page restored from storage, as they were before any terminal mounted. */
let restoredTabIds: Set<string> | null = null;

/**
 * Notes which tabs the page was loaded with. To be called before the page's components mount:
 * a terminal mounting drops tabs it finds stale (`cleanupStaleData`), and their shells are as
 * orphaned as any other. The first call wins.
 */
export function rememberRestoredTabs(): void {
  restoredTabIds ??= new Set(get(terminalStore).tabs.map((tab) => tab.id));
}

export interface OrphanSweepResult {
  /** The shells that were ended. */
  ended: number;
  /** The ones that could not be, with why. */
  failed: { processId: string; error: unknown }[];
}

/**
 * Whether the backend no longer has `processId` as a live shell. A kill that fails on a shell
 * that exited a moment after it was listed is what was asked for, not a failure.
 */
async function isGone(processId: string): Promise<boolean> {
  try {
    const process = await invoke<TerminalProcess | null>('get_terminal_process', { processId });
    return !process || !LIVE.has(process.status);
  } catch {
    // Cannot tell, so the kill's own error stands.
    return false;
  }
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
    orphans.map(async (process) => {
      try {
        await TerminalService.killProcess(process.id);
      } catch (error) {
        if (!(await isGone(process.id))) throw error;
      }
    })
  );
  const failed = results.flatMap((result, i) =>
    result.status === 'rejected' ? [{ processId: orphans[i].id, error: result.reason }] : []
  );
  return { ended: orphans.length - failed.length, failed };
}

export interface ReapOptions {
  /** When this page loaded, in ms since the epoch. */
  pageLoadedAt?: number;
  /** Where the pages of this profile register; `null` for none. */
  locks?: LockManager | null;
}

/**
 * Ends the shells the page this one replaced left for the terminal tabs it restored. Once, when
 * the app starts, whatever page is showing: nobody has to open a terminal for them to go. Not
 * at all while another page of this profile is open. A failure is shown, not swallowed: the
 * shells would stay until the app is closed.
 */
export async function reapOrphanedShells({
  pageLoadedAt = performance.timeOrigin,
  locks = globalThis.navigator?.locks,
}: ReapOptions = {}): Promise<void> {
  rememberRestoredTabs();
  const tabIds = restoredTabIds ?? new Set<string>();
  try {
    if (await anotherPageIsOpen(locks)) {
      log.info('Another page is open: its shells are left running');
      return;
    }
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
