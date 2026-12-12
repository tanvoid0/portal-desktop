// Launch a Portal Desktop dev instance. Instance 1 is what `pnpm tauri:dev`
// runs; 2 and up run alongside it.
//
//   node scripts/dev-instance.mjs 2
//
// `--web` (what `pnpm dev:web` runs) starts the same instance with no window:
// vite and the backend come up as usual, the window does not, and the UI is
// whatever browser you point at the dev server. See `headless()` in
// src-tauri/src/lib.rs and ADR-0001 step L1.
//
// Instance 1 keeps the same preferred vite port, CDP port and data directory as
// before, so existing data is untouched.
// Instance N > 1 gets its own of each:
//
//   vite      1420 + (N-1)   — vite.config.ts reads PORTAL_DEV_PORT
//   CDP       9222 + (N-1)   — WebView2 reads WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
//   data dir  <app data>/instance-N — src-tauri/src/lib.rs reads PORTAL_INSTANCE
//   daemon    18421 + (N-1)  — daemon::configured_port reads PORTAL_DAEMON_PORT
//   target    I:/build/cargo/portal-desktop-instance-N — Windows will not relink a
//             running .exe. Per-machine: CARGO_TARGET_DIR / CARGO_BUILD_BUILD_DIR
//             override it, and with no I: drive it is src-tauri/target/instance-N.
//
// The data directory is the one that actually matters: both instances otherwise
// open the same portal_desktop.db, and two SQLite writers on one file corrupts it.
//
// Every `pnpm tauri:dev` goes through here, so the two ports and the secret are
// chosen once and passed down (PORTAL_DEV_PORT, PORTAL_DAEMON_PORT,
// PORTAL_DAEMON_SECRET): vite always knows where the backend is, the backend
// knows what proves a caller, and a Rust rebuild mid-session keeps both — so the
// page in the browser does not have to be reloaded to learn a new secret.
//
// This script never closes another program: a taken port means the next free
// one, printed on the way up.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';

const PORT_BASE = 1420;
const CDP_BASE = 9222;
const DAEMON_BASE = 18421;

/** Instance number from argv. Defaults to 1. */
function instanceNumber(raw) {
  const n = Number(raw ?? 1);
  if (!Number.isInteger(n) || n < 1 || n > 9) {
    console.error(`dev-instance: expected an instance number 1-9, got ${JSON.stringify(raw)}`);
    process.exit(1);
  }
  return n;
}

function run(command, args, env) {
  // Windows needs a shell to resolve the `pnpm` .cmd shim — Node refuses to
  // spawn it directly. Every argument below is therefore shell-safe by
  // construction: a port number, or a relative path with no spaces or quotes.
  const child = spawn(command, args, {
    env,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  child.on('exit', (code) => process.exit(code ?? 0));
  child.on('error', (err) => {
    console.error(`dev-instance: failed to run ${command}: ${err.message}`);
    process.exit(1);
  });
}

/** Whether `port` can be bound right now. A dev server is only ever wanted on
 * loopback, which is also the address vite binds, so this asks the same question
 * the real bind will. */
function portFree(port) {
  return new Promise((done) => {
    const probe = createServer();
    probe.once('error', () => done(false));
    probe.once('listening', () => probe.close(() => done(true)));
    probe.listen(port, '127.0.0.1');
  });
}

/** `preferred`, or the next free port after it. Never kills the holder: another
 * program on 1420 (a notebook, another checkout's vite, the editor's preview)
 * is not ours to close, and killing instance 1's vite used to sever its window
 * from its frontend. */
async function pickDevPort(preferred) {
  for (let port = preferred; port < preferred + 20; port += 1) {
    // eslint-disable-next-line no-await-in-loop -- ports are tried in order; a parallel probe would not tell us which is lowest-free.
    if (await portFree(port)) return port;
  }
  console.error(
    `dev-instance: ports ${preferred}-${preferred + 19} are all in use. Free one, or set PORTAL_DEV_PORT.`
  );
  process.exit(1);
}

const args = process.argv.slice(2);
const web = args.includes('--web');
const n = instanceNumber(args.find((a) => a !== '--web'));
const vitePort = await pickDevPort(PORT_BASE + (n - 1));
const cdpPort = CDP_BASE + (n - 1);
// The backend's port is passed explicitly, so it fails loudly rather than moving
// somewhere vite and the page would not find it. Instance 1 keeps 18421
// (daemon::DEV_PORT), 2 and up take the next ones.
const daemonPort = await pickDevPort(DAEMON_BASE + (n - 1));

const env = {
  ...process.env,
  PORTAL_DEV_PORT: String(vitePort),
  PORTAL_DAEMON_PORT: String(daemonPort),
  // 32 bytes as hex, the same shape the backend mints for itself
  // (src-tauri/src/daemon/instance.rs). Only a debug build accepts one this way.
  PORTAL_DAEMON_SECRET: process.env.PORTAL_DAEMON_SECRET ?? randomBytes(32).toString('hex'),
  PORTAL_INSTANCE: String(n),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdpPort}`,
};

// Read by `headless()` in src-tauri/src/lib.rs, which empties the window list
// before Tauri builds the app. Only set when asked for: a plain `tauri:dev`
// must still open its window.
if (web) env.PORTAL_HEADLESS = '1';

// Instance 1 holds target/debug/portal_desktop.exe open while it runs, and Windows
// refuses to let cargo replace a running binary ("Access is denied", os error 5), so
// instance 2 cannot link at all until it builds somewhere else. Costs a separate
// build tree per instance; there is no sharing a target dir with a running .exe.
if (n > 1) {
  // I: has the free space (D: runs tight; a cold build is 3+ GB). A caller-set
  // CARGO_TARGET_DIR / CARGO_BUILD_BUILD_DIR wins; no I: drive falls back to D:.
  env.CARGO_TARGET_DIR ||= existsSync('I:/')
    ? `I:/build/cargo/portal-desktop-instance-${n}`
    : resolve('src-tauri/target', `instance-${n}`);
  // The config's build-dir is per workspace path, so without this instance 2 would
  // relink into instance 1's deps/, where its running .exe is hard-linked from.
  env.CARGO_BUILD_BUILD_DIR ||= env.CARGO_TARGET_DIR;
  // Every process sharing a WebView2 user-data folder must pass identical browser
  // arguments. Ours differ by --remote-debugging-port, so instance 2 dies on startup
  // with HRESULT 0x8007139F ("group or resource is not in the correct state") until
  // it gets a folder of its own.
  env.WEBVIEW2_USER_DATA_FOLDER = resolve('src-tauri/target', `instance-${n}`, 'webview2');
}

// devUrl lives in tauri.conf.json as a literal; `--config` merges an override.
// It goes in a file rather than on the command line: the argument would be JSON,
// and the shell we need on Windows (above) would mangle its quotes. The path is
// repo-relative so it stays space-free wherever the repo lives.
const overridePath = `src-tauri/.tauri-instance-${n}.conf.json`;
writeFileSync(
  overridePath,
  JSON.stringify({ build: { devUrl: `http://localhost:${vitePort}` } }, null, 2)
);

console.log(
  `dev-instance ${n}${web ? ' (no window)' : ''}: vite http://localhost:${vitePort} · backend :${daemonPort} · CDP :${cdpPort} · data dir ` +
    (n === 1 ? '(default)' : `instance-${n}`)
);
if (web) {
  console.log(
    `dev-instance ${n}: open http://localhost:${vitePort} - no Portal window will appear`
  );
}

run('pnpm', ['exec', 'tauri', 'dev', '--config', overridePath], env);
