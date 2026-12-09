import { describe, expect, it } from 'vitest';
import { listForSave } from './listForSave';

describe('listForSave', () => {
  it('sends an empty list when editing, so removing the last item sticks', () => {
    expect(listForSave([], true)).toEqual([]);
  });

  it('leaves an empty list unset on a new task', () => {
    expect(listForSave([], false)).toBeUndefined();
  });

  it('sends the items either way, as a copy', () => {
    const tags = ['a', 'b'];
    expect(listForSave(tags, true)).toEqual(['a', 'b']);
    expect(listForSave(tags, false)).toEqual(['a', 'b']);
    expect(listForSave(tags, false)).not.toBe(tags);
  });
});
