import { describe, expect, it } from 'vitest';
import type { CoderThread } from '../types.js';
import {
  nextWorkingThread,
  shortcutFor,
  shortcutLabel,
  withShortcut,
  type KeyChord,
} from './coderShortcuts';

function chord(over: Partial<KeyChord>): KeyChord {
  return {
    key: 'k',
    code: 'KeyK',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    ...over,
  };
}

function row(over: Partial<CoderThread>): CoderThread {
  return {
    id: 't1',
    title: 'Fix the build',
    workspace_root: 'D:\\projects\\portal-desktop',
    project_id: null,
    model: 'sonnet',
    llm_provider: 'anthropic',
    messages: [],
    thread_kind: 'session',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-02T00:00:00Z',
    provider: 'claude-code',
    provider_label: 'Claude Code',
    status: 'idle',
    ...over,
  };
}

describe('shortcutFor', () => {
  it('maps each binding on Ctrl', () => {
    expect(shortcutFor(chord({ key: 'k' }), false)).toBe('palette');
    // With Shift held the browser reports the capital letter.
    expect(shortcutFor(chord({ key: 'O', shiftKey: true }), false)).toBe('newThread');
    expect(shortcutFor(chord({ key: 'A', shiftKey: true }), false)).toBe('working');
    expect(shortcutFor(chord({ key: 'M', shiftKey: true }), false)).toBe('model');
    expect(shortcutFor(chord({ key: 'P', shiftKey: true }), false)).toBe('permission');
  });

  it('takes Cmd on a Mac and Ctrl elsewhere, not the other', () => {
    const cmd = { ctrlKey: false, metaKey: true };
    expect(shortcutFor(chord({ key: 'k', ...cmd }), true)).toBe('palette');
    expect(shortcutFor(chord({ key: 'K', shiftKey: true, ...cmd }), true)).toBeNull();
    // Ctrl+K, Ctrl+A and Ctrl+P edit text on a Mac.
    expect(shortcutFor(chord({ key: 'k' }), true)).toBeNull();
    expect(shortcutFor(chord({ key: 'k', ctrlKey: true, metaKey: true }), true)).toBeNull();
    expect(shortcutFor(chord({ key: 'k', ...cmd }), false)).toBeNull();
  });

  it('needs the exact modifiers', () => {
    expect(shortcutFor(chord({ key: 'k', shiftKey: true }), false)).toBeNull();
    expect(shortcutFor(chord({ key: 'o', shiftKey: false }), false)).toBeNull();
    expect(shortcutFor(chord({ key: 'k', ctrlKey: false }), false)).toBeNull();
    // AltGr arrives as Ctrl+Alt and types a character on some layouts.
    expect(shortcutFor(chord({ key: 'k', altKey: true }), false)).toBeNull();
  });

  it('ignores key repeat, composition and other keys', () => {
    expect(shortcutFor(chord({ repeat: true }), false)).toBeNull();
    expect(shortcutFor(chord({ isComposing: true }), false)).toBeNull();
    expect(shortcutFor(chord({ key: 'j', code: 'KeyJ' }), false)).toBeNull();
    expect(shortcutFor(chord({ key: 'Enter', code: 'Enter' }), false)).toBeNull();
  });

  it('reads the physical key when the layout has no Latin letter', () => {
    // Cyrillic: the key that types "к" is KeyK.
    expect(shortcutFor(chord({ key: 'л', code: 'KeyK' }), false)).toBe('palette');
    expect(shortcutFor(chord({ key: 'Щ', code: 'KeyO', shiftKey: true }), false)).toBe('newThread');
    // A Latin layout wins over the key's position: on AZERTY the "A" key sits where QWERTY has Q.
    expect(shortcutFor(chord({ key: 'a', code: 'KeyQ', shiftKey: true }), false)).toBe('working');
    expect(shortcutFor(chord({ key: 'q', code: 'KeyA', shiftKey: true }), false)).toBeNull();
  });
});

