import { formatDateTime } from '$lib/domains/shared/utils/dateTime';

export function formatNumber(num: number): string {
  return new Intl.NumberFormat().format(num);
}

/** When something was last seen, in the date and time style from Settings > General. */
export function formatDate(dateStr: string | null): string {
  if (!dateStr) return 'Never';
  return formatDateTime(dateStr) || dateStr;
}

export function formatPatternData(data: Record<string, unknown>): string {
  try {
    return JSON.stringify(data, null, 2);
  } catch {
    return String(data);
  }
}
