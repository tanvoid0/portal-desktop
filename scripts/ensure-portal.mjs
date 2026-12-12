// What any Claude session/agent should run instead of blindly calling
// `pnpm tauri:dev` when it just wants Portal's shared daemon (port 18420) up
// and reachable — see this repo's CLAUDE.md. Idempotent and lock-protected:
// safe to call from multiple sessions/agents at once.
//
//   node scripts/ensure-portal.mjs
//
// Launches the INSTALLED RELEASE, never a build from this repo. The board is
// real data and lives in the release's database. A debug build runs under its
// own identifier, data dir and daemon port (18421) — see portal-core's
// app_paths.rs — so it can never answer here or migrate the release's
// database. `PORTAL_EXE` overrides where the release is looked for.
//
// Only the installed release counts as "up" here: this script used to take any
// successful /health reply on the port as Portal, so another program listening
// on 18420 made it report success and every later call fail. /health now names
// the instance (daemon::health), which is what `probe` checks.
//
// Where it looks: the release's own `daemon.json` (scripts/portal-daemon.mjs),
// so a release that had to take a free port is found on that port instead of
// waited for on 18420. It also reports whether the secret every caller needs
// (ADR-0001 L2) is readable, since a caller that cannot read it is a caller the
// app will refuse once the no-secret pass closes.
//
// ponytail: a lock file + PID liveness check is a simpler guard than a real
// mutex/IPC mechanism — good enough for "don't launch two of these on one
// machine". Upgrade to something more robust only if this races in practice.
import { spawn } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  RELEASE_INSTANCE,
  discoverDaemon,
  pidAlive,
  probePort,
  readDaemonFile,
} from './portal-daemon.mjs';

// Where the Windows installer puts a per-user install. Elsewhere: set PORTAL_EXE.
const EXE_PATH =
  process.env.PORTAL_EXE ??
  (process.platform === 'win32' && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Portal Desktop', 'portal_desktop.exe')
    : '');

const FORCED_PORT = process.env.PORTAL_DAEMON_PORT;
const DEFAULT_PORT = '18420';
const LOCK_DIR = join(homedir(), '.portal-desktop');
const LOCK_PATH = join(LOCK_DIR, 'daemon.lock');
const LOG_PATH = join(tmpdir(), 'portal-desktop-ensure.log');

/** Where the release is: what the caller forced, else what the running
 * instance's own `daemon.json` says, else the default. Read each time, because
 * the port a launch settles on is only known once the app has written it. */
function port() {
  return FORCED_PORT ?? String(readDaemonFile(RELEASE_INSTANCE)?.port ?? DEFAULT_PORT);
}

/** What answered on the port, as far as we can tell:
 * `'portal'` — the installed release; `'other'` — something else is listening;
 * `'none'` — nothing answered. */
async function probe(timeoutMs = 1500) {
  const { what, body } = await probePort(port(), timeoutMs);
  if (what !== 'portal') return what;
  // An older release predates `instance` in /health. Its name is already proof
  // enough that it is Portal; the instance check only has to catch a dev build.
  if (body.instance !== undefined && body.instance !== RELEASE_INSTANCE) return 'other';
  return 'portal';
}

async function health(timeoutMs = 1500) {
  return (await probe(timeoutMs)) === 'portal';
}

/** One line on whether a caller can prove itself to what is running — the
 * `X-Portal-Secret` every client sends (ADR-0001 L2). Not a failure when it is
 * missing: the installed release still lets a native caller in without it, and
 * logs each one. */
async function secretNote() {
  const found = await discoverDaemon(
    FORCED_PORT ? { port: port() } : { instance: RELEASE_INSTANCE }
  );
  if (found.ok) return found.secret ? ', secret readable' : ', no secret in daemon.json';
  return `, no secret (${found.reason}) — callers fall back to the no-secret pass`;
}

async function pollHealth(maxMs) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    if (await health()) return true;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

/** Last `n` lines of the spawn log, for printing inline on failure — the
 * caller (another session, an agent) should not have to go find the file
 * itself just to learn why the build failed. */
function logTail(n = 40) {
  try {
    const lines = readFileSync(LOG_PATH, 'utf8').split('\n');
    return lines.slice(-n).join('\n').trim();
  } catch {
    return '';
  }
}

// Exit codes below release the lock first — `process.exit()` tears the
// process down immediately and does not run a pending `finally`, so cleanup
// has to happen before each call, not after it.
function finish(code, message) {
  if (message) (code === 0 ? console.log : console.error)(message);
  rmSync(LOCK_PATH, { force: true });
  process.exit(code);
}

async function main() {
  const first = await probe();
  if (first === 'portal') {
    console.log(`Portal already running (shared instance) on :${port()}${await secretNote()}`);
    return;
  }
  if (first === 'other') {
    console.error(
      `Something other than Portal is listening on :${port()}.
` + 'Portal cannot be reached there. Close that program, or point PORTAL_DAEMON_PORT elsewhere.'
    );
    process.exitCode = 1;
    return;
  }

  if (!EXE_PATH || !existsSync(EXE_PATH)) {
    console.error(
      `No installed Portal Desktop at ${EXE_PATH || '(unknown path)'}.\n` +
        'Install the release build, or set PORTAL_EXE to its executable.'
    );
    process.exitCode = 1;
    return;
  }

  mkdirSync(LOCK_DIR, { recursive: true });

  let haveLock = false;
  try {
    writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' });
    haveLock = true;
  } catch {
    const stalePid = Number(readFileSync(LOCK_PATH, 'utf8').trim());
    if (!pidAlive(stalePid)) {
      rmSync(LOCK_PATH, { force: true });
      try {
        writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' });
        haveLock = true;
      } catch {
        // Someone else grabbed it between our delete and retry — fall through to polling.
      }
    }
  }

  if (!haveLock) {
    console.log('Another process is already starting Portal — waiting for it...');
    const up = await pollHealth(60_000);
    if (up) {
      console.log(`Portal is up on :${port()}${await secretNote()}`);
      return;
    }
    console.error('Timed out waiting for Portal to come up.');
    process.exitCode = 1;
    return;
  }

  const log = openSync(LOG_PATH, 'a');
  writeSync(log, `\n--- ${new Date().toISOString()} run ${EXE_PATH} ---\n`);
  const app = spawn(EXE_PATH, [], {
    cwd: dirname(EXE_PATH),
    // The app writes to the log file itself. Never a pipe: this script exits once
    // the app answers, and a `println!` into a pipe with no reader panics it.
    stdio: ['ignore', log, log],
    detached: true,
  });
  closeSync(log);
  app.unref();

  const up = await pollHealth(60_000);
  if (up) return finish(0, `Portal is up on :${port()}${await secretNote()}`);
  finish(
    1,
    `Portal did not come up within 60s after launch.\n--- tail of ${LOG_PATH} ---\n${logTail() || '(empty — the process may not have started at all)'}`
  );
}

main();
