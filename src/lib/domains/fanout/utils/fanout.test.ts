import { describe, expect, it } from 'vitest';
import type { BackendInfo } from '$lib/domains/agents/generated/BackendInfo';
import type { FanoutGroup, FanoutMember, FanoutMemberState } from '../generated';
import {
  DEFAULT_MODEL_VALUE,
  defaultRows,
  fanoutPath,
  fanoutProviders,
  groupUncommittedNotice,
  isGroupDone,
  isGroupGone,
  isLongPrompt,
  memberBadge,
  memberLabel,
  memberParts,
  modelCount,
  modelOptions,
  needsPolling,
  notKept,
  promptHeadline,
  repoName,
  repoProblem,
  toSpecs,
  uncommittedNotice,
  validateMembers,
  wideColumns,
  type MemberRow,
} from './fanout';

const backend = (id: string, display_name: string, available = true): BackendInfo => ({
  id,
  display_name,
  available,
  models: [
    { id: 'sonnet', label: 'Sonnet' },
    { id: 'claude-x[1m]', label: 'X 1M' },
  ],
});

const backends = [
  backend('claude-code', 'Claude Code'),
  backend('cursor', 'Cursor', false),
  backend('antigravity', 'Antigravity'),
  backend('codex', 'Codex'),
];

const row = (id: string, backendId: string, model: string | null = null): MemberRow => ({
  id,
  backendId,
  model,
});

const member = (id: string, state: FanoutMemberState): FanoutMember => ({
  id,
  group_id: 'g1',
  position: 0,
  backend_id: 'claude-code',
  model: null,
  branch: `fanout/${id}`,
  worktree_path: `C:\\wt\\${id}`,
  session_id: `s-${id}`,
  state,
  error: null,
});

const group = (states: FanoutMemberState[], dirty = 0): FanoutGroup => ({
  id: 'g1',
  repo_root: 'C:\\code\\portal',
  prompt: 'Add a dark mode',
  base_ref: 'HEAD',
  base_sha: '0123456789abcdef0123456789abcdef01234567',
  dirty_files: dirty,
  created_at: '2026-12-11T10:00:00Z',
  members: states.map((s, i) => member(`m${i}`, s)),
});

describe('fanoutProviders', () => {
  it('offers the installed backends that are not hidden', () => {
    expect(fanoutProviders(backends)).toEqual([
      { id: 'claude-code', label: 'Claude Code' },
      { id: 'antigravity', label: 'Antigravity' },
    ]);
  });

  it('offers nothing when no CLI is installed', () => {
    expect(fanoutProviders([backend('cursor', 'Cursor', false)])).toEqual([]);
    expect(fanoutProviders([])).toEqual([]);
  });
});

describe('modelOptions', () => {
  it('lists the default first, then the provider models with their custom ids', () => {
    expect(modelOptions(backends, 'claude-code', 'Default model')).toEqual([
      { value: DEFAULT_MODEL_VALUE, label: 'Default model' },
      { value: 'sonnet', label: 'Sonnet' },
      { value: 'claude-x[1m]', label: 'X 1M' },
    ]);
  });

  it('is the default alone for a provider the list does not have', () => {
    expect(modelOptions(backends, 'nope', 'Default model')).toEqual([
      { value: DEFAULT_MODEL_VALUE, label: 'Default model' },
    ]);
  });
});

describe('defaultRows', () => {
  it('starts on the first two providers', () => {
    const rows = defaultRows(fanoutProviders(backends));
    expect(rows.map((r) => r.backendId)).toEqual(['claude-code', 'antigravity']);
    expect(rows.every((r) => r.model === null)).toBe(true);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  });

  it('runs the one provider twice, and has no rows without one', () => {
    expect(
      defaultRows([{ id: 'claude-code', label: 'Claude Code' }]).map((r) => r.backendId)
    ).toEqual(['claude-code', 'claude-code']);
    expect(defaultRows([])).toEqual([]);
  });
});

describe('validateMembers', () => {
  it('needs 2 to 4 models', () => {
    expect(validateMembers([row('a', 'claude-code')])).toMatch(/at least 2/);
    expect(validateMembers([row('a', 'claude-code'), row('b', 'claude-code')])).toBeNull();
    const five = ['a', 'b', 'c', 'd', 'e'].map((id) => row(id, 'claude-code'));
    expect(validateMembers(five.slice(0, 4))).toBeNull();
    expect(validateMembers(five)).toMatch(/at most 4/);
  });

  it('wants a provider on every row', () => {
    expect(validateMembers([row('a', 'claude-code'), row('b', '')])).toMatch(/provider/);
    expect(validateMembers([row('a', 'claude-code'), row('b', '  ')])).toMatch(/provider/);
  });
});

describe('toSpecs', () => {
  it('sends the default model as null and a picked or custom id as it is', () => {
    expect(
      toSpecs([
        row('a', 'claude-code', DEFAULT_MODEL_VALUE),
        row('b', 'claude-code', 'claude-x[1m]'),
        row('c', 'antigravity', ' '),
        row('d', 'antigravity'),
      ])
    ).toEqual([
      { backend_id: 'claude-code', model: null },
      { backend_id: 'claude-code', model: 'claude-x[1m]' },
      { backend_id: 'antigravity', model: null },
      { backend_id: 'antigravity', model: null },
    ]);
  });
});

describe('repoProblem', () => {
  const info = {
    is_repo: true,
    has_commits: true,
    branch: 'main',
    head: 'abcd1234',
    dirty_files: 0,
  };

  it('blocks a folder that is not a repository root, or has no commit', () => {
    expect(repoProblem({ ...info, is_repo: false, has_commits: false })).toMatch(/not the root/);
    expect(repoProblem({ ...info, has_commits: false })).toMatch(/no commit/);
  });

  it('lets a repository with a commit through, whatever is uncommitted', () => {
    expect(repoProblem(info)).toBeNull();
    expect(repoProblem({ ...info, dirty_files: 7 })).toBeNull();
  });
});

