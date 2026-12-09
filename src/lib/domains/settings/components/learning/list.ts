// Paging and filtering for the Learned and Activity lists. The page loads every stored item;
// these lists show a page at a time, and search and the kind filter run over all of them.
import type { LearnedPattern } from '$lib/domains/learning';
import type { PatternView } from './describe';

/** How many rows a list shows before "Show more". */
export const PAGE_SIZE = 50;

export interface PatternRow {
  pattern: LearnedPattern;
  group: string;
  view: PatternView;
}

/** The rows in `kind` ('all' for every kind) whose text contains `query`, over the whole list. */
export function filterPatternRows(rows: PatternRow[], kind: string, query: string): PatternRow[] {
  let filtered = rows;

  if (kind !== 'all') {
    filtered = filtered.filter((r) => r.group === kind);
  }

  const needle = query.trim().toLowerCase();
  if (needle) {
    filtered = filtered.filter((r) =>
      [r.view.summary, r.view.appliesTo, r.view.usedFor]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(needle)
    );
  }

  return filtered;
}
