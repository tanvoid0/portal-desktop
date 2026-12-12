// How a program on this PC finds a Portal instance and proves it may use it.
//
// Every running Portal writes `daemon.json` into its own config directory
// (`src-tauri/src/daemon/instance.rs` is the writer):
//
//   { "instance": "com.tanvoid0.portal-desktop", "port": 18420,
//     "pid": 1234, "secret": "<64 hex characters>", "version": "x.y.z" }
//
// A client reads that file, checks the pid is alive and that `/health` names
// the same instance — which catches a file a crash left behind whose port now
// belongs to something else — and sends the secret in `X-Portal-Secret`.
//
// That header is what the daemon will require (ADR-0001 L2,
// `docs/architecture/adr-0001-browser-support.md`). The installed release still
// lets a native caller in without it and logs each one, so a script that sends
// nothing keeps working for now and shows up in the app log as something to
// fix; a debug build already refuses it.
//
// The secret is this run's, not a password: it changes every time Portal
// starts. Never log it, never put it in a URL, and never write it anywhere
// else — read the file each time instead.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** The identifier the installed release runs under — portal-core's app_paths.rs. */
export const RELEASE_INSTANCE = 'com.tanvoid0.portal-desktop';
/** A plain debug build. Numbered copies are `${DEV_INSTANCE}.instance-N`. */
export const DEV_INSTANCE = 'com.tanvoid0.portal-desktop.dev';

export const SECRET_HEADER = 'X-Portal-Secret';

/** Where the installed release prefers to listen (`daemon::DEFAULT_PORT`). */
export const DEFAULT_PORT = 18420;

/** Where Rust's `dirs::config_dir()` points on this platform. */
function configDir() {
  if (process.platform === 'win32') return process.env.APPDATA ?? '';
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config');
}

/** `daemon.json`'s path for one instance identifier. */
export function daemonFilePath(instance = RELEASE_INSTANCE) {
  return join(configDir(), instance, 'daemon.json');
}

/** One instance's `daemon.json`, or `null` if it isn't there or isn't readable JSON. */
export function readDaemonFile(instance = RELEASE_INSTANCE) {
  const path = daemonFilePath(instance);
  try {
    const file = JSON.parse(readFileSync(path, 'utf8'));
    return typeof file?.port === 'number' ? { ...file, path } : null;
  } catch {
    return null;
  }
}

/** Every instance that has written a `daemon.json`, release and dev copies alike. */
export function readAllDaemonFiles() {
  const root = configDir();
  let names = [];
  try {
    names = readdirSync(root).filter((name) => name.startsWith(RELEASE_INSTANCE));
  } catch {
    return [];
  }
  return names.map((name) => readDaemonFile(name)).filter((file) => file !== null);
}

/** Whether the process that wrote a `daemon.json` is still running. */
export function pidAlive(pid) {
  if (typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    // EPERM: it exists and belongs to someone else — alive either way.
    return e?.code === 'EPERM';
  }
}

/** `/health`, or `null` when nothing answered with Portal's own JSON. */
export async function health(port, timeoutMs = 1500) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const body = await res.json();
    return body?.name === 'portal-desktop' ? body : null;
  } catch {
    return null;
  }
}

/**
 * What is on a port: `'portal'` (Portal's own `/health`, with its `body`),
 * `'other'` (something answered, but not Portal), `'none'` (nothing answered).
 * `discoverDaemon` folds the last two into one `not-portal`; a script that has
 * to tell a squatter from an empty port wants them apart.
 */
export async function probePort(port, timeoutMs = 1500) {
  let answered = false;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    answered = true;
    if (!res.ok) return { what: 'other', body: null };
    const body = await res.json();
    return body?.name === 'portal-desktop'
      ? { what: 'portal', body }
      : { what: 'other', body: null };
  } catch {
    // Nothing listening, or something that answered without JSON — a squatter
    // either way once it answered at all.
    return { what: answered ? 'other' : 'none', body: null };
  }
}

