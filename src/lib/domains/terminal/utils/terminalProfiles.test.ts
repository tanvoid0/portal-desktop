import { describe, expect, it } from 'vitest';
import {
  isLaunchableCommandline,
  windowsTerminalProfileCommand,
  wslDistroCommand,
} from './terminalProfiles';

describe('windowsTerminalProfileCommand (QA-317)', () => {
  it('uses the commandline of a profile that starts a shell Portal knows', () => {
    expect(
      windowsTerminalProfileCommand({
        name: 'Command Prompt',
        commandline: '%SystemRoot%\\System32\\cmd.exe',
      })
    ).toBe('%SystemRoot%\\System32\\cmd.exe');
    expect(windowsTerminalProfileCommand({ name: 'PowerShell', commandline: 'pwsh.exe' })).toBe(
      'pwsh.exe'
    );
    expect(
      windowsTerminalProfileCommand({
        name: 'Git Bash',
        commandline: '"C:\\Program Files\\Git\\bin\\bash.exe" -li',
      })
    ).toBe('"C:\\Program Files\\Git\\bin\\bash.exe" -li');
  });

  it('opens a WSL distribution profile with wsl.exe -d <name>', () => {
    expect(windowsTerminalProfileCommand({ name: 'Ubuntu', source: 'Microsoft.WSL' })).toBe(
      'wsl.exe -d Ubuntu'
    );
    expect(windowsTerminalProfileCommand({ name: 'Ubuntu-22.04', source: 'Microsoft.WSL' })).toBe(
      'wsl.exe -d Ubuntu-22.04'
    );
  });

  it('opens the PowerShell Core profile with pwsh.exe', () => {
    expect(
      windowsTerminalProfileCommand({
        name: 'PowerShell',
        source: 'Windows.Terminal.PowershellCore',
      })
    ).toBe('pwsh.exe');
  });

  it('returns null for profiles Portal cannot start', () => {
    expect(
      windowsTerminalProfileCommand({ name: 'Azure Cloud Shell', source: 'Windows.Terminal.Azure' })
    ).toBeNull();
    expect(
      windowsTerminalProfileCommand({
        name: 'Developer PowerShell for VS 18',
        source: 'Windows.Terminal.VisualStudio',
      })
    ).toBeNull();
    expect(
      windowsTerminalProfileCommand({ name: 'Remote', commandline: 'ssh me@host' })
    ).toBeNull();
    expect(windowsTerminalProfileCommand({})).toBeNull();
  });

  it('refuses a distribution name that is not a plain name', () => {
    for (const name of ['', 'Ubuntu; calc', 'a b', '-d', '..\\x', 'Ubuntu"']) {
      expect(windowsTerminalProfileCommand({ name, source: 'Microsoft.WSL' })).toBeNull();
    }
  });
});

describe('wslDistroCommand', () => {
  it('accepts the names WSL gives distributions', () => {
    for (const name of ['Ubuntu', 'Ubuntu-22.04', 'docker-desktop', 'Debian_1']) {
      expect(wslDistroCommand(name)).toBe(`wsl.exe -d ${name}`);
    }
  });
});

describe('isLaunchableCommandline', () => {
  it('knows the shells Portal starts and nothing else', () => {
    for (const line of ['cmd', 'CMD.EXE', 'powershell.exe -NoLogo', 'wsl.exe -d Ubuntu', 'zsh']) {
      expect(isLaunchableCommandline(line), line).toBe(true);
    }
    for (const line of ['', 'ssh host', 'C:\\tools\\cmdr\\sh.exe', 'python', 'calc.exe']) {
      expect(isLaunchableCommandline(line), line).toBe(false);
    }
  });
});
