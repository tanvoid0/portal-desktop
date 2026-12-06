import { describe, expect, it } from 'vitest';
import { defaultTerminalConfig } from '../config/defaultTerminalConfig';
import type { TerminalTab } from '../stores/terminalStore';
import {
  inputBarAddsBlock,
  migratedProjectTabFields,
  projectTabNeedsMigration,
  resolveSessionSettings,
} from './resolveSessionSettings';

const workspace = {
  ...defaultTerminalConfig,
  defaultShell: 'powershell.exe',
  workingDirectory: 'C:\\work',
};

function tab(overrides: Partial<TerminalTab> = {}): TerminalTab {
  return {
    id: 't1',
    title: 'Terminal 1',
    type: 'terminal',
    status: 'inactive',
    workingDirectory: 'C:\\work',
    createdAt: new Date(0),
    ...overrides,
  };
}

describe('resolveSessionSettings (QA-317)', () => {
  it('starts the shell a tab records, even one without OSC 133 hooks', () => {
    expect(resolveSessionSettings(tab({ shell: 'wsl.exe' }), workspace).defaultShell).toBe(
      'wsl.exe'
    );
    expect(resolveSessionSettings(tab({ shell: 'cmd.exe' }), workspace).defaultShell).toBe(
      'cmd.exe'
    );
    expect(
      resolveSessionSettings(tab({ shell: '%SystemRoot%\\System32\\cmd.exe' }), workspace)
        .defaultShell
    ).toBe('cmd.exe');
  });

  it('keeps the distribution of a WSL profile', () => {
    expect(
      resolveSessionSettings(tab({ shell: 'wsl.exe -d Ubuntu' }), workspace).defaultShell
    ).toBe('wsl.exe -d Ubuntu');
  });

  it('still normalises shells that have hooks', () => {
    expect(
      resolveSessionSettings(tab({ shell: 'C:\\Program Files\\Git\\bin\\bash.exe' }), workspace)
        .defaultShell
    ).toBe('bash');
    expect(resolveSessionSettings(tab({ shell: 'pwsh' }), workspace).defaultShell).toBe('pwsh.exe');
  });

  it('falls back to the workspace shell only for a tab that records none', () => {
    expect(resolveSessionSettings(tab({ shell: undefined }), workspace).defaultShell).toBe(
      'powershell.exe'
    );
    expect(resolveSessionSettings(tab({ shell: '  ' }), workspace).defaultShell).toBe(
      'powershell.exe'
    );
  });

  it('uses the tab working directory, else the workspace one', () => {
    expect(
      resolveSessionSettings(tab({ workingDirectory: 'C:\\other' }), workspace).workingDirectory
    ).toBe('C:\\other');
    expect(resolveSessionSettings(tab({ workingDirectory: '' }), workspace).workingDirectory).toBe(
      'C:\\work'
    );
  });
});

describe('project tab migration', () => {
  const project = (overrides: Partial<TerminalTab> = {}) =>
    tab({ resourceName: 'project', resourceId: 'p1', workingDirectory: 'C:\\p', ...overrides });

  it('leaves a project tab with its own non-hook shell alone', () => {
    expect(projectTabNeedsMigration(project({ shell: 'wsl.exe' }), 'p1', 'C:\\p')).toBe(false);
    expect(projectTabNeedsMigration(project({ shell: 'cmd.exe' }), 'p1', 'C:\\p')).toBe(false);
  });

  it('migrates a project tab with no shell or a stale folder', () => {
    expect(projectTabNeedsMigration(project({ shell: undefined }), 'p1', 'C:\\p')).toBe(true);
    expect(projectTabNeedsMigration(project({ shell: 'wsl.exe' }), 'p1', 'C:\\moved')).toBe(true);
  });

  it('ignores tabs of other projects and non-project tabs', () => {
    expect(projectTabNeedsMigration(project({ shell: undefined }), 'p2', 'C:\\p')).toBe(false);
    expect(projectTabNeedsMigration(tab({ shell: undefined }), 'p1', 'C:\\p')).toBe(false);
  });

  it('keeps the recorded shell when fixing the folder, fills a missing one', () => {
    expect(
      migratedProjectTabFields(
        project({ shell: 'wsl.exe -d Ubuntu' }),
        'C:\\moved',
        'powershell.exe'
      )
    ).toEqual({ shell: 'wsl.exe -d Ubuntu', workingDirectory: 'C:\\moved' });
    expect(
      migratedProjectTabFields(project({ shell: undefined }), 'C:\\p', 'powershell.exe')
    ).toEqual({ shell: 'powershell.exe', workingDirectory: 'C:\\p' });
  });
});

describe('inputBarAddsBlock (QA-326)', () => {
  const shellOf = (shell: string) => resolveSessionSettings(tab({ shell }), workspace).defaultShell;

  it('adds no block for a shell without hooks, since it never reports the end', () => {
    for (const shell of ['cmd.exe', 'wsl.exe -d Ubuntu', 'wsl.exe -d Debian', 'fish']) {
      expect(inputBarAddsBlock(shellOf(shell), false), shell).toBe(false);
    }
  });

  it('keeps the hooked shells as they were: a block until their hooks have reported', () => {
    const hooked = ['powershell.exe', 'pwsh.exe', 'C:\\Program Files\\Git\\bin\\bash.exe', 'zsh'];
    for (const shell of hooked) {
      expect(inputBarAddsBlock(shellOf(shell), false), shell).toBe(true);
      expect(inputBarAddsBlock(shellOf(shell), true), shell).toBe(false);
    }
  });
});
