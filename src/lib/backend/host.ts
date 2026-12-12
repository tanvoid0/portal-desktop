/**
 * Native features that are not backend commands: dialogs, notifications, the
 * window, the updater, the opener, deep links, the barcode scanner.
 *
 * **This is a holding pen, not a design.** ADR-0001 Part 3 §3 gives these a
 * module of their own, `$lib/host`, with one function per feature and a row
 * saying what a browser gets instead (a path field for the folder picker, an
 * in-app toast for a notification, `window.open` for a link, hidden for the
 * updater). That is step 6. Until then they pass straight through to the Tauri
 * plugins, so nothing behaves differently — but they pass through *here*, so
 * step 6 is a move of this file plus the feature table, not a hunt through 20
 * components for `plugin:*` imports.
 *
 * `host.ts` and `ipc.ts` are the only files in `src/` allowed to import
 * `@tauri-apps/*` (`portal/no-tauri-imports`). The plugins each call a
 * `plugin:*` command under the covers, which only a Tauri runtime answers: in a
 * browser they reject, which is why step 6 gives each feature a browser answer
 * (a path field, a toast, `window.open`) or hides it.
 */
import { getIdentifier } from '@tauri-apps/api/app';
import { homeDir } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  isPermissionGranted,
  onAction,
  requestPermission,
  sendNotification,
} from '@tauri-apps/plugin-notification';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';

export { getIdentifier, homeDir, getCurrentWindow, open, save, relaunch, check };
export { isPermissionGranted, onAction, requestPermission, sendNotification };
export type { OpenDialogOptions, SaveDialogOptions } from '@tauri-apps/plugin-dialog';
export type { Update } from '@tauri-apps/plugin-updater';

/**
 * Open a URL outside the app. Loaded on demand, as the callers did: the opener
 * plugin is not in the Android build, so a static import would break it.
 */
export async function openUrl(url: string): Promise<void> {
  const { openUrl: open } = await import('@tauri-apps/plugin-opener');
  await open(url);
}

/** The deep-link plugin, Android-only. Loaded on demand, as `deepLink.ts` did. */
export async function deepLinkPlugin() {
  return import('@tauri-apps/plugin-deep-link');
}

/** The barcode scanner, Android-only. Loaded on demand, as `connect/+page.svelte` did. */
export async function barcodeScannerPlugin() {
  return import('@tauri-apps/plugin-barcode-scanner');
}
