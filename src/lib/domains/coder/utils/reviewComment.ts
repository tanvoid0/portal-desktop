/** One review comment on a few lines of a diff, waiting to be sent with the next message. */
export interface ReviewComment {
  id: string;
  path: string;
  /** Where in the file, in words: "lines 12-14". */
  where: string;
  /** The selected lines as the diff shows them (`+added`, `-removed`, ` unchanged`). */
  excerpt: string[];
  text: string;
}

/** Longer than this, an excerpt keeps its first lines: the range already says where it was. */
export const MAX_EXCERPT_LINES = 20;

/** A fence longer than any run of backticks inside, so the code cannot close it early. */
function fenceFor(lines: string[]): string {
  const longest = Math.max(
    0,
    ...lines.map((l) => Math.max(0, ...(l.match(/`+/g) ?? []).map((m) => m.length)))
  );
  return '`'.repeat(Math.max(3, longest + 1));
}

function block(c: ReviewComment, n: number): string {
  const shown = c.excerpt.slice(0, MAX_EXCERPT_LINES);
  const more = c.excerpt.length - shown.length;
  const body = more > 0 ? [...shown, `… ${more} more line${more === 1 ? '' : 's'}`] : shown;
  const fence = fenceFor(body);
  const place = c.where ? `${c.path}, ${c.where}` : c.path;
  return [`${n}. ${place}`, `${fence}diff`, ...body, fence, c.text.trim()].join('\n');
}

/**
 * The message a thread gets: the review comments first, each with the lines it is about, then
 * what the user typed. One message, so the agent answers all of it in one turn.
 */
export function composeReviewMessage(comments: ReviewComment[], typed: string): string {
  if (comments.length === 0) return typed;
  const head =
    comments.length === 1
      ? 'A review comment on your changes:'
      : `${comments.length} review comments on your changes:`;
  const tail = typed.trim();
  return [head, ...comments.map((c, i) => block(c, i + 1)), ...(tail ? [tail] : [])].join('\n\n');
}

/** Folder paths compare the same however the caller spelled them: slashes, trailing slash, case. */
export function reviewKey(workspaceRoot: string): string {
  return workspaceRoot.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}
