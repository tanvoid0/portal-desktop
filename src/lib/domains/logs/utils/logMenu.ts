import FaCopy from '~icons/fa6-solid/copy';
import FaFilter from '~icons/fa6-solid/filter';
import type { MenuItem } from '$lib/components/menu/types';
import { copyText } from '$lib/domains/shared/utils/clipboard';
import type { LogRecord } from '../types';
import { formatLogLine, type LogFilter } from './logLines';

/** Right-click copy actions for one line. `selection` is any text already selected. */
export function copyItems(entry: LogRecord, selection: string): MenuItem[] {
  return [
    ...(selection
      ? [{ label: 'Copy selection', icon: FaCopy, onSelect: () => void copyText(selection) }]
      : []),
    { label: 'Copy message', icon: FaCopy, onSelect: () => void copyText(entry.message) },
    { label: 'Copy line', icon: FaCopy, onSelect: () => void copyText(formatLogLine(entry)) },
    {
      label: 'Copy as JSON',
      icon: FaCopy,
      onSelect: () => void copyText(JSON.stringify(entry, null, 2)),
    },
  ];
}

/** "Show me more like this" actions for one line. */
export function filterItems(
  entry: LogRecord,
  apply: (patch: Partial<LogFilter>) => void
): MenuItem[] {
  const items: MenuItem[] = [];
  const context = entry.context;
  if (context) {
    items.push({ label: `Only “${context}” lines`, onSelect: () => apply({ context }) });
  }
  items.push({
    label: `Only ${entry.source} lines`,
    onSelect: () => apply({ source: entry.source }),
  });
  if (entry.level === 'WARN' || entry.level === 'ERROR') {
    const level = entry.level;
    items.push({
      label: level === 'ERROR' ? 'Only errors' : 'Only warnings and errors',
      onSelect: () => apply({ minLevel: level }),
    });
  }
  items[0] = { ...items[0], icon: FaFilter, separatorBefore: true };
  return items;
}
