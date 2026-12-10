import type { CoderThread } from '../types.js';
import { isWorking } from './threadRows.js';

/** What a coder-page shortcut does. The page that mounts the handler says how each one is carried out. */
export type ShortcutAction = 'palette' | 'newThread' | 'model' | 'permission' | 'working';

interface Binding {
  action: ShortcutAction;
  /** The letter, lower case. Every binding takes Ctrl (Cmd on a Mac). */
  key: string;
  shift: boolean;
}

// Ctrl+Shift+letter, not Alt+letter: on a Mac Option+letter types a character into the composer.
// Not Ctrl+Shift+U: GTK takes it for Unicode input on Linux. The desktop app's webview leaves these
// keys to the page; opened in a browser (the dev preview), that browser keeps some of them for itself
// (Chrome: Ctrl+Shift+A and M), so a few do nothing there.
const BINDINGS: readonly Binding[] = [
  { action: 'palette', key: 'k', shift: false },
  { action: 'working', key: 'a', shift: true },
  { action: 'newThread', key: 'o', shift: true },
  { action: 'model', key: 'm', shift: true },
  { action: 'permission', key: 'p', shift: true },
];

/** The part of a keyboard event that picks a binding, so a test can pass a plain object. */
export type KeyChord = Pick<
  KeyboardEvent,
  'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing'
>;

/** True on a Mac, where the shortcut is written with ⌘ and the key event carries `metaKey`. */
export function isMacPlatform(): boolean {
  return typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform ?? '');
}

/**
 * The letter a key press stands for. `key` follows the layout, so it is the printed letter on
 * AZERTY or Dvorak, which is what the user means; on a Cyrillic or Greek layout it is not a
 * Latin letter at all, and the physical key (`code`, "KeyK") says which one was pressed.
 */
function letterOf(e: Pick<KeyChord, 'key' | 'code'>): string {
  const key = e.key.toLowerCase();
  if (/^[a-z]$/.test(key)) return key;
  const fromCode = /^Key([A-Z])$/.exec(e.code);
  return fromCode ? fromCode[1].toLowerCase() : key;
}

/**
 * The action a key press asks for, or null when it is not one of ours. It takes Cmd on a Mac and
 * Ctrl elsewhere, and not the other: on a Mac Ctrl+K, Ctrl+A and Ctrl+P are text editing keys.
 */
export function shortcutFor(e: KeyChord, mac: boolean = isMacPlatform()): ShortcutAction | null {
  if (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return null;
  if (e.altKey || e.repeat || e.isComposing) return null;
  const key = letterOf(e);
  return BINDINGS.find((b) => b.key === key && b.shift === e.shiftKey)?.action ?? null;
}

/** The shortcut as the user types it: "Ctrl+Shift+O", or "⌘⇧O" on a Mac. */
export function shortcutLabel(action: ShortcutAction, mac: boolean = isMacPlatform()): string {
  const b = BINDINGS.find((x) => x.action === action);
  if (!b) return '';
  const letter = b.key.toUpperCase();
  return mac ? `⌘${b.shift ? '⇧' : ''}${letter}` : `Ctrl+${b.shift ? 'Shift+' : ''}${letter}`;
}

/** A control's tooltip with its shortcut after it: "Provider and model (Ctrl+Shift+M)". */
export function withShortcut(text: string | undefined, action: ShortcutAction): string {
  const label = shortcutLabel(action);
  return text ? `${text} (${label})` : label;
}

/**
 * The thread "jump to Working" opens: the one after the open thread among the working threads,
 * wrapping. Null when none works. The open thread itself comes back when it is the only one, so
 * the caller can say so. The order is by creation, which never changes: a running thread's
 * `updated_at` moves with every message, and stepping through that order could bounce between two
 * threads and never reach the third.
 */
export function nextWorkingThread(
  rows: readonly CoderThread[],
  openId: string | null | undefined
): CoderThread | null {
  const working = rows
    .filter((t) => isWorking(t.status))
    .sort(
      (a, b) => (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id)
    );
  if (!working.length) return null;
  const at = working.findIndex((t) => t.id === openId);
  return working[(at + 1) % working.length];
}
