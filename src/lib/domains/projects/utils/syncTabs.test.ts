import { describe, expect, it } from 'vitest';
import { syncHeader, type SyncTab } from './syncTabs';

describe('syncHeader', () => {
  it('offers Sync all only on the Projects (git) tab', () => {
    const tabs: SyncTab[] = ['repos', 'env', 'drive'];
    expect(tabs.filter((tab) => syncHeader(tab).gitActions)).toEqual(['repos']);
  });

  it('describes the drive tab as a drive mirror, not a git sync', () => {
    const { description } = syncHeader('drive');
    expect(description).toMatch(/drive/i);
    expect(description).not.toMatch(/pull|push|repo/i);
  });

  it('gives every tab its own description', () => {
    const lines = (['repos', 'env', 'drive'] as const).map((tab) => syncHeader(tab).description);
    expect(new Set(lines).size).toBe(3);
  });
});
