/**
 * Files attached to a message. Each is saved on this machine first (`coder_save_attachment`, under
 * the app's data folder, never the workspace) and the prompt names it by absolute path as
 * `@"<path>"`, which Claude Code expands in place: an image reaches the model as an image.
 */

/** Keep in step with `MAX_BYTES` in `agents/attachments.rs`, which refuses what is over it. */
export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;

/** One file waiting above the composer. */
export interface Attachment {
  id: string;
  name: string;
  size: number;
  /** Where it was saved; null while it is still being saved. */
  path: string | null;
}

/** The line that starts the files in a message; the feed and the queue read it back. */
const HEADER = 'Attached files:';
const BLOCK = /(?:^|\n+)Attached files:\n((?:@"[^"\n]+"\n?)+)\s*$/;

/**
 * The message a thread gets: what the user typed, then the files, named by path. They go last so
 * the sidebar's title (the first line of a thread's first message) is the typed text.
 */
export function composeAttachmentMessage(paths: string[], typed: string): string {
  if (paths.length === 0) return typed;
  const files = [HEADER, ...paths.map((p) => `@"${p}"`)].join('\n');
  const text = typed.trim();
  return text ? `${text}\n\n${files}` : files;
}

/** The inverse of `composeAttachmentMessage`: the typed text and the paths of the files it carried. */
export function splitAttachmentMessage(content: string): { text: string; paths: string[] } {
  const found = BLOCK.exec(content);
  if (!found) return { text: content, paths: [] };
  const paths = [...found[1].matchAll(/@"([^"\n]+)"/g)].map((m) => m[1]);
  return { text: content.slice(0, found.index), paths };
}

/**
 * Whether this device may save a file: saving is `coder.exec`, which a paired device can lack
 * while holding `agents.exec`. `null` is this PC, which holds everything.
 */
export function canSaveAttachments(deviceCaps: readonly string[] | null): boolean {
  return deviceCaps === null || deviceCaps.includes('coder.exec');
}

/** The file name at the end of a path, whichever slash it uses. */
export function attachmentName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function isImageName(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);
}

/** A queued message as one line: its text, then how many files it carries. */
export function queuedPreview(content: string): string {
  const { text, paths } = splitAttachmentMessage(content);
  if (paths.length === 0) return content;
  const files = `${paths.length} ${paths.length === 1 ? 'file' : 'files'}`;
  return text.trim() ? `${text.trim()} (+${files})` : files;
}

/** Why a file cannot be attached before it is read, or null when it can. */
export function refuseAttachment(file: { name: string; size: number }): string | null {
  if (file.size === 0) return `${file.name} is empty`;
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return `${file.name} is over the ${MAX_ATTACHMENT_BYTES / (1024 * 1024)} MB limit`;
  }
  return null;
}
