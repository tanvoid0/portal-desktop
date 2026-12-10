/**
 * What an agent thread's usage (`ThreadUsage`) looks like on screen: the context ring, the
 * "Thought" line under an answer and the plan-limit chip. Pure, so it is tested without a page.
 */
import type { ContextUsage } from '$lib/domains/ai/types/index.js';
import { formatTokenCount } from '$lib/domains/ai/utils/contextUsage.js';
import type { RateLimitWindow, ThreadUsage } from '$lib/domains/threads/generated';

/**
 * The context ring's input, from what the provider said about its last finished turn.
 * `null` until it names both the size of the conversation and the model's window.
 */
export function contextUsageOf(
  usage: Pick<ThreadUsage, 'context_tokens' | 'context_window'>
): ContextUsage | null {
  const window = usage.context_window;
  if (!window || window <= 0 || usage.context_tokens <= 0) return null;
  return {
    context_window: window,
    total_estimated: usage.context_tokens,
    percent_used: (usage.context_tokens * 100) / window,
    prompt_budget: window,
    reserved_output: 0,
    categories: {},
  };
}

/** "Thought · 29 tokens" for the turn that just ended; `null` when the model did not think. */
export function formatThinkingLine(tokens: number): string | null {
  if (!(tokens > 0)) return null;
  return `Thought · ${formatTokenCount(tokens)} ${tokens === 1 ? 'token' : 'tokens'}`;
}

const WINDOW_NAMES: Record<string, string> = { five_hour: '5h', seven_day: '7d' };

/** `five_hour` as "5h"; a window this app does not know reads as its name in words. */
export function limitName(name: string): string {
  return WINDOW_NAMES[name] ?? name.replace(/_/g, ' ');
}

function percentOf(w: RateLimitWindow): number {
  return Math.min(100, Math.max(0, Math.round(w.utilization * 100)));
}

/** A window that has reset since it was reported says nothing about the one that began after it. */
export function activeLimits(windows: RateLimitWindow[], nowSec: number): RateLimitWindow[] {
  return windows.filter((w) => w.resets_at == null || w.resets_at > nowSec);
}

/** The time left, in its largest unit and rounded down: "3d", "3h", "45m". */
export function formatResetIn(resetsAtSec: number, nowSec: number): string {
  const secs = Math.max(0, resetsAtSec - nowSec);
  if (secs >= 86_400) return `${Math.floor(secs / 86_400)}d`;
  if (secs >= 3_600) return `${Math.floor(secs / 3_600)}h`;
  return `${Math.max(1, Math.floor(secs / 60))}m`;
}

/**
 * "5h 8% · resets in 3h", or "7d 69%" while its reset is more than a day off (the window is
 * long enough that the time left is not what the reader wants).
 */
export function limitLabel(w: RateLimitWindow, nowSec: number): string {
  const base = `${limitName(w.name)} ${percentOf(w)}%`;
  if (w.resets_at == null || w.resets_at - nowSec >= 86_400) return base;
  return `${base} · resets in ${formatResetIn(w.resets_at, nowSec)}`;
}

/** "5h 8% · 7d 69%": the chip's text. `null` when no window is left to show. */
export function limitsSummary(windows: RateLimitWindow[], nowSec: number): string | null {
  const live = activeLimits(windows, nowSec);
  if (live.length === 0) return null;
  return live.map((w) => `${limitName(w.name)} ${percentOf(w)}%`).join(' · ');
}

/** One line per window, for the chip's tooltip. */
export function limitsDetail(windows: RateLimitWindow[], nowSec: number): string {
  return activeLimits(windows, nowSec)
    .map((w) => limitLabel(w, nowSec))
    .join('\n');
}

/** The chip's text colour: calm until a window is nearly spent, like the context bar. */
export function limitsToneClass(windows: RateLimitWindow[], nowSec: number): string {
  const worst = Math.max(0, ...activeLimits(windows, nowSec).map(percentOf));
  if (worst >= 90) return 'text-destructive';
  if (worst >= 75) return 'text-amber-500';
  return 'text-muted-foreground';
}