/**
 * Find a running instance and the secret to call it with.
 *
 * Give `instance` (the identifier, the usual case) or `port` (which instance
 * holds it is then whatever its own file says). Returns
 * `{ instance, port, secret, version, headers }`, or `null` with `reason` set
 * when there is nothing to call:
 *
 * - `no-file` — nothing has written `daemon.json` for it;
 * - `stale-pid` — the file is there but its process is gone (a crash);
 * - `not-portal` — something else holds the port now, or Portal is still coming up;
 * - `wrong-instance` — the port answers as another Portal (a dev build on the
 *   release's port, say), so this file is not about what is listening.
 *
 * An older release that predates `instance` in `/health` is accepted on its
 * name alone: the identifier check is only there to catch a different Portal.
 */
export async function discoverDaemon({ instance, port, timeoutMs = 1500 } = {}) {
  const file = port
    ? (readAllDaemonFiles().find((f) => f.port === Number(port)) ?? null)
    : readDaemonFile(instance ?? RELEASE_INSTANCE);
  if (!file) return { ok: false, reason: 'no-file', port: port ?? null };
  if (!pidAlive(file.pid)) return { ok: false, reason: 'stale-pid', port: file.port };

  const answered = await health(file.port, timeoutMs);
  if (!answered) return { ok: false, reason: 'not-portal', port: file.port };
  if (answered.instance !== undefined && answered.instance !== file.instance) {
    return { ok: false, reason: 'wrong-instance', port: file.port, found: answered.instance };
  }

  return {
    ok: true,
    instance: file.instance,
    port: file.port,
    secret: file.secret,
    version: file.version,
    base: `http://127.0.0.1:${file.port}`,
    headers: { 'content-type': 'application/json', [SECRET_HEADER]: file.secret },
  };
}

/** What `discoverDaemon` could not do, in one line for a script to print. */
export function explain(found, instance = RELEASE_INSTANCE) {
  switch (found.reason) {
    case 'no-file':
      return `Portal (${instance}) is not running: no ${daemonFilePath(instance)}`;
    case 'stale-pid':
      return `Portal (${instance}) left a daemon.json behind on port ${found.port}; its process is gone`;
    case 'not-portal':
      return `nothing Portal-shaped answers on port ${found.port}`;
    case 'wrong-instance':
      return `port ${found.port} answers as ${found.found}, not ${instance}`;
    default:
      return `cannot reach Portal (${instance})`;
  }
}

/**
 * Where to send a call, and what to send with it.
 *
 * `proven` when `daemon.json` named this instance and its process is alive: the
 * secret goes in the headers. Otherwise, if Portal itself answers on the port,
 * the call goes without one — the installed release still allows that and logs
 * each such caller (ADR-0001 L2), and a release that predates `daemon.json` is
 * reachable no other way. `null` when nothing Portal-shaped is there at all,
 * with the `discoverDaemon` reason on it for the message.
 */
export async function callTarget(options = {}) {
  const found = await discoverDaemon(options);
  if (found.ok) return { ...found, proven: true };

  const port = Number(options.port ?? found.port ?? DEFAULT_PORT);
  const { what, body } = await probePort(port, options.timeoutMs ?? 1500);
  if (what !== 'portal') return { ...found, ok: false, port };
  // A named instance has to be the one that answered; with none named, whatever
  // Portal is on the port is what the caller asked for.
  const wanted = options.instance;
  if (wanted && body.instance !== undefined && body.instance !== wanted) {
    return { ok: false, reason: 'wrong-instance', port, found: body.instance };
  }
  return {
    ok: true,
    proven: false,
    reason: found.reason,
    instance: body.instance ?? null,
    port,
    secret: null,
    version: body.version,
    base: `http://127.0.0.1:${port}`,
    headers: { 'content-type': 'application/json' },
  };
}

/**
 * `POST /rpc/<command>`, with this instance's secret where there is one (see
 * [callTarget]). Throws with the daemon's own `error` text, and its `code` (the
 * ADR's Part 3) on the error object, so a caller can tell `unauthenticated`
 * from a command that failed.
 */
export async function rpc(command, args = {}, options = {}) {
  const found = options.found ?? (await callTarget(options));
  if (!found.ok) throw new Error(`Portal ${command}: ${explain(found, options.instance)}`);

  const res = await fetch(`${found.base}/rpc/${command}`, {
    method: 'POST',
    headers: found.headers,
    body: JSON.stringify(args),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const error = new Error(`Portal ${command}: ${body?.error ?? `HTTP ${res.status}`}`);
    error.code = body?.code;
    error.status = res.status;
    throw error;
  }
  return body;
}
