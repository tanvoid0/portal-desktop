import { describe, expect, it } from 'vitest';
import { unmatchedNames } from './projectForm.svelte';

describe('unmatchedNames', () => {
  it('returns detected names with no list entry, ignoring case', () => {
    const list = [{ name: 'Rust' }, { name: 'pnpm' }];
    expect(unmatchedNames(['rust', 'cargo', 'PNPM'], list)).toEqual(['cargo']);
  });

  it('returns nothing when the list covers every name', () => {
    expect(unmatchedNames(['Rust'], [{ name: 'rust' }])).toEqual([]);
  });
});
