/**
 * The desktop features that are not backend commands — dialogs, notifications,
 * the window, the updater, the opener, deep links, the barcode scanner — and
 * what each one does when there is no desktop app behind the page.
 *
 * ADR-0001 Part 3 §3: one module, one function per feature, and no `plugin:*`
 * call anywhere else in `src/`. Its table, and where each row ended up:
 *
 * | Feature                     | Desktop window         | Browser                            |
 * | --------------------------- | ---------------------- | ---------------------------------- |
 * | Pick a folder or file       | Native dialog          | `null` — the caller shows its path field |
 * | Save-as (CSV export)        | Native dialog          | Hidden; the command is desktop-only |
 * | Notifications               | Plugin                 | The in-app toast, which `notify()` raises either way |
 * | Open a link                 | Opener plugin          | `window.open`                      |
 * | Open a folder on the PC     | Opener plugin          | `open_project_in_explorer`, which a browser may call |
 * | Update, restart             | Updater and process    | Hidden                             |
 * | Window focus and attention  | Window API             | Nothing                            |
 * | App identifier, home folder | Tauri `app` and `path` | From `/whoami`                     |
 * | Deep link, barcode scanner  | Android shell only     | Hidden, as today                   |
 *
 * **"Where am I" is two questions now**, and this module holds one of them:
 * `backend.kind` (`ipc` or `http`) and `host.has(feature)`. `isTauriEnvironment`,
 * `isLocalhost`, `hasBackend` and the rest are gone — a component that wants to
 * know whether a *command* is within reach asks `backend.can('the_command')`,
 * and one that wants to know whether a *native feature* is there asks here.
 *
 * Nothing here imports `@tauri-apps/*`: `./tauri` does, and is loaded with
 * `await import()` only on the paths that have a runtime to answer, so a
 * browser bundle never pulls a plugin in.
 */
import { backend, invoke } from '$lib/backend';

/** True only in the Portal Mobile build (`VITE_PORTAL_MOBILE=1`); desktop is unaffected. */
export const isMobileShell = import.meta.env.VITE_PORTAL_MOBILE === '1';

/** One name per row of the table above. */
export type HostFeature =
  | 'pickPath'
  | 'saveAs'
  | 'nativeNotifications'
  | 'openLink'
  | 'openPath'
  | 'updater'
  | 'windowAttention'
  | 'appInfo'
  | 'deepLink'
  | 'barcodeScanner';

/** Whether there is a Tauri runtime behind this page: the desktop window or the Android shell. */
function native(): boolean {
  return backend.kind === 'ipc';
}

/**
 * Whether this build can do `feature` at all. A `false` means hide the control
 * — never disable it with an explanation of what a desktop app would have
 * done, which is what the old `isTauriEnvironment()` tooltips did.
 */
export function has(feature: HostFeature): boolean {
  switch (feature) {
    // A browser gets a path field instead, so these are the one pair whose
    // `false` means "show the other control", not "hide".
    case 'pickPath':
    case 'saveAs':
    case 'nativeNotifications':
    case 'windowAttention':
      return native();
    // Android has no updater and no second process to relaunch into.
    case 'updater':
      return native() && !isMobileShell;
    // Both transports can do these: `window.open` and a backend command.
    case 'openLink':
      return true;
    case 'openPath':
      return backend.can('open_project_in_explorer');
    // The identifier and home folder come from Tauri here and `/whoami` there.
    case 'appInfo':
      return true;
    // Plugins only the Android build is given.
    case 'deepLink':
    case 'barcodeScanner':
      return native() && isMobileShell;
  }
}

export interface PickOptions {
  /** Dialog title. A browser never sees it. */
  title?: string;
  /** Where the native dialog opens. */
  defaultPath?: string;
  filters?: { name: string; extensions: string[] }[];
}

/**
 * A folder on this PC, or `null` when the user cancelled **or** there is no
 * native dialog to open. The caller shows a path field either way: the path is
 * on this PC whichever side typed it, which is what makes the browser answer a
 * field rather than a file upload.
 */
export async function pickFolder(options: PickOptions = {}): Promise<string | null> {
  if (!has('pickPath')) return null;
  const { open } = await import('./tauri');
  const picked = await open({ ...options, directory: true, multiple: false });
  return typeof picked === 'string' ? picked : null;
}

/** A file on this PC, or `null` — cancelled, or no native dialog. See {@link pickFolder}. */
export async function pickFile(options: PickOptions = {}): Promise<string | null> {
  if (!has('pickPath')) return null;
  const { open } = await import('./tauri');
  const picked = await open({ ...options, directory: false, multiple: false });
  return typeof picked === 'string' ? picked : null;
}

