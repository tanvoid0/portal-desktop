/**
 * Turns a Windows Terminal profile into the shell command Portal starts, or
 * `null` when Portal cannot start it. The profile dropdown only offers shells
 * that will really open: a profile that cannot be started is left out instead
 * of silently opening a different shell (QA-317).
 */

/** A profile as it appears in Windows Terminal's `settings.json` (`profiles.list`). */
export interface WindowsTerminalProfile {
  name?: string;
  commandline?: string;
  source?: string;
}

/** Windows Terminal's source id for a WSL distribution profile ("Ubuntu", ...). */
const WSL_DISTRO_SOURCE = 'Microsoft.WSL';
const POWERSHELL_CORE_SOURCE = 'Windows.Terminal.PowershellCore';

/** Executables Portal starts on its own. Mirrors `ShellKind` in portal-core's manager.rs. */
const LAUNCHABLE_EXECUTABLES = new Set(['cmd', 'powershell', 'pwsh', 'bash', 'zsh', 'fish', 'wsl']);

/** What a WSL distribution name may contain. The Rust side checks the same set. */
const SAFE_DISTRO_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The command that opens the named WSL distribution, or `null` for an unusable name. */
export function wslDistroCommand(distro: string): string | null {
  const name = distro.trim();
  return SAFE_DISTRO_NAME.test(name) ? `wsl.exe -d ${name}` : null;
}

/** The program a command line starts: first word, any folder and `.exe` dropped, lowercased. */
function executableOf(commandline: string): string {
  const quoted = /^\s*"([^"]*)"/.exec(commandline);
  const first = quoted ? quoted[1] : (commandline.trim().split(/\s+/)[0] ?? '');
  const leaf = first.split(/[\\/]/).pop() ?? '';
  return leaf.toLowerCase().replace(/\.exe$/, '');
}

/** Whether Portal can start the program a command line begins with. */
export function isLaunchableCommandline(commandline: string): boolean {
  return LAUNCHABLE_EXECUTABLES.has(executableOf(commandline));
}

/**
 * The command to start for a Windows Terminal profile.
 *
 * - An explicit `commandline` is used as written when it starts a shell Portal knows.
 * - A WSL distribution profile has no `commandline`; it opens `wsl.exe -d <name>`.
 * - The PowerShell Core profile opens `pwsh.exe`.
 * - Anything else (Azure Cloud Shell, the Visual Studio developer prompts) is not
 *   something Portal can start, so it returns `null`.
 */
export function windowsTerminalProfileCommand(profile: WindowsTerminalProfile): string | null {
  const commandline = profile.commandline?.trim();
  if (commandline) {
    return isLaunchableCommandline(commandline) ? commandline : null;
  }
  if (profile.source === WSL_DISTRO_SOURCE) {
    return wslDistroCommand(profile.name ?? '');
  }
  if (profile.source === POWERSHELL_CORE_SOURCE) {
    return 'pwsh.exe';
  }
  return null;
}
