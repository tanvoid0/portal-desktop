import { describe, expect, it } from 'vitest';
import type { Project } from '$lib/domains/projects/types';
import {
  emptyFilteredHint,
  hasMatchingArchived,
  matchesProjectFilters,
  type ProjectFilters,
} from './projectFilter';

const project = (name: string, extra: Partial<Project> = {}) =>
  ({ name, path: `C:\\code\\${name}`, archived: false, starred: false, ...extra }) as Project;

const filters = (extra: Partial<ProjectFilters> = {}): ProjectFilters => ({
  search: '',
  stack: null,
  activity: null,
  stage: null,
  starredOnly: false,
  showArchived: false,
  ...extra,
});

const noStacks = () => [];

describe('matchesProjectFilters', () => {
  it('hides archived projects unless asked', () => {
    const archived = project('old', { archived: true });
    expect(matchesProjectFilters(archived, filters(), noStacks)).toBe(false);
    expect(matchesProjectFilters(archived, filters({ showArchived: true }), noStacks)).toBe(true);
  });

  it('searches name, description and path, ignoring case', () => {
    const p = project('Portal', { description: 'Desktop shell' });
    expect(matchesProjectFilters(p, filters({ search: 'PORT' }), noStacks)).toBe(true);
    expect(matchesProjectFilters(p, filters({ search: 'shell' }), noStacks)).toBe(true);
    expect(matchesProjectFilters(p, filters({ search: 'code' }), noStacks)).toBe(true);
    expect(matchesProjectFilters(p, filters({ search: 'zzzz' }), noStacks)).toBe(false);
  });

  it('trims the search, so a trailing space still finds the project', () => {
    const p = project('portal');
    expect(matchesProjectFilters(p, filters({ search: 'portal ' }), noStacks)).toBe(true);
    expect(matchesProjectFilters(p, filters({ search: '  PORTAL  ' }), noStacks)).toBe(true);
    expect(
      emptyFilteredHint([p], filters({ search: 'portal ', starredOnly: true }), noStacks)
    ).toBe('Try adjusting your search criteria');
  });
});

describe('hasMatchingArchived', () => {
  const projects = [project('live'), project('old-api', { archived: true })];

  it('is false when nothing matches the search at all', () => {
    expect(hasMatchingArchived(projects, filters({ search: 'zzzzqqqq' }), noStacks)).toBe(false);
  });

  it('is true when an archived project matches the search', () => {
    expect(hasMatchingArchived(projects, filters({ search: 'old' }), noStacks)).toBe(true);
  });

  it('respects the other filters', () => {
    expect(hasMatchingArchived(projects, filters({ starredOnly: true }), noStacks)).toBe(false);
  });

  it('is false once archived projects are shown, or when there are none', () => {
    expect(hasMatchingArchived(projects, filters({ showArchived: true }), noStacks)).toBe(false);
    expect(hasMatchingArchived([project('live')], filters(), noStacks)).toBe(false);
  });
});

describe('emptyFilteredHint', () => {
  const projects = [project('portal'), project('old-api', { archived: true })];

  it('names the search when nothing matches it', () => {
    expect(emptyFilteredHint(projects, filters({ search: 'zzzzqqqq' }), noStacks)).toBe(
      'No projects match "zzzzqqqq".'
    );
    expect(emptyFilteredHint(projects, filters({ search: '  zz  ' }), noStacks)).toBe(
      'No projects match "zz".'
    );
  });

  it('does not blame the search when a chip filter is what hides the match', () => {
    const hint = emptyFilteredHint(
      projects,
      filters({ search: 'portal', starredOnly: true }),
      noStacks
    );
    expect(hint).toBe('Try adjusting your search criteria');
  });

  it('still names the search when it matches nothing even with a chip on', () => {
    const hint = emptyFilteredHint(
      projects,
      filters({ search: 'zzzz', starredOnly: true }),
      noStacks
    );
    expect(hint).toBe('No projects match "zzzz".');
  });

  it('falls back to a generic line when only chips are filtering', () => {
    expect(emptyFilteredHint(projects, filters({ starredOnly: true }), noStacks)).toBe(
      'Try adjusting your search criteria'
    );
  });

  it('points at archived projects only when one would match', () => {
    expect(emptyFilteredHint(projects, filters({ search: 'old' }), noStacks)).toContain('archived');
    expect(emptyFilteredHint(projects, filters({ search: 'zzzz' }), noStacks)).not.toContain(
      'archived'
    );
  });
});
