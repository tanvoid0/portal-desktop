/**
 * The Tauri plugins, behind one door.
 *
 * This file and `src/lib/backend/ipc.ts` are the only two in `src/` allowed to
 * import `@tauri-apps/*` (`portal/no-tauri-imports`). Nothing imports it
 * directly: `$lib/host` loads it with `await import()` on the paths where there
 * is a Tauri runtime to answer, so a browser bundle never pulls the plugins in
 * and the Android build never loads one it was not given (the opener, the
 * updater and the process plugin are desktop-only in `tauri.conf.json`).
 *
 * Every function here assumes a runtime. `$lib/host` is what decides whether
 * there is one; see its feature table.
 */
export { getIdentifier } from '@tauri-apps/api/app';
export { homeDir } from '@tauri-apps/api/path';
export { getCurrentWindow } from '@tauri-apps/api/window';
export { open, save } from '@tauri-apps/plugin-dialog';
export {
  isPermissionGranted,
  onAction,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
export { relaunch } from '@tauri-apps/plugin-process';
export { check } from '@tauri-apps/plugin-updater';
export type { OpenDialogOptions, SaveDialogOptions } from '@tauri-apps/plugin-dialog';
export type { Update } from '@tauri-apps/plugin-updater';
export type { Options as NotificationOptions } from '@tauri-apps/plugin-notification';

/**
 * The three plugins that are in one build and not the other — the opener is
 * desktop-only, deep links and the barcode scanner are Android-only — so a
 * static import would break the build that lacks them.
 */
export async function openerPlugin() {
  return import('@tauri-apps/plugin-opener');
}

export async function deepLinkPlugin() {
  return import('@tauri-apps/plugin-deep-link');
}

export async function barcodeScannerPlugin() {
  return import('@tauri-apps/plugin-barcode-scanner');
}