/** Where to write a file the app is about to produce, or `null`. Desktop only. */
export async function pickSavePath(options: PickOptions = {}): Promise<string | null> {
  if (!has('saveAs')) return null;
  const { save } = await import('./tauri');
  return (await save(options)) ?? null;
}

export interface NativeNotification {
  title: string;
  body?: string;
  /** A Windows sound name, or nothing for a silent banner. */
  sound?: string;
  extra?: Record<string, unknown>;
}

/** Ask for permission to post banners. `false` in a browser, which posts none. */
export async function requestNotifications(): Promise<boolean> {
  if (!has('nativeNotifications')) return false;
  const { isPermissionGranted, requestPermission } = await import('./tauri');
  return (await isPermissionGranted()) || (await requestPermission()) === 'granted';
}

/** Post an OS banner. Does nothing in a browser — `notify()` raises the in-app toast regardless. */
export async function sendNativeNotification(n: NativeNotification): Promise<void> {
  if (!has('nativeNotifications')) return;
  const { sendNotification } = await import('./tauri');
  sendNotification(n);
}

/** What a banner carries back when it is clicked. */
export interface NotificationAction {
  extra?: Record<string, unknown>;
}

/** Follow clicks on OS banners. Returns the unlisten; a no-op one in a browser. */
export async function onNotificationAction(
  handler: (action: NotificationAction) => void
): Promise<() => void> {
  if (!has('nativeNotifications')) return () => {};
  const { onAction } = await import('./tauri');
  const listener = await onAction((e) =>
    handler({ extra: e.notification?.extra as Record<string, unknown> | undefined })
  );
  return () => void listener.unregister();
}

/** Bring the window forward. Nothing to do in a browser — the tab is already where the user is. */
export async function focusWindow(): Promise<void> {
  if (!has('windowAttention')) return;
  const { getCurrentWindow } = await import('./tauri');
  const win = getCurrentWindow();
  await win.unminimize();
  await win.show();
  await win.setFocus();
}

/** Open a URL outside the app: the system browser, or a new tab. */
export async function openLink(url: string): Promise<void> {
  if (native()) {
    const { openerPlugin } = await import('./tauri');
    await (await openerPlugin()).openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/** Show a folder on this PC in the system file manager. The backend does it on either transport. */
export async function openPath(path: string): Promise<void> {
  await invoke('open_project_in_explorer', { path });
}

/** This build's identifier (`…portal-desktop`, or `.dev`), or `null` when it cannot be read. */
export async function appIdentifier(): Promise<string | null> {
  if (native()) {
    const { getIdentifier } = await import('./tauri');
    return getIdentifier();
  }
  return (await whoami())?.identifier ?? null;
}

/** This PC's home folder, or `null` when it cannot be read. */
export async function homeFolder(): Promise<string | null> {
  if (native()) {
    const { homeDir } = await import('./tauri');
    return homeDir();
  }
  return (await whoami())?.home_dir ?? null;
}

/**
 * `/whoami` on this page's own origin, read once.
 *
 * That origin is the dev server, whose proxy adds the instance secret, so the
 * page never holds one (ADR-0001 Part 2). Nothing else reaches this: the
 * Android thin client is a Tauri runtime and takes the branch above.
 */
interface WhoAmI {
  identifier: string | null;
  home_dir: string | null;
}
let whoamiOnce: Promise<WhoAmI | null> | undefined;

function whoami(): Promise<WhoAmI | null> {
  whoamiOnce ??= fetch('/whoami')
    .then((res) => (res.ok ? (res.json() as Promise<WhoAmI>) : null))
    .catch(() => null);
  return whoamiOnce;
}

/** The updater's verdict, or `null` where there is no updater. */
export async function checkForUpdate() {
  if (!has('updater')) return null;
  const { check } = await import('./tauri');
  return check();
}

/** Restart the app. Rejects where there is no process to restart; callers hide the button. */
export async function relaunchApp(): Promise<void> {
  if (!has('updater')) throw new Error('This build cannot restart itself.');
  const { relaunch } = await import('./tauri');
  await relaunch();
}

/** The deep-link plugin, Android only. `null` where there is none. */
export async function deepLinkPlugin() {
  if (!has('deepLink')) return null;
  const { deepLinkPlugin: load } = await import('./tauri');
  return load();
}

/** The barcode scanner, Android only. `null` where there is none. */
export async function barcodeScannerPlugin() {
  if (!has('barcodeScanner')) return null;
  const { barcodeScannerPlugin: load } = await import('./tauri');
  return load();
}

export const host = {
  has,
  pickFolder,
  pickFile,
  pickSavePath,
  requestNotifications,
  sendNativeNotification,
  onNotificationAction,
  focusWindow,
  openLink,
  openPath,
  appIdentifier,
  homeFolder,
  checkForUpdate,
  relaunchApp,
  deepLinkPlugin,
  barcodeScannerPlugin,
} as const;
