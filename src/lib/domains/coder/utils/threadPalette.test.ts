import { describe, expect, it } from 'vitest';
import type { CoderThread } from '../types.js';
import {
  moveIndex,
  PALETTE_LIMIT,
  searchThreads,
  threadStatusLabel,
  threadSubtitle,
} from './threadPalette';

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

const ids = (rows: CoderThread[]) => rows.map((r) => r.id);

describe('searchThreads', () => {
  it('with no query puts threads that need you first, then the newest', () => {
    const rows = [
      row({ id: 'old', updated_at: '2026-11-01T00:00:00Z' }),
      row({ id: 'new', updated_at: '2026-12-09T00:00:00Z' }),
      row({ id: 'wait', status: 'waiting', updated_at: '2026-10-01T00:00:00Z' }),
      row({ id: 'run', status: 'running', updated_at: '2026-10-02T00:00:00Z' }),
    ];
    expect(ids(searchThreads(rows, ''))).toEqual(['run', 'wait', 'new', 'old']);
    expect(ids(searchThreads(rows, '   '))).toEqual(['run', 'wait', 'new', 'old']);
  });

  it('needs every word to match, in any field, in any order', () => {
    const rows = [
      row({ id: 'a', title: 'Fix the build', model: 'opus' }),
      row({ id: 'b', title: 'Write docs', model: 'opus' }),
      row({ id: 'c', title: 'Fix lint', provider: 'codex', provider_label: 'Codex' }),
    ];
    expect(ids(searchThreads(rows, 'fix opus'))).toEqual(['a']);
    expect(ids(searchThreads(rows, 'opus fix'))).toEqual(['a']);
    expect(ids(searchThreads(rows, 'codex'))).toEqual(['c']);
    expect(searchThreads(rows, 'fix nothing')).toEqual([]);
  });

  it('is case-insensitive and finds a thread by its folder or full path', () => {
    const rows = [
      row({ id: 'a', title: 'x', workspace_root: 'D:\\projects\\portal-desktop' }),
      row({ id: 'b', title: 'y', workspace_root: 'D:\\projects\\blog' }),
    ];
    expect(ids(searchThreads(rows, 'PORTAL'))).toEqual(['a']);
    expect(ids(searchThreads(rows, 'projects'))).toEqual(['a', 'b']);
  });

  it('ranks a title hit above a folder hit above the rest', () => {
    const rows = [
      row({ id: 'model', title: 'Docs', model: 'build-model', workspace_root: '/w/x' }),
      row({ id: 'folder', title: 'Docs', workspace_root: '/w/build' }),
      row({ id: 'title', title: 'Fix the build', workspace_root: '/w/x' }),
    ];
    expect(ids(searchThreads(rows, 'build'))).toEqual(['title', 'folder', 'model']);
  });

  it('ranks a word at the start of a title above one inside a word', () => {
    const rows = [
      row({ id: 'inside', title: 'Prebuild cache' }),
      row({ id: 'start', title: 'Build cache' }),
      row({ id: 'later', title: 'Fix build cache' }),
    ];
    expect(ids(searchThreads(rows, 'build'))).toEqual(['start', 'later', 'inside']);
  });

  it('breaks ties by the newest', () => {
    const rows = [
      row({ id: 'old', title: 'Fix', updated_at: '2026-11-01T00:00:00Z' }),
      row({ id: 'new', title: 'Fix', updated_at: '2026-12-01T00:00:00Z' }),
    ];
    expect(ids(searchThreads(rows, 'fix'))).toEqual(['new', 'old']);
  });

  it('survives rows with no title, model or folder', () => {
    const bare = row({
      id: 'bare',
      title: '',
      model: null,
      workspace_root: '',
      provider: undefined,
    });
    expect(ids(searchThreads([bare], ''))).toEqual(['bare']);
    expect(searchThreads([bare], 'fix')).toEqual([]);
  });

  it('keeps only the best PALETTE_LIMIT', () => {
    const rows = Array.from({ length: PALETTE_LIMIT + 10 }, (_, i) => row({ id: `t${i}` }));
    expect(searchThreads(rows, '')).toHaveLength(PALETTE_LIMIT);
    expect(searchThreads(rows, 'fix', 3)).toHaveLength(3);
  });

  it('does not reorder the rows it was given', () => {
    const rows = [row({ id: 'a', updated_at: '1' }), row({ id: 'b', updated_at: '2' })];
    searchThreads(rows, '');
    expect(ids(rows)).toEqual(['a', 'b']);
  });
});

describe('threadSubtitle', () => {
  it('joins engine, model and folder, skipping what is missing', () => {
    expect(threadSubtitle(row({}))).toBe('Claude Code · sonnet · portal-desktop');
    expect(threadSubtitle(row({ model: null, workspace_root: '' }))).toBe('Claude Code');
    expect(threadSubtitle(row({ provider_label: undefined }))).toBe(
      'claude-code · sonnet · portal-desktop'
    );
  });
});

describe('threadStatusLabel', () => {
  it('words only the states that need a mark', () => {
    expect(threadStatusLabel('running')).toBe('Running');
    expect(threadStatusLabel('waiting')).toBe('Needs you');
    expect(threadStatusLabel('error')).toBe('Error');
    expect(threadStatusLabel('idle')).toBeNull();
    expect(threadStatusLabel(undefined)).toBeNull();
  });
});

describe('moveIndex', () => {
  it('wraps at both ends', () => {
    expect(moveIndex(0, 1, 3)).toBe(1);
    expect(moveIndex(2, 1, 3)).toBe(0);
    expect(moveIndex(0, -1, 3)).toBe(2);
  });

  it('stays at 0 with nothing to move over', () => {
    expect(moveIndex(0, 1, 0)).toBe(0);
    expect(moveIndex(5, -1, 0)).toBe(0);
  });
});
