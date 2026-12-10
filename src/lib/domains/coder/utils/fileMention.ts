/** The `@file` mention being typed in the composer, and what picking a file puts in its place. */

export interface Mention {
  /** What was typed after the `@`, up to the caret. */
  query: string;
  /** Where the `@` sits, and where its word ends: the span a pick replaces. */
  start: number;
  end: number;
}

/** Most files the menu lists. */
export const MENTION_LIMIT = 8;

const SPACE = /\s/;

/**
 * The mention the caret is in: an `@` that starts a word, with no space between it and the caret.
 * `a@b` (an address) and an `@` the caret has not passed are not mentions.
 */
export function findMention(text: string, caret: number): Mention | null {
  if (caret < 1 || caret > text.length) return null;
  let start = caret;
  while (start > 0 && !SPACE.test(text[start - 1])) start -= 1;
  if (text[start] !== '@') return null;
  let end = caret;
  while (end < text.length && !SPACE.test(text[end])) end += 1;
  return { query: text.slice(start + 1, caret), start, end };
}

/** How a file is written in the message: `@path`, quoted when the path holds a space. */
export function mentionText(path: string): string {
  return SPACE.test(path) ? `@"${path}"` : `@${path}`;
}

/**
 * The text with the span `start`..`end` replaced by `word`, and where the caret goes: after the
 * word and the space that separates it from what follows (added when there is none).
 */
export function replaceWord(
  text: string,
  span: { start: number; end: number },
  word: string
): { text: string; caret: number } {
  const after = text.slice(span.end);
  const before = text.slice(0, span.start) + word;
  if (after.startsWith(' ')) return { text: before + after, caret: before.length + 1 };
  // Another kind of whitespace already separates it; otherwise add the space a word needs.
  if (SPACE.test(after.charAt(0))) return { text: before + after, caret: before.length };
  return { text: `${before} ${after}`, caret: before.length + 1 };
}

/** The text with the mention replaced by `path`, and where the caret goes (after the mention). */
export function applyMention(
  text: string,
  mention: Mention,
  path: string
): { text: string; caret: number } {
  return replaceWord(text, mention, mentionText(path));
}

/** A path as the menu shows it: the file name, and the folder it sits in. */
export function splitPath(path: string): { name: string; dir: string } {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? { name: path, dir: '' } : { name: path.slice(cut + 1), dir: path.slice(0, cut) };
}
