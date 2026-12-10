import { describe, expect, it } from 'vitest';
import { AGENT_MODE_ICONS, FEED_VERBOSITY_ICONS, permissionModeIcon } from './optionIcons';

describe('permissionModeIcon', () => {
  it('gives plan and accept-edits their own mark, auto or not', () => {
    const plan = permissionModeIcon('plan');
    const edits = permissionModeIcon('acceptEdits');
    expect(plan).not.toBe(edits);
    expect(permissionModeIcon('plan', true)).toBe(plan);
    expect(permissionModeIcon('acceptEdits', true)).toBe(edits);
  });

  it('marks any other auto mode apart from the asking one', () => {
    expect(permissionModeIcon('bypassPermissions', true)).not.toBe(permissionModeIcon('default'));
    expect(permissionModeIcon('default')).toBe(permissionModeIcon('something-new'));
  });
});

describe('icon tables', () => {
  it('give every feed detail and agent mode its own mark', () => {
    expect(new Set(Object.values(FEED_VERBOSITY_ICONS)).size).toBe(3);
    expect(new Set(Object.values(AGENT_MODE_ICONS)).size).toBe(5);
  });
});
