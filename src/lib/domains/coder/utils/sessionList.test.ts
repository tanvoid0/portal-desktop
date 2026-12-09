import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SESSION_FILTERS,
  arrangeWorkspaces,
  filterAndSortSessions,
  groupSessionsByProject,
  hasActiveFilters,
  movePath,
} from './sessionList.js';
import type { CoderThread } from '../types.js';
import type { Project } from '$lib/domains/projects/types';

function thread(id: string, root: string, updated: string): CoderThread {
  return {
    id,
    workspace_root: root,
    updated_at: updated,
    title: id,
    messages: [],
  } as unknown as CoderThread;
}

function project(id: string, name: string, path: string): Project {
  return { id, name, path } as unknown as Project;
}

// Three workspaces whose alphabetical order is the reverse of their activity order.
const PROJECTS = [
  project('1', 'alpha', '/w/alpha'),
  project('2', 'beta', '/w/beta'),
  project('3', 'zeta', '/w/zeta'),
];

const THREADS = [
  thread('a1', '/w/alpha', '2026-11-01T00:00:00Z'),
  thread('b1', '/w/beta', '2026-11-03T00:00:00Z'),
  thread('z1', '/w/zeta', '2026-11-05T00:00:00Z'),
];

const labels = (ws: { label: string }[]) => ws.map((w) => w.label);

describe('groupSessionsByProject', () => {
  it('puts the most recently used workspace first, not the alphabetical one', () => {
    expect(labels(groupSessionsByProject(THREADS, PROJECTS, 'updated_desc'))).toEqual([
      'zeta',
      'beta',
      'alpha',
    ]);
  });

  it('reverses for oldest-first', () => {
    expect(labels(groupSessionsByProject(THREADS, PROJECTS, 'updated_asc'))).toEqual([
      'alpha',
      'beta',
      'zeta',
    ]);
  });

  it('still orders by name for the name-based sorts', () => {
    expect(labels(groupSessionsByProject(THREADS, PROJECTS, 'title_asc'))).toEqual([
      'alpha',
      'beta',
      'zeta',
    ]);
    expect(labels(groupSessionsByProject(THREADS, PROJECTS, 'title_desc'))).toEqual([
      'zeta',
      'beta',
      'alpha',
    ]);
  });

  it('sinks workspaces with no sessions below active ones', () => {
    const withEmpty = [...PROJECTS, project('4', 'aaa-empty', '/w/empty')];
    const order = labels(groupSessionsByProject(THREADS, withEmpty, 'updated_desc'));
    expect(order[order.length - 1]).toBe('aaa-empty');
  });

  it('ranks a running session above a more recently updated idle one', () => {
    const running = new Set(['a1']);
    expect(labels(groupSessionsByProject(THREADS, PROJECTS, 'updated_desc', running))[0]).toBe(
      'alpha'
    );
  });

  it('defaults to recent-first when no sort is given', () => {
    expect(labels(groupSessionsByProject(THREADS, PROJECTS))[0]).toBe('zeta');
  });

  // QA-280: the sidebar keys its rows by path, so a repeated path crashed the page with
  // each_key_duplicate. Paths are not unique in the projects table.
  describe('repeated projects', () => {
    const paths = (ws: { path: string }[]) => ws.map((w) => w.path);
    const SORTS = ['updated_desc', 'title_asc', 'project_asc'] as const;

    it('lists a folder once when two projects share its path, with its sessions once', () => {
      const shared = [project('1', 'apps', '/w/apps'), project('2', 'apps', '/w/apps')];
      const threads = [thread('p1', '/w/apps', '2026-11-01T00:00:00Z')];
      for (const sort of SORTS) {
        const out = groupSessionsByProject(threads, shared, sort);
        expect(paths(out)).toEqual(['/w/apps']);
        expect(out[0].projectId).toBe('1');
        expect(out[0].threads.map((t) => t.id)).toEqual(['p1']);
      }
    });

    it('collapses projects with no path into one row', () => {
      const out = groupSessionsByProject([], [project('1', 'a', ''), project('2', 'b', '')]);
      expect(out).toHaveLength(1);
    });

    it('keeps projects that only share a name', () => {
      const same = [project('1', 'apps', '/w/one/apps'), project('2', 'apps', '/w/two/apps')];
      for (const sort of SORTS) {
        const out = groupSessionsByProject([], same, sort);
        expect(paths(out).sort()).toEqual(['/w/one/apps', '/w/two/apps']);
      }
    });

    it('gives every row a distinct path, orphan folders included', () => {
      const projects = [...PROJECTS, project('9', 'alpha', '/w/alpha')];
      const threads = [...THREADS, thread('o1', '/w/orphan', '2026-11-06T00:00:00Z')];
      const out = groupSessionsByProject(threads, projects);
      expect(new Set(paths(out)).size).toBe(out.length);
      expect(paths(out)).toContain('/w/orphan');
    });
  });
});

describe('arrangeWorkspaces', () => {
  const ws = (path: string, sessions = 1) => ({
    path,
    label: path,
    threads: Array.from({ length: sessions }, (_, i) => thread(`${path}${i}`, path, '')),
  });
  const paths = (list: Array<{ path: string }>) => list.map((w) => w.path);

  it('keeps empty workspaces below those with sessions, starred first in each half', () => {
    const out = arrangeWorkspaces(
      [ws('a'), ws('empty', 0), ws('b'), ws('emptyStar', 0)],
      (w) => w.path === 'b' || w.path === 'emptyStar',
      []
    );
    expect(paths(out)).toEqual(['b', 'a', 'emptyStar', 'empty']);
  });

  it('applies the hand-set order, keeping rows never placed above it as they came', () => {
    const out = arrangeWorkspaces([ws('a'), ws('b'), ws('c'), ws('d')], () => false, ['c', 'a']);
    expect(paths(out)).toEqual(['b', 'd', 'c', 'a']);
  });

  it('moves one path without disturbing the rest', () => {
    expect(movePath(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(movePath(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
  });
});

describe('engine filter', () => {
  const rows = [
    { ...thread('p1', '/w/a', '2026-11-01T00:00:00Z'), provider: 'portal' },
    { ...thread('c1', '/w/a', '2026-11-02T00:00:00Z'), provider: 'claude-code' },
    { ...thread('c2', '/w/b', '2026-11-03T00:00:00Z'), provider: 'claude-code' },
  ];
  const ids = (engine: string) =>
    filterAndSortSessions(rows, { ...DEFAULT_SESSION_FILTERS, engine }, new Set()).map((t) => t.id);

  it('keeps every row for "all"', () => {
    expect(ids('all')).toEqual(['c2', 'c1', 'p1']);
  });

  it('keeps only the rows of one engine', () => {
    expect(ids('claude-code')).toEqual(['c2', 'c1']);
    expect(ids('portal')).toEqual(['p1']);
  });

  it('counts as an active filter', () => {
    expect(hasActiveFilters({ ...DEFAULT_SESSION_FILTERS, engine: 'portal' })).toBe(true);
    expect(hasActiveFilters(DEFAULT_SESSION_FILTERS)).toBe(false);
  });
});