describe('uncommittedNotice', () => {
  it('names the count, the commit and the branch', () => {
    expect(uncommittedNotice(3, 'abcd1234', 'main')).toBe(
      '3 uncommitted files will not be in the copies: each model starts from abcd1234 on main.'
    );
    expect(uncommittedNotice(1, 'abcd1234', null)).toBe(
      '1 uncommitted file will not be in the copies: each model starts from abcd1234.'
    );
    expect(uncommittedNotice(2, null, null)).toMatch(/starts from the last commit/);
  });

  it('is silent when nothing is uncommitted', () => {
    expect(uncommittedNotice(0, 'abcd1234', 'main')).toBeNull();
  });

  it('reads the same on a group, from its own commit', () => {
    expect(groupUncommittedNotice(group(['active', 'active'], 2))).toBe(
      '2 uncommitted files in the repository were not copied: each model started from 01234567.'
    );
    expect(groupUncommittedNotice(group(['active', 'active']))).toBeNull();
  });
});

describe('text helpers', () => {
  it('names the repository by its folder', () => {
    expect(repoName('C:\\code\\portal')).toBe('portal');
    expect(repoName('/home/me/portal/')).toBe('portal');
  });

  it('cuts a prompt to its first line', () => {
    expect(promptHeadline('\n  Add a dark mode\nthen test it')).toBe('Add a dark mode');
    expect(promptHeadline('x'.repeat(30), 10)).toBe(`${'x'.repeat(9)}…`);
    expect(promptHeadline('')).toBe('');
  });

  it('folds a long prompt only', () => {
    expect(isLongPrompt('short')).toBe(false);
    expect(isLongPrompt('a\nb\nc\nd')).toBe(true);
    expect(isLongPrompt('x'.repeat(400))).toBe(true);
  });

  it('counts models', () => {
    expect(modelCount(group(['active', 'active', 'active']))).toBe('3 models');
    expect(modelCount(group(['active']))).toBe('1 model');
  });

  it('builds the compare path', () => {
    expect(fanoutPath('g 1')).toBe('/ai/coder/fanout/g%201');
  });

  it('keeps the wide column count to the members', () => {
    expect(wideColumns(2)).toBe('2xl:grid-cols-2');
    expect(wideColumns(3)).toBe('2xl:grid-cols-3');
    expect(wideColumns(4)).toBe('2xl:grid-cols-4');
  });
});

describe('memberLabel', () => {
  it('reads provider and model as the list names them', () => {
    expect(memberLabel({ backend_id: 'claude-code', model: 'sonnet' }, backends)).toBe(
      'Claude Code · Sonnet'
    );
  });

  it('falls back to the id for a model or provider the list lacks, and to the default', () => {
    expect(memberLabel({ backend_id: 'claude-code', model: 'typed-id' }, backends)).toBe(
      'Claude Code · typed-id'
    );
    expect(memberLabel({ backend_id: 'gone', model: null }, backends)).toBe('gone · Default model');
  });
});

describe('memberParts', () => {
  it('splits the label into provider and model', () => {
    expect(memberParts({ backend_id: 'antigravity', model: null }, backends)).toEqual({
      provider: 'Antigravity',
      model: 'Default model',
    });
  });
});

describe('isGroupGone', () => {
  it('recognises the backend saying the comparison is not there', () => {
    expect(isGroupGone('fan-out not found')).toBe(true);
    expect(isGroupGone('database is locked')).toBe(false);
  });
});

describe('group state', () => {
  it('is done only when every copy left is kept', () => {
    expect(isGroupDone(group(['kept']))).toBe(true);
    expect(isGroupDone(group(['kept', 'active']))).toBe(false);
    expect(isGroupDone(group(['kept', 'discarding']))).toBe(false);
    expect(isGroupDone(group(['starting', 'starting']))).toBe(false);
  });

  it('polls while a copy is being made or removed', () => {
    expect(needsPolling(group(['starting', 'active']))).toBe(true);
    expect(needsPolling(group(['active', 'discarding']))).toBe(true);
    expect(needsPolling(group(['active', 'kept']))).toBe(false);
    expect(needsPolling(undefined)).toBe(false);
  });

  it('does not poll a discard that stopped with an error: it waits for Retry', () => {
    const stuck = group(['active', 'discarding']);
    stuck.members[1] = { ...stuck.members[1], error: 'the worktree is in use' };
    expect(needsPolling(stuck)).toBe(false);
  });

  it('lists the copies that are not kept', () => {
    expect(notKept(group(['kept', 'active', 'discarding'])).map((m) => m.id)).toEqual(['m1', 'm2']);
  });
});

describe('memberBadge', () => {
  it('follows the copy first, then its live thread', () => {
    expect(memberBadge('kept', false, 'running').label).toBe('Kept');
    expect(memberBadge('starting', false, null).label).toBe('Starting');
    expect(memberBadge('discarding', false, null).label).toBe('Discarding');
    expect(memberBadge('discarding', true, null)).toEqual({
      label: 'Could not discard',
      variant: 'destructive',
    });
    expect(memberBadge('active', false, 'running').label).toBe('Running');
    expect(memberBadge('active', false, 'waiting').label).toBe('Waiting for you');
    expect(memberBadge('active', false, 'idle').label).toBe('Finished');
    expect(memberBadge('active', false, 'error').variant).toBe('destructive');
    expect(memberBadge('active', false, null).label).toBe('Loading');
  });
});
