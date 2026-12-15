/**
 * Duration formatting utilities for command execution times
 */

export function formatDuration(ms: number): string {
  if (ms < 1000) {
    // An average is a float (158.666...), so whole milliseconds only.
    const rounded = Math.round(ms);
    // 999.5 and up rounds to 1000, which reads as "1000ms" — a whole second instead.
    return rounded < 1000 ? `${rounded}ms` : '1.0s';
  }

  let seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    const text = (ms / 1000).toFixed(1);
    // 59.95s and up rounds to "60.0s", which is a minute.
    if (text !== '60.0') return `${text}s`;
    seconds = 60;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;

  if (minutes < 60) {
    return `${minutes}m ${remainingSeconds}s`;
  }

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return `${hours}h ${remainingMinutes}m`;
}

export function getDurationColor(duration: number): string {
  if (duration < 5000) {
    return 'text-status-success';
  } else if (duration < 30000) {
    return 'text-status-warning';
  } else {
    return 'text-status-error';
  }
}

export function getDurationBadgeVariant(
  duration: number
): 'default' | 'secondary' | 'destructive' | 'outline' {
  if (duration < 5000) {
    return 'default';
  } else if (duration < 30000) {
    return 'secondary';
  } else {
    return 'destructive';
  }
}

export function calculateAverageDuration(entries: Array<{ duration?: number }>): number {
  const durations = entries
    .map((entry) => entry.duration)
    .filter((duration): duration is number => duration !== undefined && duration > 0);

  if (durations.length === 0) return 0;

  return durations.reduce((sum, duration) => sum + duration, 0) / durations.length;
}
