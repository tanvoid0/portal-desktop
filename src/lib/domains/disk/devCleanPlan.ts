// What pressing "Remove" on the Dev Tools tab will do: which items are deleted
// for good, which go to the Recycle Bin, and which need an extra confirmation.
// Pure so it can be tested; the tab only renders the result.

import type { DevCleanerItem } from './types';
import { fmtBytes } from './utils';

/** Cleaners whose items are always deleted for good, by the cleaner itself: the
 *  Recycle Bin toggle never applies to them. Value = how one item is named. */
const DELETES_BY_NATURE: Record<string, string> = {
  docker: 'Docker resource',
  podman: 'Podman resource',
  git_worktrees: 'git worktree',
  cargo_build_dirs: 'Cargo build folder',
  temp_files: 'temp item',
};

/** Cleaners that shrink a file in place and delete nothing (Docker's disk). They
 *  never use the Recycle Bin either, but they are not "deleted for good". */
const COMPACTS = new Set(['vm_disk']);

export function isPermanentCleaner(cleanerId: string): boolean {
  return cleanerId in DELETES_BY_NATURE;
}

export function isCompaction(cleanerId: string): boolean {
  return COMPACTS.has(cleanerId);
}

/** Rows with risk Danger are listed to explain why something was kept (a dirty
 *  worktree); they cannot be chosen. */
export function isSelectable(item: Pick<DevCleanerItem, 'risk'>): boolean {
  return item.risk !== 'Danger';
}

/** Whether the item is deleted for good rather than moved to the Recycle Bin. */
export function deletesForGood(
  item: Pick<DevCleanerItem, 'cleanerId' | 'risk'>,
  permanentToggle: boolean
): boolean {
  return (
    isPermanentCleaner(item.cleanerId) ||
    (permanentToggle && item.cleanerId === 'projects' && item.risk === 'Safe')
  );
}

export interface CleanRequest {
  cleanerId: string;
  id: string;
  path: string;
  kind: string;
  permanent: boolean;
}

export interface Confirmation {
  title: string;
  message: string;
  confirmLabel: string;
}

export interface CleanPlan {
  requests: CleanRequest[];
  /** Asked in order; the removal runs only if every one is accepted. */
  confirmations: Confirmation[];
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function actionLabel(chosen: DevCleanerItem[], permanentToggle: boolean): string {
  const picked = chosen.filter(isSelectable);
  if (picked.some((i) => deletesForGood(i, permanentToggle))) return 'Remove selected';
  if (picked.length > 0 && picked.every((i) => isCompaction(i.cleanerId))) return 'Compact disk';
  return picked.some((i) => isCompaction(i.cleanerId)) ? 'Clean selected' : 'Move to Recycle Bin';
}

export function planClean(chosen: DevCleanerItem[], permanentToggle: boolean): CleanPlan {
  // A kept row (risk Danger) is never removed, whoever put it in the selection.
  const picked = chosen.filter(isSelectable);
  const requests = picked.map((i) => ({
    cleanerId: i.cleanerId,
    id: i.id,
    path: i.path,
    kind: i.kind,
    permanent: deletesForGood(i, permanentToggle),
  }));

  // Compacting changes a file and deletes nothing: it gets its own step below
  // and none of the "deleted for good" wording.
  const removed = picked.filter((i) => !isCompaction(i.cleanerId));
  const forGood = new Map<string, number>();
  let toggled = 0;
  let recycled = 0;
  for (const i of removed) {
    if (isPermanentCleaner(i.cleanerId)) {
      const name = DELETES_BY_NATURE[i.cleanerId];
      forGood.set(name, (forGood.get(name) ?? 0) + 1);
    } else if (deletesForGood(i, permanentToggle)) toggled++;
    else recycled++;
  }
  const parts = [...forGood].map(([name, n]) => plural(n, name));
  if (toggled > 0) parts.push(plural(toggled, 'Safe project folder'));

  const confirmations: Confirmation[] = [];
  if (removed.length > 0) {
    const lines = [
      `Remove ${plural(removed.length, 'selected item')} (${fmtBytes(removed.reduce((a, i) => a + i.sizeBytes, 0))})?`,
    ];
    if (parts.length > 0) {
      lines.push(
        `Deleted for good, with no Recycle Bin, so this cannot be undone: ${parts.join(', ')}.`
      );
    }
    if (recycled > 0) {
      lines.push(
        `Moved to the Recycle Bin, where they can be restored: ${plural(recycled, 'item')}.`
      );
    }
    confirmations.push({
      title: 'Remove selected',
      message: lines.join('\n\n'),
      confirmLabel: 'Remove',
    });
  }

  const worktrees = removed.filter((i) => i.cleanerId === 'git_worktrees');
  if (worktrees.length > 0) {
    const withEnv = worktrees.filter((i) => i.reason.includes('.env')).length;
    confirmations.push({
      title: 'Delete git worktrees',
      message: [
        `${plural(worktrees.length, 'worktree folder')} will be deleted for good.`,
        'Everything git ignores goes with them and cannot be recovered: .env files, node_modules and any local data. Branches are kept, and every commit is already in the default branch.',
        ...(withEnv > 0 ? [`${withEnv} of them contain .env files.`] : []),
      ].join('\n\n'),
      confirmLabel: 'Delete worktrees',
    });
  }

  const disks = picked.filter((i) => i.kind === 'vm-disk-compact');
  if (disks.length > 0) {
    confirmations.push({
      title: 'Compact the Docker disk',
      message: [
        `This gives about ${fmtBytes(disks.reduce((a, i) => a + i.sizeBytes, 0))} back to this PC. Nothing is deleted: the Docker disk file is shrunk by returning its unused space to Windows.`,
        'Windows asks for administrator approval first; if you decline, Docker keeps running. Once you approve, it stops Docker Desktop and WSL, so every running container stops (those with a restart policy come back when Docker starts again). Docker is started again afterwards, even if compaction fails. It can take several minutes.',
      ].join('\n\n'),
      confirmLabel: 'Stop Docker and compact',
    });
  }

  return { requests, confirmations };
}
