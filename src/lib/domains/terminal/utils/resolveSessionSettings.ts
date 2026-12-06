import { defaultTerminalConfig } from '../config/defaultTerminalConfig';
import { resolveShellMetadata } from '../services/terminalAiContext';
import type { TerminalConfig } from '../types';
import type { TerminalTab } from '../stores/terminalStore';

const INTEGRATION_FAMILIES = new Set(['powershell', 'pwsh', 'zsh', 'bash']);

/** Shells that support OSC 133 command blocks (Warp-style UI). */
export function shellSupportsIntegration(shell?: string): boolean {
  return INTEGRATION_FAMILIES.has(resolveShellMetadata(shell).family);
}

/**
 * Whether the input bar must add a "running" block itself for a command it sends.
 * A shell with hooks adds and finishes its own blocks, so a second one would duplicate
 * it. A shell without them (cmd.exe, a WSL distribution) never reports a command's end:
 * a block added here would spin forever beside the plain terminal's own output. That tab
 * only loses the blocks view (QA-317), so it gets no block (QA-326).
 */
export function inputBarAddsBlock(shell: string | undefined, integrationActive: boolean): boolean {
  return !integrationActive && shellSupportsIntegration(shell);
}

/** Map a shell path/name to the executable the backend expects. */
export function canonicalShellExecutable(shell?: string): string {
  switch (resolveShellMetadata(shell).family) {
    case 'powershell':
      return 'powershell.exe';
    case 'pwsh':
      return 'pwsh.exe';
    case 'bash':
      return 'bash';
    case 'zsh':
      return 'zsh';
    case 'fish':
      return 'fish';
    case 'cmd':
      return 'cmd.exe';
    default:
      return shell?.trim() || defaultTerminalConfig.defaultShell;
  }
}

/**
 * Merge tab + workspace settings for a TerminalSession.
 *
 * A tab opens the shell it records, whatever it is: picking WSL or Command
 * Prompt in the profile dropdown must open that shell, not a PowerShell the user
 * did not ask for (QA-317). A shell without OSC 133 hooks only loses the blocks
 * view (`TerminalSession` starts it in the plain terminal view). The workspace
 * default applies only to a tab that records no shell at all.
 */
export function resolveSessionSettings(
  tab: TerminalTab,
  workspaceSettings: TerminalConfig
): TerminalConfig {
  const shell = tab.shell?.trim() || workspaceSettings.defaultShell;

  const workingDirectory = tab.workingDirectory?.trim() || workspaceSettings.workingDirectory;

  return {
    ...workspaceSettings,
    defaultShell: canonicalShellExecutable(shell),
    workingDirectory,
  };
}

/**
 * Upgrade stale project tabs when opening a project terminal: one that records
 * no shell, or a working directory that is not the project's. A tab that records
 * a shell keeps it (a user's WSL or cmd pick), see `migratedProjectTabFields`.
 */
export function projectTabNeedsMigration(
  tab: TerminalTab,
  projectId: string,
  projectPath: string
): boolean {
  if (tab.resourceName !== 'project' || tab.resourceId !== projectId) {
    return false;
  }
  const shellMissing = !tab.shell?.trim();
  const cwdStale = !!projectPath && !!tab.workingDirectory && tab.workingDirectory !== projectPath;
  return shellMissing || cwdStale;
}

export function migratedProjectTabFields(
  tab: TerminalTab,
  projectPath: string,
  preferredShell: string
): Pick<TerminalTab, 'shell' | 'workingDirectory'> {
  return {
    shell: tab.shell?.trim() || canonicalShellExecutable(preferredShell),
    workingDirectory: projectPath,
  };
}
