import { invoke } from '$lib/backend';

export interface InstalledProgram {
  id: string;
  name: string;
  version: string;
  publisher: string;
  installLocation: string;
  installDate: string;
  sizeKb: number;
  uninstallString: string;
  quietUninstallString: string;
  isMsi: boolean;
  systemComponent: boolean;
}

export interface Leftover {
  kind: 'folder' | 'registry';
  path: string;
  sizeBytes: number;
}

export interface UninstallOutcome {
  exitCode: number | null;
  removed: boolean;
  silent: boolean;
  message: string;
  cleanup: { removed: string[]; failed: string[]; backupDir: string } | null;
}

export const silentAvailable = (p: InstalledProgram) => p.isMsi || !!p.quietUninstallString;

export async function listPrograms(): Promise<InstalledProgram[]> {
  return invoke<InstalledProgram[]>('uninstaller_list_programs');
}

export async function scanLeftovers(id: string): Promise<Leftover[]> {
  return invoke<Leftover[]>('uninstaller_scan_leftovers', { id });
}

/** `cleanupPaths` are removed after a successful uninstall (backend re-validates them). */
export async function uninstallProgram(
  id: string,
  silent: boolean,
  cleanupPaths: string[]
): Promise<UninstallOutcome> {
  return invoke<UninstallOutcome>('uninstaller_run', {
    id,
    silent,
    cleanupPaths: cleanupPaths.length ? cleanupPaths : null,
  });
}
