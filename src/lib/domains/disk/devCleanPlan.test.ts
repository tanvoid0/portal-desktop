import { describe, expect, it } from 'vitest';
import {
  actionLabel,
  deletesForGood,
  isCompaction,
  isPermanentCleaner,
  isSelectable,
  planClean,
} from './devCleanPlan';
import type { DevCleanerItem } from './types';

function item(over: Partial<DevCleanerItem>): DevCleanerItem {
  return {
    id: over.path ?? 'x',
    cleanerId: 'projects',
    path: 'p',
    kind: 'node_modules',
    reason: '',
    sizeBytes: 1024,
    fileCount: 0,
    risk: 'Safe',
    groupLabel: null,
    ...over,
  };
}

describe('permanent by nature', () => {
  it('covers the cleaners that delete for good, and not the one that only compacts a file', () => {
    for (const id of ['docker', 'podman', 'git_worktrees', 'cargo_build_dirs', 'temp_files']) {
      expect(isPermanentCleaner(id)).toBe(true);
    }
    expect(isPermanentCleaner('projects')).toBe(false);
    expect(isPermanentCleaner('known_caches')).toBe(false);
    expect(isPermanentCleaner('vm_disk')).toBe(false);
    expect(isCompaction('vm_disk')).toBe(true);
    expect(isCompaction('temp_files')).toBe(false);
    expect(deletesForGood(item({ cleanerId: 'vm_disk', risk: 'Review' }), true)).toBe(false);
  });

  it('is permanent whatever the toggle says, while projects follow the toggle for Safe items only', () => {
    expect(deletesForGood(item({ cleanerId: 'temp_files' }), false)).toBe(true);
    expect(deletesForGood(item({ cleanerId: 'projects', risk: 'Safe' }), false)).toBe(false);
    expect(deletesForGood(item({ cleanerId: 'projects', risk: 'Safe' }), true)).toBe(true);
    expect(deletesForGood(item({ cleanerId: 'projects', risk: 'Review' }), true)).toBe(false);
    expect(deletesForGood(item({ cleanerId: 'known_caches', risk: 'Safe' }), true)).toBe(false);
  });
});

describe('isSelectable', () => {
  it('leaves out the rows that only explain why something was kept', () => {
    expect(isSelectable({ risk: 'Safe' })).toBe(true);
    expect(isSelectable({ risk: 'Review' })).toBe(true);
    expect(isSelectable({ risk: 'Danger' })).toBe(false);
  });
});

describe('actionLabel', () => {
  it('says Recycle Bin only when everything chosen can go there', () => {
    expect(actionLabel([item({})], false)).toBe('Move to Recycle Bin');
    expect(actionLabel([item({}), item({ cleanerId: 'git_worktrees' })], false)).toBe(
      'Remove selected'
    );
    expect(actionLabel([item({})], true)).toBe('Remove selected');
    // The toggle changes nothing for an item it does not apply to.
    expect(actionLabel([item({ cleanerId: 'known_caches' })], true)).toBe('Move to Recycle Bin');
  });

  it('does not call a disk compaction a removal, and ignores kept rows', () => {
    const disk = item({ cleanerId: 'vm_disk', kind: 'vm-disk-compact', risk: 'Review' });
    expect(actionLabel([disk], false)).toBe('Compact disk');
    expect(actionLabel([disk, item({})], false)).toBe('Clean selected');
    expect(actionLabel([disk, item({ cleanerId: 'temp_files' })], false)).toBe('Remove selected');
    // A kept worktree in the selection does not turn the label into "Remove".
    const kept = item({ cleanerId: 'git_worktrees', risk: 'Danger' });
    expect(actionLabel([item({}), kept], false)).toBe('Move to Recycle Bin');
  });
});

