import { describe, expect, it } from 'vitest';
import type { Toast } from '../stores/toastStore';
import { MAX_VISIBLE_TOASTS, splitToasts } from './toastStack';

const make = (n: number): Toast[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Toast ${i}`, type: 'error' }));

describe('splitToasts', () => {
  it('shows everything when the list fits', () => {
    const toasts = make(MAX_VISIBLE_TOASTS);
    expect(splitToasts(toasts)).toEqual({ visible: toasts, hidden: 0 });
  });

  it('shows the newest toasts and counts the older ones', () => {
    const toasts = make(MAX_VISIBLE_TOASTS + 2);
    const { visible, hidden } = splitToasts(toasts);
    expect(hidden).toBe(2);
    expect(visible.map((t) => t.id)).toEqual(toasts.slice(2).map((t) => t.id));
  });

  it('brings older toasts back as newer ones are dismissed', () => {
    const toasts = make(5);
    const afterDismiss = toasts.filter((t) => t.id !== 't4');
    expect(splitToasts(afterDismiss, 3).visible.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('draws one full card by default and counts the rest', () => {
    expect(MAX_VISIBLE_TOASTS).toBe(1);
    const { visible, hidden } = splitToasts(make(4));
    expect(visible.map((t) => t.id)).toEqual(['t3']);
    expect(hidden).toBe(3);
  });

  it('draws them all when the limit is the list length (expanded)', () => {
    expect(splitToasts(make(4), 4).hidden).toBe(0);
  });

  it('handles an empty list', () => {
    expect(splitToasts([])).toEqual({ visible: [], hidden: 0 });
  });
});
