import { describe, expect, it } from 'vitest';
import type { BackendInfo } from '../generated/BackendInfo';
import { emptyView } from '$lib/domains/threads/utils/reducer';
import {
  canSwitchProvider,
  offersSwitch,
  providerLabel,
  switchConfirmMessage,
  switchTargets,
} from './switchProvider';

const backend = (id: string, display_name: string, available = true): BackendInfo => ({
  id,
  display_name,
  available,
  models: [],
});

const backends = [
  backend('claude-code', 'Claude Code'),
  backend('antigravity', 'Antigravity'),
  backend('cursor', 'Cursor', false),
  backend('codex', 'Codex'),
];

describe('switchTargets', () => {
  it('offers the installed backends that are not hidden, and the open one', () => {
    expect(switchTargets(backends, 'claude-code').map((t) => t.id)).toEqual([
      'claude-code',
      'antigravity',
    ]);
  });

  it('keeps the open backend even when it is not installed or is hidden', () => {
    expect(switchTargets(backends, 'cursor').map((t) => t.id)).toEqual([
      'claude-code',
      'antigravity',
      'cursor',
    ]);
    expect(switchTargets(backends, 'codex').map((t) => t.id)).toEqual([
      'claude-code',
      'antigravity',
      'codex',
    ]);
  });

  it('names each by its display name', () => {
    expect(switchTargets(backends, 'claude-code')[1]).toEqual({
      id: 'antigravity',
      label: 'Antigravity',
    });
  });

  it('offers a switch only where another backend is on the list', () => {
    expect(offersSwitch(switchTargets(backends, 'claude-code'), 'claude-code')).toBe(true);
    const alone = switchTargets([backend('claude-code', 'Claude Code')], 'claude-code');
    expect(offersSwitch(alone, 'claude-code')).toBe(false);
    expect(offersSwitch(switchTargets([], 'claude-code'), 'claude-code')).toBe(false);
  });
});

describe('canSwitchProvider', () => {
  const view = (over: Partial<ReturnType<typeof emptyView>>) => ({ ...emptyView(), ...over });

  it('is allowed between turns, and after a failed one', () => {
    expect(canSwitchProvider(view({ status: 'idle' }))).toBe(true);
    expect(canSwitchProvider(view({ status: 'error' }))).toBe(true);
  });

  it('is not allowed while a turn runs or waits', () => {
    expect(canSwitchProvider(view({ status: 'running' }))).toBe(false);
    expect(canSwitchProvider(view({ status: 'waiting' }))).toBe(false);
  });

  it('is not allowed with an approval or a host request open', () => {
    const approval = { call_id: 'c1' } as ReturnType<typeof emptyView>['approvals'][number];
    const host = { call_id: 'h1', kind: 'ask', payload: null } as ReturnType<
      typeof emptyView
    >['hostRequests'][number];
    expect(canSwitchProvider(view({ approvals: [approval] }))).toBe(false);
    expect(canSwitchProvider(view({ hostRequests: [host] }))).toBe(false);
  });

  it('is not allowed before the thread has loaded', () => {
    expect(canSwitchProvider(null)).toBe(false);
  });
});

describe('providerLabel and the confirmation', () => {
  it('uses the display name, the id where the list does not have it', () => {
    expect(providerLabel(backends, 'antigravity')).toBe('Antigravity');
    expect(providerLabel(backends, 'gone')).toBe('gone');
    expect(providerLabel([], 'antigravity')).toBe('antigravity');
  });

  it('says what carries over and what does not', () => {
    expect(switchConfirmMessage('Antigravity')).toBe(
      'Continue this conversation on Antigravity? Antigravity gets the earlier conversation as text, not the tool state or reasoning.'
    );
  });
});
