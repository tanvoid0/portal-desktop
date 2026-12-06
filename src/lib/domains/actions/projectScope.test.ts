import { describe, expect, it } from 'vitest';
import { isInsideProject, isProjectRun } from './projectScope';

describe('isInsideProject', () => {
  it('matches the project folder itself', () => {
    expect(isInsideProject('D:/proj', 'D:/proj')).toBe(true);
  });

  it('matches a folder inside the project (a fan-out node with a cwd)', () => {
    expect(isInsideProject('D:/proj/apps', 'D:/proj')).toBe(true);
    expect(isInsideProject('D:/proj/apps/web/src', 'D:/proj')).toBe(true);
  });

  it('does not match a sibling that only shares the name prefix', () => {
    expect(isInsideProject('D:/project2', 'D:/proj')).toBe(false);
    expect(isInsideProject('D:/project2/apps', 'D:/proj')).toBe(false);
    expect(isInsideProject('D:/proj-old/apps', 'D:/proj')).toBe(false);
  });

  it('does not match a parent or an unrelated folder', () => {
    expect(isInsideProject('D:/', 'D:/proj')).toBe(false);
    expect(isInsideProject('D:/other', 'D:/proj')).toBe(false);
    expect(isInsideProject('E:/proj/apps', 'D:/proj')).toBe(false);
  });

  it('treats backslashes and forward slashes alike', () => {
    expect(isInsideProject('D:\\proj\\apps', 'D:/proj')).toBe(true);
    expect(isInsideProject('D:/proj/apps', 'D:\\proj')).toBe(true);
    expect(isInsideProject('D:\\proj/apps\\web', 'D:/proj')).toBe(true);
    expect(isInsideProject('D:\\project2\\apps', 'D:\\proj')).toBe(false);
  });

  it('ignores trailing separators on either side', () => {
    expect(isInsideProject('D:/proj/', 'D:/proj')).toBe(true);
    expect(isInsideProject('D:\\proj\\', 'D:/proj')).toBe(true);
    expect(isInsideProject('D:/proj/apps', 'D:/proj/')).toBe(true);
    expect(isInsideProject('D:/proj/apps/', 'D:\\proj\\')).toBe(true);
    expect(isInsideProject('D:/project2/', 'D:/proj/')).toBe(false);
  });

  it('is case-insensitive, drive letter included', () => {
    expect(isInsideProject('d:/proj/apps', 'D:/proj')).toBe(true);
    expect(isInsideProject('D:/PROJ', 'd:/proj')).toBe(true);
    expect(isInsideProject('D:/Proj/Apps', 'd:\\proj')).toBe(true);
    expect(isInsideProject('d:/Project2', 'D:/proj')).toBe(false);
  });

  it('works for POSIX paths', () => {
    expect(isInsideProject('/home/me/proj/apps', '/home/me/proj')).toBe(true);
    expect(isInsideProject('/home/me/proj', '/home/me/proj/')).toBe(true);
    expect(isInsideProject('/home/me/project2', '/home/me/proj')).toBe(false);
  });

  it('is false for a missing or empty path on either side', () => {
    expect(isInsideProject(null, 'D:/proj')).toBe(false);
    expect(isInsideProject(undefined, 'D:/proj')).toBe(false);
    expect(isInsideProject('', 'D:/proj')).toBe(false);
    expect(isInsideProject('D:/proj', null)).toBe(false);
    expect(isInsideProject('D:/proj', undefined)).toBe(false);
    expect(isInsideProject('D:/proj', '')).toBe(false);
    expect(isInsideProject('', '')).toBe(false);
  });

  it('never claims every run for a project path that normalises to nothing', () => {
    expect(isInsideProject('D:/proj', '/')).toBe(false);
    expect(isInsideProject('D:/proj', '  ')).toBe(false);
  });
});

describe('isProjectRun with nested registered projects', () => {
  const paths = ['D:/repo', 'D:\\repo\\apps\\web\\', 'D:/other'];

  it('gives a run to the innermost registered project only', () => {
    for (const dir of ['D:/repo/apps/web', 'd:\\repo\\apps\\web\\src']) {
      expect(isProjectRun(dir, 'D:/repo/apps/web', paths), dir).toBe(true);
      expect(isProjectRun(dir, 'D:/repo', paths), dir).toBe(false);
    }
  });

  it('keeps the outer project its own runs, nested folders included', () => {
    for (const dir of ['D:/repo', 'D:/repo/apps', 'D:/repo/apps/website', 'D:/repo/tools']) {
      expect(isProjectRun(dir, 'D:/repo', paths), dir).toBe(true);
      expect(isProjectRun(dir, 'D:/repo/apps/web', paths), dir).toBe(false);
    }
  });

  it('is plain containment when the registered list is not known', () => {
    expect(isProjectRun('D:/repo/apps/web', 'D:/repo', [])).toBe(true);
    expect(isProjectRun('D:/elsewhere', 'D:/repo', [])).toBe(false);
  });

  it('lets two projects registered on one folder both see its runs', () => {
    expect(isProjectRun('D:/repo', 'D:/repo', ['D:/repo', 'd:\\repo'])).toBe(true);
  });
});
