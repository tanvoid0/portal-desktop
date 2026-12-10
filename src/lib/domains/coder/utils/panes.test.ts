import { describe, expect, it } from 'vitest';
import { shortcutLabel } from './coderShortcuts';
import { isPaneActive, paneBlockedReason, paneForAction, PANES, panelOfPane } from './panes';

describe('PANES', () => {
  it('lists the four panes with a key each, no two alike', () => {
    expect(PANES.map((p) => p.label)).toEqual(['Changes', 'Browser', 'Files', 'Terminal']);
    const labels = PANES.map((p) => shortcutLabel(p.shortcut, false));
    expect(labels).toEqual(['Ctrl+Shift+D', 'Ctrl+Shift+B', 'Ctrl+Shift+F', 'Ctrl+`']);
    expect(new Set(labels).size).toBe(PANES.length);
  });

  it('maps a shortcut action back to its pane', () => {
    expect(paneForAction('paneTerminal')).toBe('terminal');
    expect(paneForAction('paneChanges')).toBe('changes');
    expect(paneForAction('palette')).toBeNull();
  });
});

describe('paneBlockedReason', () => {
  const none = { threadId: null, workspaceRoot: '' };
  const folder = { threadId: null, workspaceRoot: 'D:\\projects\\portal-desktop' };
  const session = { threadId: 't1', workspaceRoot: 'D:\\projects\\portal-desktop' };

  it('lets the browser open anywhere', () => {
    expect(paneBlockedReason('browser', none)).toBeNull();
  });

  it('needs a folder for changes and files', () => {
    expect(paneBlockedReason('changes', none)).toMatch(/project/i);
    expect(paneBlockedReason('files', { threadId: 't1', workspaceRoot: '  ' })).toMatch(/project/i);
    expect(paneBlockedReason('changes', folder)).toBeNull();
    expect(paneBlockedReason('files', folder)).toBeNull();
  });

  it('needs a session as well for the terminal', () => {
    expect(paneBlockedReason('terminal', none)).toMatch(/project/i);
    expect(paneBlockedReason('terminal', folder)).toMatch(/session/i);
    expect(paneBlockedReason('terminal', session)).toBeNull();
  });
});

describe('isPaneActive', () => {
  it('treats the Git view as the Changes pane and nothing else', () => {
    expect(panelOfPane('changes')).toBe('git-changes');
    expect(isPaneActive('changes', 'git-changes')).toBe(true);
    // The agent's own accept/reject list has its own row, not the picker's.
    expect(isPaneActive('changes', 'changes')).toBe(false);
    expect(isPaneActive('files', 'file')).toBe(false);
    expect(isPaneActive('terminal', 'terminal')).toBe(true);
    expect(isPaneActive('browser', 'chat')).toBe(false);
  });
});
