/**
 * The tail of the app log, shared by the list and the details page so that going
 * into a line and back keeps the filters, the lines and the place.
 */
import { getErrorMessage } from '$lib/utils/errorMessage';
import { getAppLogs } from '../api/logsApi';
import type { LogRecord } from '../types';
import type { LogFilter } from '../utils/logLines';

const POLL_MS = 1000;
/** Lines held in the webview. */
const MAX_KEPT = 5000;

export const NO_FILTER: LogFilter = { search: '', minLevel: 'all', source: 'all', context: 'all' };

class LogTail {
  // Raw: thousands of immutable rows need no deep proxy.
  entries = $state.raw<LogRecord[]>([]);
  dropped = $state(0);
  file = $state<string | null>(null);
  error = $state<string | null>(null);
  loaded = $state(false);
  paused = $state(false);
  autoScroll = $state(true);
  filter = $state<LogFilter>({ ...NO_FILTER });
  /** "Clear view" hides what is older than this; nothing is deleted. */
  clearedAt = $state(0);
  /** The line last opened, so the list can come back to it. */
  lastOpened = $state<number | null>(null);

  #cursor = 0;
  #busy = false;

  async poll(): Promise<void> {
    if (this.#busy) return;
    this.#busy = true;
    try {
      const snapshot = await getAppLogs(this.#cursor);
      // A lower cursor than ours means the app behind this page restarted.
      if (snapshot.next < this.#cursor) {
        this.entries = [];
        this.dropped = 0;
        this.clearedAt = 0;
        this.lastOpened = null;
      }
      this.#cursor = snapshot.next;
      this.dropped += snapshot.dropped;
      if (snapshot.entries.length) {
        this.entries = [...this.entries, ...snapshot.entries].slice(-MAX_KEPT);
      }
      this.file = snapshot.file;
      this.error = null;
    } catch (e) {
      this.error = getErrorMessage(e, 'Could not read the logs');
    } finally {
      this.loaded = true;
      this.#busy = false;
    }
  }

  /** Tail while mounted: `$effect(() => logTail.watch())`. */
  watch(): (() => void) | void {
    if (this.paused) return;
    void this.poll();
    const id = setInterval(() => void this.poll(), POLL_MS);
    return () => clearInterval(id);
  }

  clearView(): void {
    this.clearedAt = this.#cursor;
  }

  /** Drop every filter and clear, and stop following, so `seq` stays on screen. */
  reveal(seq: number): void {
    this.filter = { ...NO_FILTER };
    this.clearedAt = 0;
    this.autoScroll = false;
    this.lastOpened = seq;
  }
}

export const logTail = new LogTail();
