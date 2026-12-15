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

/** The type wrappers of canonical extended JSON whose single value is the thing itself. */
const NUMBER_WRAPPERS = ['$numberInt', '$numberLong', '$numberDouble', '$numberDecimal'];

/** The date a `$date` value stands for, or `null` when it is not one (out of range, not a number). */
function dateLabel(v: unknown): string | null {
  if (typeof v === 'string') return v;
  const ms =
    typeof v === 'object' && v !== null ? Number((v as Record<string, unknown>).$numberLong) : NaN;
  const date = new Date(ms);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().replace('.000Z', 'Z');
}

/**
 * A string `_id` that would read as another type without its quotes: a number, `null`, a
 * boolean, an ObjectId's 24 hex digits, a date, or JSON. Those keep them, so the string `"5"` and
 * the int `5`, or the string `"null"` and a null `_id`, are not the same label.
 */
const LOOKS_LIKE_OTHER_TYPE =
  /^(?:-?\d[\d.]*(?:[eE][-+]?\d+)?|null|true|false|NaN|-?Infinity|[0-9a-fA-F]{24}|\d{4}-\d\d-\d\d[\s\S]*|[{["][\s\S]*)$/;

function valueLabel(v: unknown, top: boolean): string {
  if (v === null) return 'null';
  if (typeof v === 'string') {
    return top && v !== '' && !LOOKS_LIKE_OTHER_TYPE.test(v) ? v : JSON.stringify(v);
  }
  if (typeof v !== 'object') return String(v);
  if (Array.isArray(v)) return `[${v.map((x) => valueLabel(x, false)).join(',')}]`;
  const entries = Object.entries(v);
  if (entries.length === 1) {
    const [key, inner] = entries[0];
    if (key === '$oid' && typeof inner === 'string') return inner;
    if (NUMBER_WRAPPERS.includes(key) && typeof inner === 'string') return inner;
    if (key === '$date') {
      const date = dateLabel(inner);
      if (date !== null) return date;
    }
  }
  return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${valueLabel(x, false)}`).join(',')}}`;
}

/**
 * What a document row says: its `_id` as a person would write it. `id` is the `_id` in canonical
 * extended JSON (`MongoDoc.id`), where an ObjectId is `{"$oid":"..."}`, an int32 is
 * `{"$numberInt":"-4"}` and a date `{"$date":{"$numberLong":"..."}}` (QA-250). Anything it cannot
 * simplify (a binary id, an unfamiliar wrapper) stays as its JSON text, never hidden.
 */
export function idLabel(id: string | null): string {
  if (id === null) return '(no _id)';
  try {
    return valueLabel(JSON.parse(id), true);
  } catch {
    return id;
  }
}

/** "1 document", "2 documents". */
export function documentCount(total: number): string {
  return `${total} ${total === 1 ? 'document' : 'documents'}`;
}
