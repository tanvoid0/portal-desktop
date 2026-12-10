import { describe, expect, it } from 'vitest';
import { composerHints, hintsLine, type ComposerHintContext } from './composerHints';

const none: ComposerHintContext = {
  steer: false,
  cycleMode: false,
  mention: false,
  commands: false,
  model: false,
  permission: false,
};

describe('composerHints', () => {
  it('always lists how to send, and nothing else on a bare composer', () => {
    expect(composerHints(none, false)).toEqual([{ keys: 'Ctrl+Enter', does: 'send' }]);
  });

  it('lists every hint, in reading order, when the page can do all of them', () => {
    const all: ComposerHintContext = {
      steer: true,
      cycleMode: true,
      mention: true,
      commands: true,
      model: true,
      permission: true,
    };
    expect(hintsLine(composerHints(all, false))).toBe(
      'Ctrl+Enter send · Ctrl+Shift+Enter steer · Shift+Tab cycle mode · @ mention a file · ' +
        '/ commands · Ctrl+Shift+M model · Ctrl+Shift+P permissions'
    );
  });

  it('offers steer only while a turn runs on a provider that takes it', () => {
    expect(hintsLine(composerHints({ ...none, steer: true }, false))).toBe(
      'Ctrl+Enter send · Ctrl+Shift+Enter steer'
    );
    expect(hintsLine(composerHints(none, false))).not.toContain('steer');
  });

  it('adds only the pickers the page has', () => {
    expect(hintsLine(composerHints({ ...none, model: true }, false))).toBe(
      'Ctrl+Enter send · Ctrl+Shift+M model'
    );
    expect(hintsLine(composerHints({ ...none, permission: true }, false))).toBe(
      'Ctrl+Enter send · Ctrl+Shift+P permissions'
    );
  });

  it('writes the picker keys with the Mac symbols on a Mac', () => {
    const keys = composerHints({ ...none, model: true, permission: true }, true).map((h) => h.keys);
    expect(keys).toEqual(['Ctrl+Enter', '⌘⇧M', '⌘⇧P']);
  });
});
