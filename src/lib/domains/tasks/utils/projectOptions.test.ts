import { describe, expect, it } from 'vitest';
import { filterProjectOptions, projectOptions, projectPickerOptions } from './projectOptions';

const labels = (projects: Parameters<typeof projectOptions>[0]) =>
  projectOptions(projects).map((o) => o.label);

describe('projectOptions', () => {
  it('keeps a name that is used once bare, with or without a folder', () => {
    expect(
      labels([
        { id: 1, name: 'portal', path: 'D:\\projects\\portal' },
        { id: 2, name: 'plugins', path: '' },
      ])
    ).toEqual(['plugins', 'portal']);
  });

  it('tells same-named projects apart by their folder', () => {
    expect(
      labels([
        { id: 1, name: 'hearth', path: 'D:\\projects\\hearth' },
        { id: 2, name: 'hearth', path: 'E:\\old\\hearth' },
      ])
    ).toEqual(['hearth (D:\\projects\\hearth)', 'hearth (E:\\old\\hearth)']);
  });

  it('never prints empty brackets for same-named projects without a folder', () => {
    const out = labels([
      { id: 11, name: 'spring-boot', path: '' },
      { id: 12, name: 'spring-boot', path: '   ' },
      { id: 13, name: 'spring-boot', path: null },
      { id: 14, name: 'spring-boot' },
    ]);
    expect(out).toEqual([
      'spring-boot (no folder, #11)',
      'spring-boot (no folder, #12)',
      'spring-boot (no folder, #13)',
      'spring-boot (no folder, #14)',
    ]);
    expect(out.some((l) => l.includes('()'))).toBe(false);
  });

  it('mixes a folder and a missing folder under one name', () => {
    expect(
      labels([
        { id: 5, name: 'jenkins', path: 'D:\\ci\\jenkins' },
        { id: 6, name: 'jenkins', path: '' },
      ])
    ).toEqual(['jenkins (D:\\ci\\jenkins)', 'jenkins (no folder, #6)']);
  });

  it('adds the id when two same-named projects share a folder', () => {
    expect(
      labels([
        { id: 7, name: 'app', path: 'D:\\app' },
        { id: 8, name: 'app', path: 'D:\\app' },
      ])
    ).toEqual(['app (D:\\app, #7)', 'app (D:\\app, #8)']);
  });

  it('gives every option a unique label and a string value', () => {
    const options = projectOptions([
      { id: 1, name: 'templates', path: '' },
      { id: 2, name: 'templates', path: '' },
      { id: 3, name: 'templates', path: 'D:\\t' },
    ]);
    expect(options.map((o) => o.value).sort()).toEqual(['1', '2', '3']);
    expect(new Set(options.map((o) => o.label)).size).toBe(3);
  });

  it('uses the id for a project whose name is empty, so no row is blank', () => {
    expect(
      labels([
        { id: 21, name: '', path: 'D:\\x' },
        { id: 22, name: '   ', path: '' },
        { id: 23, name: 'real', path: '' },
      ])
    ).toEqual(['#21', '#22', 'real']);
  });

  it('keeps labels unique when several projects have empty names', () => {
    const out = labels([
      { id: 31, name: '', path: '' },
      { id: 32, name: ' ', path: '' },
    ]);
    expect(out).toEqual(['#31', '#32']);
    expect(out.every((l) => l.trim().length > 0)).toBe(true);
  });

  it('returns nothing for no projects', () => {
    expect(projectOptions([])).toEqual([]);
  });
});

describe('projectPickerOptions', () => {
  it('keeps the labels of projectOptions and adds the folder and the archived flag', () => {
    const out = projectPickerOptions([
      { id: 1, name: 'portal', path: ' D:\\projects\\portal ', archived: false },
      { id: 2, name: 'old', path: null, archived: true },
      { id: 3, name: 'plain' },
    ]);
    expect(out).toEqual([
      { value: '2', label: 'old', path: '', archived: true },
      { value: '3', label: 'plain', path: '', archived: false },
      { value: '1', label: 'portal', path: 'D:\\projects\\portal', archived: false },
    ]);
  });
});

describe('filterProjectOptions', () => {
  const options = projectPickerOptions([
    { id: 1, name: '.net', path: 'D:\\dotnet' },
    { id: 2, name: 'qa-enduser-app', path: 'D:\\qa\\enduser' },
    { id: 3, name: 'portal', path: 'D:\\projects\\qa-tools' },
  ]);

  it('returns every project for an empty query, so the list is the whole alphabet', () => {
    expect(filterProjectOptions(options, '   ')).toHaveLength(3);
  });

  it('finds a project by part of its name, ignoring case', () => {
    expect(filterProjectOptions(options, 'QA-END').map((o) => o.label)).toEqual(['qa-enduser-app']);
  });

  it('also matches the folder', () => {
    expect(filterProjectOptions(options, 'qa-tools').map((o) => o.label)).toEqual(['portal']);
  });

  it('returns nothing when nothing matches', () => {
    expect(filterProjectOptions(options, 'zzz')).toEqual([]);
  });
});
