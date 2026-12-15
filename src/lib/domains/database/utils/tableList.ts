import type { TableInfo } from '../generated';

// Portal's own DB has 280+ tables: past this a SQL source starts collapsed and gets a filter,
// so it can't bury every source listed below it.
const COLLAPSE_OVER = 30;

/**
 * What a long list in the sidebar shows (a SQL source's tables, a Mongo database's collections).
 * `toggled` is the user's own expand/collapse choice (undefined = never touched); a live filter
 * beats it, since its matches are the point.
 */
export function listView<T>(
  items: T[],
  nameOf: (item: T) => string,
  filter: string,
  toggled?: boolean
) {
  const big = items.length > COLLAPSE_OVER;
  // A small list has no filter box, so a stale query must not keep narrowing it.
  const query = big ? filter.trim().toLowerCase() : '';
  return {
    big,
    query,
    visible: query ? items.filter((i) => nameOf(i).toLowerCase().includes(query)) : items,
    expanded: query !== '' || (toggled ?? !big),
  };
}

export function tableList(tables: TableInfo[], filter: string, toggled?: boolean) {
  return listView(tables, (t) => t.name, filter, toggled);
}
