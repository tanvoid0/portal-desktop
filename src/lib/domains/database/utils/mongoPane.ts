import { confirmAction } from '$lib/utils/confirm';
import type { MongoDoc } from '../generated';

/** What the editor holds for "New document". */
export const NEW_DOCUMENT_TEXT = '{\n  \n}';

/** Index of the last page that can hold documents (0 for an empty collection). */
export function lastPageIndex(total: number, pageSize: number): number {
  return Math.max(0, Math.ceil(total / pageSize) - 1);
}

/**
 * Where to go when `page` came back with no documents, e.g. its only document was just deleted
 * (QA-254): the last page that still has some, and never forward. `page` itself is empty, so it
 * is always at least one step back.
 */
export function pageWhenEmpty(page: number, total: number, pageSize: number): number {
  if (page <= 0) return 0;
  return Math.min(page - 1, lastPageIndex(total, pageSize));
}

/**
 * The editor holds text that differs from what it was loaded with (`baseline`) while a document
 * is `open` (QA-253). Deliberately independent of the edit scope: switching editing off while a
 * draft is open leaves that text in the editor, and it still must not be lost silently.
 */
export function isDirty(open: boolean, draft: string, baseline: string): boolean {
  return open && draft !== baseline;
}

/** The prompt shown before unsaved editor text is thrown away (QA-253). */
export function confirmDiscardEdits(): Promise<boolean> {
  return confirmAction(
    'The editor has changes you have not saved. Discard them?',
    'Discard changes?',
    {
      confirmLabel: 'Discard',
      destructive: true,
    }
  );
}

/**
 * What Next can do from `page`: `available`; `last` (the total says there is nothing more); or
 * `dry` (the total says there is more, but page `dryPage` already came back empty, so the total
 * is stale or only a lower bound). Without `dry`, Next would jump back silently and look broken.
 *
 * Keyed on the page alone, not on the total: a lower-bound total (a filtered count that timed
 * out) is a different number on every page, so it cannot be compared with the one that was wrong.
 * The caller clears `dryPage` when the filter changes or a write changes the list.
 */
export function nextPage(
  page: number,
  total: number,
  pageSize: number,
  dryPage: number | null
): 'available' | 'last' | 'dry' {
  if ((page + 1) * pageSize >= total) return 'last';
  if (dryPage !== null && page + 1 >= dryPage) return 'dry';
  return 'available';
}

/**
 * Why Save / Delete cannot work on this document, or `null`. The backend refuses a null `_id`
 * (`null` is how it arrives as text), and a document with no `_id` has nothing to match on (QA-242).
 */
export function idProblem(d: Pick<MongoDoc, 'id'>): string | null {
  if (d.id === null) return 'This document has no _id, so it cannot be edited or deleted here.';
  if (d.id === 'null')
    return 'This document has a null _id, so it cannot be edited or deleted here.';
  return null;
}
