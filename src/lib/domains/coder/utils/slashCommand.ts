/** The `/command` being typed at the start of a message, the commands it can name, and what picking one does. */

import { replaceWord } from './fileMention.js';
import type { ShortcutAction } from './coderShortcuts.js';

/** Where a command comes from: this app, a file Claude Code reads, or Claude Code's own list for the thread. */
export type SlashSource = 'app' | 'command' | 'skill' | 'cli';

export interface SlashEntry {
  /** What follows the `/`: `model`, `review`, `team:review`. */
  name: string;
  description: string;
  source: SlashSource;
  /** For a file's command: whose folder it sits in. */
  scope?: 'project' | 'user';
  /** For this app's own command: the shortcut action it runs. */
  action?: ShortcutAction;
}

export interface SlashTrigger {
  /** What was typed after the `/`, up to the caret. */
  query: string;
  /** Always 0: a command is only the first word of the message. Kept so it reads like a mention. */
  start: 0;
  /** Where the word ends. */
  end: number;
}

/** Most commands the menu lists. */
export const SLASH_LIMIT = 20;

/** The app's own commands, one per thing a shortcut already does. */
export const APP_COMMANDS: readonly SlashEntry[] = [
  { name: 'model', description: 'Pick the model', source: 'app', action: 'model' },
  {
    name: 'permissions',
    description: 'Change what the agent may do without asking',
    source: 'app',
    action: 'permission',
  },
  { name: 'new', description: 'Start a new thread', source: 'app', action: 'newThread' },
  { name: 'threads', description: 'Find a thread', source: 'app', action: 'palette' },
  {
    name: 'working',
    description: 'Jump to a thread that is working',
    source: 'app',
    action: 'working',
  },
];

const SPACE = /\s/;
const SEPARATOR = /[\\/]/;

/**
 * The command the caret is in: a `/` that opens the message, with no space between it and the
 * caret. `/usr/bin` is a path, not a command, and a `/` anywhere else is just a slash.
 */
export function findSlashCommand(text: string, caret: number): SlashTrigger | null {
  if (caret < 1 || caret > text.length || text[0] !== '/') return null;
  let end = 1;
  while (end < text.length && !SPACE.test(text[end])) end += 1;
  // The caret must still be inside the first word, and past the `/`.
  if (caret > end) return null;
  if (SEPARATOR.test(text.slice(1, end))) return null;
  return { query: text.slice(1, caret), start: 0, end };
}

/** The entries the backend sent, checked: a row that does not look right is dropped. */
export function toSlashEntries(raw: unknown): SlashEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: SlashEntry[] = [];
  for (const row of raw as unknown[]) {
    if (typeof row !== 'object' || row === null) continue;
    const r = row as Record<string, unknown>;
    if (typeof r.name !== 'string' || !r.name) continue;
    if (r.kind !== 'command' && r.kind !== 'skill') continue;
    out.push({
      name: r.name,
      description: typeof r.description === 'string' ? r.description : '',
      source: r.kind,
      scope: r.scope === 'user' ? 'user' : 'project',
    });
  }
  return out;
}

/**
 * The commands Claude Code lists for a thread (its built-ins such as `compact`, a plugin's
 * commands and skills, and the folders' ones too) as entries. A name that `known` already has is
 * left out, so this app's own command or the file's entry, which carries a description, wins.
 */
export function cliEntries(
  names: readonly string[] | undefined,
  known: readonly SlashEntry[]
): SlashEntry[] {
  const seen = new Set(known.map((e) => e.name));
  const out: SlashEntry[] = [];
  for (const name of names ?? []) {
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, description: '', source: 'cli' });
  }
  return out;
}

function isSubsequence(needle: string, hay: string): boolean {
  let at = 0;
  for (const c of hay) if (c === needle[at] && ++at === needle.length) return true;
  return needle.length === 0;
}

/** How well `entry` fits `query` (lower case), lower is better; null when it does not fit. */
function rank(entry: SlashEntry, query: string): number | null {
  if (!query) return 0;
  const name = entry.name.toLowerCase();
  if (name === query) return 0;
  if (name.startsWith(query)) return 1;
  // `team:review` answers to "review".
  if (name.split(':').some((part) => part.startsWith(query))) return 2;
  if (name.includes(query)) return 3;
  if (entry.description.toLowerCase().includes(query)) return 4;
  return isSubsequence(query, name) ? 5 : null;
}

/**
 * The entries a query finds, best first. Equal fits keep the order they came in, which lists the
 * app's commands first, then the project's, then the user's; a typed query also prefers the
 * shorter name, the closer fit.
 */
export function matchCommands(
  entries: readonly SlashEntry[],
  query: string,
  limit: number = SLASH_LIMIT
): SlashEntry[] {
  const q = query.trim().toLowerCase();
  const hits: Array<{ entry: SlashEntry; fit: number }> = [];
  for (const entry of entries) {
    const fit = rank(entry, q);
    if (fit !== null) hits.push({ entry, fit });
  }
  hits.sort((a, b) => a.fit - b.fit || (q ? a.entry.name.length - b.entry.name.length : 0));
  return hits.slice(0, limit).map((h) => h.entry);
}

/** The message with the typed word replaced by `/name`, and where the caret goes. */
export function insertCommand(
  text: string,
  trigger: Pick<SlashTrigger, 'start' | 'end'>,
  name: string
): { text: string; caret: number } {
  return replaceWord(text, trigger, `/${name}`);
}

/** The message without the typed `/word` (and the space after it): the app's command runs instead of being sent. */
export function dropCommand(
  text: string,
  trigger: Pick<SlashTrigger, 'end'>
): { text: string; caret: number } {
  return { text: text.slice(trigger.end).replace(/^ /, ''), caret: 0 };
}
