import type { CoderThread } from '../types.js';
import { workspaceFolderName } from './sessionList.js';
import { isWorking } from './threadRows.js';

/** The palette shows the best matches, not the whole history: a list of 200 is the sidebar's job. */
export const PALETTE_LIMIT = 50;

const lower = (s: string | null | undefined): string => (s ?? '').toLowerCase();

/** How well one query word fits a thread: 0 = not at all, higher is better. */
function wordScore(t: CoderThread, word: string): number {
  const title = lower(t.title);
  if (title.startsWith(word) || title.includes(` ${word}`)) return 4;
  if (title.includes(word)) return 3;
  if (lower(workspaceFolderName(t.workspace_root)).includes(word)) return 2;
  const rest = [t.workspace_root, t.model, t.llm_provider, t.provider, t.provider_label];
  return rest.some((f) => lower(f).includes(word)) ? 1 : 0;
}

/** Newest first. Timestamps are ISO strings, which sort as text. */
const byRecent = (a: CoderThread, b: CoderThread): number =>
  (b.updated_at || '').localeCompare(a.updated_at || '');

/**
 * The threads a palette query finds. Every word of the query has to match somewhere (title,
 * folder, full path, model, engine); a title hit outranks a folder hit outranks the rest. With no
 * query it is the threads that need you first, then the most recent.
 */
export function searchThreads(
  rows: readonly CoderThread[],
  query: string,
  limit: number = PALETTE_LIMIT
): CoderThread[] {
  const words = lower(query).split(/\s+/).filter(Boolean);
  if (!words.length) {
    const rank = (t: CoderThread) => (isWorking(t.status) ? 0 : 1);
    return [...rows].sort((a, b) => rank(a) - rank(b) || byRecent(a, b)).slice(0, limit);
  }

  const scored: Array<{ thread: CoderThread; score: number }> = [];
  for (const thread of rows) {
    const scores = words.map((w) => wordScore(thread, w));
    if (scores.some((s) => s === 0)) continue;
    scored.push({ thread, score: scores.reduce((sum, s) => sum + s, 0) });
  }
  return scored
    .sort((a, b) => b.score - a.score || byRecent(a.thread, b.thread))
    .slice(0, limit)
    .map((s) => s.thread);
}

/** The line under a title: who runs it, on what model, in which folder. */
export function threadSubtitle(t: CoderThread): string {
  const folder = workspaceFolderName(t.workspace_root);
  return [t.provider_label ?? t.provider, t.model, folder].filter(Boolean).join(' · ');
}

/** What to tell the user about a thread that is not idle, or null for one that is. */
export function threadStatusLabel(status: string | undefined): string | null {
  switch (status) {
    case 'running':
      return 'Running';
    case 'waiting':
      return 'Needs you';
    case 'error':
      return 'Error';
    default:
      return null;
  }
}

/** The highlighted row after an arrow key, wrapping at both ends. */
export function moveIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((current + delta) % length) + length) % length;
}