describe('pane shortcuts', () => {
  it('opens the panes on Ctrl+Shift+D, B and F and on Ctrl+`', () => {
    expect(shortcutFor(chord({ key: 'D', code: 'KeyD', shiftKey: true }), false)).toBe(
      'paneChanges'
    );
    expect(shortcutFor(chord({ key: 'B', code: 'KeyB', shiftKey: true }), false)).toBe(
      'paneBrowser'
    );
    expect(shortcutFor(chord({ key: 'F', code: 'KeyF', shiftKey: true }), false)).toBe('paneFiles');
    expect(shortcutFor(chord({ key: '`', code: 'Backquote' }), false)).toBe('paneTerminal');
  });

  it('finds the backtick by its position on a layout that types something else there', () => {
    expect(shortcutFor(chord({ key: 'ё', code: 'Backquote' }), false)).toBe('paneTerminal');
    expect(shortcutFor(chord({ key: 'Dead', code: 'Backquote' }), false)).toBe('paneTerminal');
  });

  it('wants Shift for the letters and none for the backtick', () => {
    expect(shortcutFor(chord({ key: 'd', code: 'KeyD' }), false)).toBeNull();
    expect(shortcutFor(chord({ key: '~', code: 'Backquote', shiftKey: true }), false)).toBeNull();
  });

  it('takes Ctrl for the backtick on a Mac, where Cmd+` switches windows', () => {
    const cmd = { ctrlKey: false, metaKey: true };
    expect(shortcutFor(chord({ key: '`', code: 'Backquote' }), true)).toBe('paneTerminal');
    expect(shortcutFor(chord({ key: '`', code: 'Backquote', ...cmd }), true)).toBeNull();
    // The letters stay on Cmd there, like the other bindings.
    expect(shortcutFor(chord({ key: 'D', code: 'KeyD', shiftKey: true, ...cmd }), true)).toBe(
      'paneChanges'
    );
    expect(shortcutFor(chord({ key: 'D', code: 'KeyD', shiftKey: true }), true)).toBeNull();
  });
});

describe('shortcutLabel', () => {
  it('spells the keys for the platform', () => {
    expect(shortcutLabel('palette', false)).toBe('Ctrl+K');
    expect(shortcutLabel('newThread', false)).toBe('Ctrl+Shift+O');
    expect(shortcutLabel('palette', true)).toBe('⌘K');
    expect(shortcutLabel('model', true)).toBe('⌘⇧M');
    expect(shortcutLabel('paneChanges', false)).toBe('Ctrl+Shift+D');
    expect(shortcutLabel('paneTerminal', false)).toBe('Ctrl+`');
    expect(shortcutLabel('paneTerminal', true)).toBe('⌃`');
  });

  it('puts the label after a tooltip, or stands in for a missing one', () => {
    const label = shortcutLabel('permission');
    expect(withShortcut('Accept edits', 'permission')).toBe(`Accept edits (${label})`);
    expect(withShortcut(undefined, 'permission')).toBe(label);
    expect(withShortcut('', 'permission')).toBe(label);
  });
});

describe('nextWorkingThread', () => {
  it('is null when nothing is working', () => {
    expect(
      nextWorkingThread([row({ id: 'a' }), row({ id: 'b', status: 'error' })], 'a')
    ).toBeNull();
    expect(nextWorkingThread([], null)).toBeNull();
  });

  it('starts with the oldest working thread when the open one is not working', () => {
    const rows = [
      row({ id: 'idle' }),
      row({ id: 'new-run', status: 'running', created_at: '2026-12-05T00:00:00Z' }),
      row({ id: 'old-run', status: 'running', created_at: '2026-12-01T00:00:00Z' }),
    ];
    expect(nextWorkingThread(rows, 'idle')?.id).toBe('old-run');
    expect(nextWorkingThread(rows, null)?.id).toBe('old-run');
  });

  it('moves on from the open working thread and wraps', () => {
    const rows = [
      row({ id: 'a', status: 'running', created_at: '2026-12-01T00:00:00Z' }),
      row({ id: 'b', status: 'waiting', created_at: '2026-12-02T00:00:00Z' }),
      row({ id: 'c', status: 'running', created_at: '2026-12-03T00:00:00Z' }),
    ];
    expect(nextWorkingThread(rows, 'a')?.id).toBe('b');
    expect(nextWorkingThread(rows, 'b')?.id).toBe('c');
    expect(nextWorkingThread(rows, 'c')?.id).toBe('a');
  });

  it('does not reorder as a running thread streams', () => {
    const at = (a: string, b: string, c: string) => [
      row({ id: 'a', status: 'running', created_at: '2026-12-01T00:00:00Z', updated_at: a }),
      row({ id: 'b', status: 'running', created_at: '2026-12-02T00:00:00Z', updated_at: b }),
      row({ id: 'c', status: 'running', created_at: '2026-12-03T00:00:00Z', updated_at: c }),
    ];
    // Whichever was written to last, a, b, c are visited in turn.
    expect(
      nextWorkingThread(
        at('2026-12-09T00:00:00Z', '2026-12-02T00:00:00Z', '2026-12-03T00:00:00Z'),
        'a'
      )?.id
    ).toBe('b');
    expect(
      nextWorkingThread(
        at('2026-12-01T00:00:00Z', '2026-12-09T00:00:00Z', '2026-12-03T00:00:00Z'),
        'b'
      )?.id
    ).toBe('c');
    expect(
      nextWorkingThread(
        at('2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', '2026-12-09T00:00:00Z'),
        'c'
      )?.id
    ).toBe('a');
  });

  it('hands back the open thread when it is the only one working', () => {
    const rows = [row({ id: 'only', status: 'running' }), row({ id: 'idle' })];
    expect(nextWorkingThread(rows, 'only')?.id).toBe('only');
  });
});
