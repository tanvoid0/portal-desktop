import { describe, expect, it } from 'vitest';
import type { ThreadSummary } from '$lib/domains/threads/generated';
import {
  engineOptions,
  isListed,
  isWorking,
  providerLabel,
  summaryToRow,
  workingIds,
} from './threadRows';

const backends = [{ id: 'claude-code', display_name: 'Claude Code' }];

function summary(over: Partial<ThreadSummary>): ThreadSummary {
  return {
    id: 't1',
    provider: 'portal',
    kind: 'session',
    title: 'Fix the build',
    workspace_root: '/w/app',
    project_id: 7,
    model: 'm',
    llm_provider: 'anthropic',
    status: 'idle',
    last_seq: 3,
    message_count: 4,
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-02T00:00:00Z',
    ...over,
  };
}

describe('providerLabel', () => {
  it('names the Agent Platform, a known backend, and falls back to the id', () => {
    expect(providerLabel('portal', backends)).toBe('Agent Platform');
    expect(providerLabel('claude-code', backends)).toBe('Claude Code');
    expect(providerLabel('codex', backends)).toBe('codex');
  });
});

describe('summaryToRow', () => {
  it('carries the provider, its label, status and count onto the row', () => {
    const row = summaryToRow(summary({ provider: 'claude-code', status: 'waiting' }), backends);
    expect(row).toMatchObject({
      id: 't1',
      title: 'Fix the build',
      workspace_root: '/w/app',
      project_id: 7,
      thread_kind: 'session',
      message_count: 4,
      provider: 'claude-code',
      provider_label: 'Claude Code',
      status: 'waiting',
    });
  });

  it('keeps a coordinator kind and treats an unknown kind as a session', () => {
    expect(summaryToRow(summary({ kind: 'coordinator' })).thread_kind).toBe('coordinator');
    expect(summaryToRow(summary({ kind: 'weird' })).thread_kind).toBe('session');
  });
});

describe('isListed', () => {
  it('hides a sub-agent thread and lists sessions and coordinators', () => {
    expect(isListed({ kind: 'sub-agent' })).toBe(false);
    expect(isListed({ kind: 'session' })).toBe(true);
    expect(isListed({ kind: 'coordinator' })).toBe(true);
  });
});

describe('working threads', () => {
  it('counts running and waiting, not idle or error', () => {
    expect(['running', 'waiting'].every(isWorking)).toBe(true);
    expect(['idle', 'error', undefined].some(isWorking)).toBe(false);
  });

  it('collects the ids of working rows', () => {
    const rows = [
      summaryToRow(summary({ id: 'a', status: 'running' })),
      summaryToRow(summary({ id: 'b', status: 'idle' })),
      summaryToRow(summary({ id: 'c', status: 'waiting', provider: 'codex' })),
    ];
    expect([...workingIds(rows)]).toEqual(['a', 'c']);
  });
});

describe('engineOptions', () => {
  it('lists only providers that have threads, with counts, in first-seen order', () => {
    const rows = [
      summaryToRow(summary({ id: 'a', provider: 'claude-code' }), backends),
      summaryToRow(summary({ id: 'b', provider: 'portal' }), backends),
      summaryToRow(summary({ id: 'c', provider: 'claude-code' }), backends),
    ];
    expect(engineOptions(rows)).toEqual([
      { value: 'claude-code', label: 'Claude Code', count: 2 },
      { value: 'portal', label: 'Agent Platform', count: 1 },
    ]);
  });
});
