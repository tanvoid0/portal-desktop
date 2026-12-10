import { shortcutLabel } from './coderShortcuts.js';

/** What the composer can do right now; each hint shows only where its key does something. */
export interface ComposerHintContext {
  /** A turn is running and its provider takes a message into it, so Ctrl+Shift+Enter steers. */
  steer: boolean;
  /** The agent-mode chip is there, so Shift+Tab cycles it. */
  cycleMode: boolean;
  /** There is a folder to search, so `@` mentions a file. */
  mention: boolean;
  /** The `/` menu has something to list. */
  commands: boolean;
  /** The model picker is on this page (Ctrl+Shift+M opens it). */
  model: boolean;
  /** The permission picker is on this page (Ctrl+Shift+P opens it). */
  permission: boolean;
}

/** One line of the footer: the keys, then what they do. */
export interface ComposerHint {
  keys: string;
  does: string;
}

/** The hints for the composer footer, in the order they read: sending, typing aids, then the pickers. */
export function composerHints(ctx: ComposerHintContext, mac?: boolean): ComposerHint[] {
  const hints: ComposerHint[] = [{ keys: 'Ctrl+Enter', does: 'send' }];
  if (ctx.steer) hints.push({ keys: 'Ctrl+Shift+Enter', does: 'steer' });
  if (ctx.cycleMode) hints.push({ keys: 'Shift+Tab', does: 'cycle mode' });
  if (ctx.mention) hints.push({ keys: '@', does: 'mention a file' });
  if (ctx.commands) hints.push({ keys: '/', does: 'commands' });
  if (ctx.model) hints.push({ keys: shortcutLabel('model', mac), does: 'model' });
  if (ctx.permission) hints.push({ keys: shortcutLabel('permission', mac), does: 'permissions' });
  return hints;
}

/** The hints as one line: "Ctrl+Enter send · Shift+Tab cycle mode · Ctrl+Shift+M model". */
export function hintsLine(hints: readonly ComposerHint[]): string {
  return hints.map((h) => `${h.keys} ${h.does}`).join(' · ');
}
