import { describe, expect, it } from 'vitest';
import { isInsideProject } from './projectScope';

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
