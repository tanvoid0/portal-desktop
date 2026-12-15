import type { Toast } from '../stores/toastStore';

/** Most toasts drawn at once; older ones wait behind a "N earlier" row. */
export const MAX_VISIBLE_TOASTS = 3;

/**
 * Split the toast list into the newest `max` (drawn) and a count of the older
 * ones (kept in the store, never dropped, and shown again as the newer ones are
 * dismissed).
 */
export function splitToasts(
  toasts: Toast[],
  max: number = MAX_VISIBLE_TOASTS
): { visible: Toast[]; hidden: number } {
  const hidden = Math.max(0, toasts.length - max);
  return { visible: toasts.slice(hidden), hidden };
}
