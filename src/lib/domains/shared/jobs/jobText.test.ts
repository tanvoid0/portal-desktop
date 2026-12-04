import { describe, expect, it } from 'vitest';
import { jobLabel, runProjectName, stopPrompt } from './jobText';

const PROJECTS = [
  { name: 'apps', path: 'D:\\work\\one\\apps' },
  { name: 'site', path: 'D:/work/site/' },
];

describe('runProjectName', () => {
  it('prefers the name the backend gave', () => {
    const run = { projectName: 'portal', workingDirectory: 'D:/work/site' };
    expect(runProjectName(run, PROJECTS)).toBe('portal');
  });

  it('finds the project by folder when the run only recorded a folder', () => {
    expect(runProjectName({ workingDirectory: 'd:/work/one/apps' }, PROJECTS)).toBe('apps');
    expect(runProjectName({ workingDirectory: 'D:\\work\\site' }, PROJECTS)).toBe('site');
  });

  it('is undefined for a folder that is not a project, or no folder at all', () => {
    expect(runProjectName({ workingDirectory: 'D:/work/one/apps/web' }, PROJECTS)).toBeUndefined();
    expect(runProjectName({}, PROJECTS)).toBeUndefined();
    expect(runProjectName({ projectName: null, workingDirectory: null }, PROJECTS)).toBeUndefined();
  });
});

describe('stopPrompt', () => {
  it('names the command and the project, in plain words', () => {
    const p = stopPrompt({ title: 'npm run dev', projectName: 'apps' });
    expect(p.title).toBe('Stop npm run dev in apps?');
    expect(p.message).toBe('This ends npm run dev in apps. It cannot be resumed.');
  });

  it('reads differently for the same command in two projects', () => {
    const a = stopPrompt({ title: 'npm run dev', projectName: 'apps' });
    const b = stopPrompt({ title: 'npm run dev', projectName: 'site' });
    expect(a.title).not.toBe(b.title);
  });

  it('falls back to the command alone when the project is unknown', () => {
    const p = stopPrompt({ title: 'npm run dev' });
    expect(p.title).toBe('Stop npm run dev?');
    expect(p.message).toBe('This ends npm run dev. It cannot be resumed.');
  });

  it('keeps the progress text for jobs that have no project', () => {
    const p = stopPrompt({ title: 'Scanning D', detail: 'Starting…' });
    expect(p.title).toBe('Stop Scanning D?');
    expect(p.message).toBe('This ends Scanning D (Starting…). It cannot be resumed.');
  });

  it('never leaks the internal word "action"', () => {
    const p = stopPrompt({ title: 'npm run dev' });
    expect(`${p.title} ${p.message}`).not.toContain('(action)');
  });
});

describe('jobLabel', () => {
  it('is the title when there is no project', () => {
    expect(jobLabel({ title: 'Syncing projects' })).toBe('Syncing projects');
  });
});
