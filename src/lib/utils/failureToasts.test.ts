import { writable } from 'svelte/store';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Shown = { title: string; description?: string };

const toastStore = writable<{ toasts: Shown[] }>({ toasts: [] });
const show = vi.fn((title: string, description?: string) =>
  toastStore.update((s) => ({ toasts: [...s.toasts, { title, description }] }))
);
vi.mock('$lib/domains/shared/stores/toastStore', () => ({ toastStore }));
vi.mock('./toast', () => ({
  toast: {
    error: (title: string, o: { description: string }) => show(title, o.description),
    warning: show,
  },
}));
vi.mock('$app/navigation', () => ({ goto: vi.fn() }));

const { reportFailure, warnAndUse } = await import('./failureToasts');

const dismissAll = () => toastStore.set({ toasts: [] });

describe('failure toasts', () => {
  beforeEach(() => {
    dismissAll();
    show.mockClear();
  });

  it('does not stack a failure that is on screen, and shows it again once dismissed', () => {
    reportFailure('plugin process not found');
    reportFailure('plugin process not found');
    expect(show).toHaveBeenCalledTimes(1);

    dismissAll();
    reportFailure('plugin process not found');
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('shows different failures separately and skips the ResizeObserver notice', () => {
    reportFailure(new Error('first'));
    reportFailure(new Error('second'));
    reportFailure('ResizeObserver loop completed with undelivered notifications.');
    expect(show).toHaveBeenCalledTimes(2);
  });

  it('warns once for a burst of the same load failure and hands back the fallback', () => {
    const fallback = warnAndUse('Could not load releases', [] as string[]);
    expect(fallback('database is locked')).toEqual([]);
    expect(fallback('database is locked')).toEqual([]);
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith('Could not load releases', 'database is locked');
  });
});