describe('planClean', () => {
  it('splits the message into deleted-for-good and Recycle Bin, and marks the requests', () => {
    const chosen = [
      item({ id: 'a', cleanerId: 'projects', risk: 'Review' }),
      item({ id: 'b', cleanerId: 'temp_files', kind: 'temp-file' }),
      item({ id: 'c', cleanerId: 'temp_files', kind: 'temp-dir' }),
      item({ id: 'd', cleanerId: 'cargo_build_dirs', kind: 'cargo-build-dir' }),
    ];
    const plan = planClean(chosen, false);
    expect(plan.requests.map((r) => [r.id, r.permanent])).toEqual([
      ['a', false],
      ['b', true],
      ['c', true],
      ['d', true],
    ]);
    expect(plan.confirmations).toHaveLength(1);
    const msg = plan.confirmations[0].message;
    expect(msg).toContain('Remove 4 selected items');
    expect(msg).toContain('2 temp items');
    expect(msg).toContain('1 Cargo build folder');
    expect(msg).toContain('cannot be undone');
    expect(msg).toContain('Recycle Bin, where they can be restored: 1 item');
  });

  it('never plans a kept row, even if it was selected', () => {
    const kept = item({
      id: 'k',
      cleanerId: 'git_worktrees',
      kind: 'worktree-kept',
      risk: 'Danger',
    });
    const plan = planClean([item({ id: 'a' }), kept], false);
    expect(plan.requests.map((r) => r.id)).toEqual(['a']);
    expect(plan.confirmations).toHaveLength(1);
    expect(plan.confirmations[0].message).toContain('Remove 1 selected item');
    expect(plan.confirmations.map((c) => c.title)).not.toContain('Delete git worktrees');

    const onlyKept = planClean([kept], false);
    expect(onlyKept.requests).toEqual([]);
    expect(onlyKept.confirmations).toEqual([]);
  });

  it('counts a toggled Safe project folder as deleted for good', () => {
    const plan = planClean([item({ cleanerId: 'projects', risk: 'Safe' })], true);
    expect(plan.requests[0].permanent).toBe(true);
    expect(plan.confirmations[0].message).toContain('1 Safe project folder');
    expect(plan.confirmations[0].message).not.toContain('Recycle Bin, where');
  });

  it('adds a worktree step that names the ignored-file loss and counts .env files', () => {
    const wt = (id: string, reason: string) =>
      item({ id, cleanerId: 'git_worktrees', kind: 'worktree', risk: 'Review', reason });
    const plan = planClean(
      [wt('a', 'merged. Contains .env files that go with it: .env.'), wt('b', 'merged.')],
      false
    );
    expect(plan.confirmations.map((c) => c.title)).toEqual([
      'Remove selected',
      'Delete git worktrees',
    ]);
    const step = plan.confirmations[1].message;
    expect(step).toContain('2 worktree folders');
    expect(step).toContain('.env files, node_modules');
    expect(step).toContain('Branches are kept');
    expect(step).toContain('1 of them contain .env files');
  });

  it('adds a step for the Docker disk that names the Docker/WSL stop and the admin prompt', () => {
    const disk = item({
      cleanerId: 'vm_disk',
      kind: 'vm-disk-compact',
      risk: 'Review',
      sizeBytes: 11 * 1024 ** 3,
    });
    const plan = planClean([disk], false);
    const step = plan.confirmations.at(-1);
    expect(step?.title).toBe('Compact the Docker disk');
    expect(step?.message).toContain('stops Docker Desktop and WSL');
    expect(step?.message).toContain('administrator approval');
    expect(step?.message).toContain('if you decline, Docker keeps running');
    expect(step?.message).toContain('11 GB');
  });

  it('does not call the Docker disk compaction deleted for good', () => {
    const disk = item({
      id: 'd',
      cleanerId: 'vm_disk',
      kind: 'vm-disk-compact',
      risk: 'Review',
      sizeBytes: 11 * 1024 ** 3,
    });
    const alone = planClean([disk], false);
    expect(alone.requests.map((r) => [r.id, r.permanent])).toEqual([['d', false]]);
    // Only its own step: no generic "Remove 1 selected item ... deleted for good" first.
    expect(alone.confirmations.map((c) => c.title)).toEqual(['Compact the Docker disk']);
    expect(alone.confirmations[0].message).toContain('Nothing is deleted');
    for (const c of alone.confirmations) expect(c.message).not.toMatch(/for good|cannot be undone/);

    // Beside real deletions, the deletion message names only those.
    const mixed = planClean([disk, item({ id: 't', cleanerId: 'temp_files' })], false);
    const first = mixed.confirmations[0].message;
    expect(first).toContain('Remove 1 selected item');
    expect(first).toContain('1 temp item');
    expect(first).not.toContain('Docker disk');
    expect(mixed.confirmations.map((c) => c.title)).toEqual([
      'Remove selected',
      'Compact the Docker disk',
    ]);
  });

  it('needs no extra step for ordinary items', () => {
    expect(planClean([item({})], false).confirmations).toHaveLength(1);
  });
});
