/**
 * How a command history row reads: its icon, colour and words, decided from what is known about
 * the command. A row with no exit code is one of four things, and says only which it knows:
 * still waiting for the shell to report it (`running`); settled because its shell process ended
 * first; finished, the shell reporting the end without a code; or a row nothing is known about
 * (stored by an earlier run, or given up on). Only the first is an hourglass (QA-337).
 */

import type { CommandHistoryEntry } from '../stores/commandHistoryStore';

export type HistoryStatusKind =
  'intercepted' | 'success' | 'failed' | 'running' | 'ended' | 'finished' | 'unknown';

export interface HistoryStatus {
  kind: HistoryStatusKind;
  icon: string;
  /** A semantic text colour class. */
  color: string;
  /** What the details dialog calls it. */
  label: string;
  /** One sentence for a tooltip and the details dialog; only where the label alone is not enough. */
  detail?: string;
}

type StatusFields = Pick<CommandHistoryEntry, 'intercepted' | 'exitCode' | 'running' | 'endedBy'>;

export function getHistoryStatusKind(entry: StatusFields): HistoryStatusKind {
  if (entry.intercepted) return 'intercepted';
  if (entry.exitCode === 0) return 'success';
  if (entry.exitCode) return 'failed';
  if (entry.running) return 'running';
  if (entry.endedBy === 'process-exit') return 'ended';
  if (entry.endedBy === 'shell-report') return 'finished';
  return 'unknown';
}

export function getHistoryStatus(entry: StatusFields): HistoryStatus {
  const kind = getHistoryStatusKind(entry);
  switch (kind) {
    case 'intercepted':
      return { kind, icon: '🎯', color: 'text-status-info', label: 'Intercepted' };
    case 'success':
      return { kind, icon: '✅', color: 'text-status-success', label: 'Success' };
    case 'failed':
      return {
        kind,
        icon: '❌',
        color: 'text-status-error',
        label: `Failed (${entry.exitCode})`,
      };
    case 'running':
      return { kind, icon: '⏳', color: 'text-status-warning', label: 'Running' };
    case 'ended':
      return {
        kind,
        icon: '❔',
        color: 'text-muted-foreground',
        label: 'Ended without a result',
        detail: 'The shell was closed before it reported how this command finished.',
      };
    case 'finished':
      // Over, as its block says, but nothing says it worked: no success colour or tick.
      return {
        kind,
        icon: '🏁',
        color: 'text-muted-foreground',
        label: 'Finished — no exit code reported',
        detail: 'The shell reported the end of this command without an exit code.',
      };
    case 'unknown':
      return {
        kind,
        icon: '❔',
        color: 'text-muted-foreground',
        label: 'Result unknown',
        detail: 'No exit code was recorded for this command.',
      };
  }
}
