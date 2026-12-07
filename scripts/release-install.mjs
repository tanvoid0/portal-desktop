#!/usr/bin/env node
/**
 * Build the release and install it over the per-user install (Windows, NSIS).
 *
 *   pnpm release:install               build, close Portal, install, relaunch if it was running
 *   pnpm release:install --build-only  build the installer, install nothing
 *   pnpm release:install --dry-run     print what would run, change nothing
 *   pnpm release:status                installed commit vs HEAD, auto-install setting, last run
 *   pnpm release:auto on|off|status    install automatically after commit / merge / rebase on main
 *
 * `--status` and `--help` are accepted too, read-only. Any other argument is refused: a typo must
 * never fall through to a build and install.
 *
 * The git hooks (.husky/post-commit, post-merge, post-rewrite) call `--hook <name>`. By default
 * they only say that the installed build is behind. With `pnpm release:auto on` they start the
 * install in the background (log: ~/.portal-desktop/release-install.log). It restarts Portal,
 * which is the shared task board for every session, so it is off until you turn it on.
 *
 * Builds the WORKING TREE, uncommitted changes included, like `pnpm tauri:build`.
 * Per-machine details this handles, so nobody has to remember them:
 *  - src-tauri/.cargo/config.toml points at a drive that may not exist: falls back to <repo drive>:\build\cargo.
 *  - No updater signing key: turns createUpdaterArtifacts off for the build.
 *  - The installer kills every agent-platformd.exe, a dev build's sidecar included.
 *  - A staged restore (portal_desktop.db.restore-pending) applies at the next launch: no relaunch then.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SELF = fileURLToPath(import.meta.url);
const BRANCH = 'main'; // releases are built from here, same as prepare-release.mjs

const STATE_DIR = join(homedir(), '.portal-desktop');
const STATE_PATH = join(STATE_DIR, 'release-install.json');
const LOCK_PATH = join(STATE_DIR, 'release-install.lock');
const LOG_PATH = join(STATE_DIR, 'release-install.log');

const EXE =
  process.env.PORTAL_EXE ??
  join(process.env.LOCALAPPDATA ?? '', 'Portal Desktop', 'portal_desktop.exe');
const INSTALL_DIR = dirname(EXE);
const DATA_DIR = join(process.env.APPDATA ?? '', 'com.tanvoid0.portal-desktop');

// Files that do not change the app. A commit touching only these is not "behind".
const NOT_IN_BUILD = ['docs', '.claude', '.husky', '.github', '.cursor', '.portal', '*.md'];
// Never staged or counted as "dirty": agent session notes.
const IGNORED = [':(exclude).claude'];

const say = (msg) => console.log(`[release-install] ${msg}`);

/** @param {...string} args */
const git = (...args) =>
  execFileSync('git', args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

const gitOk = (...args) => spawnSync('git', args, { cwd: ROOT, stdio: 'ignore' }).status === 0;
const short = (sha) => String(sha).slice(0, 8);

/** PowerShell one-liner. `script` is trusted (built here); values go through `$env:ARG`. */
function ps(script, arg = '') {
  const r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, ARG: arg },
  });
  return (r.stdout ?? '').trim();
}

// --- state ------------------------------------------------------------------------------------

function readState() {
  try {
    return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function writeState(patch) {
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(STATE_PATH, JSON.stringify({ ...readState(), ...patch }, null, 2));
}

/** Why the installed build is behind HEAD, or null when it is current. */
function staleReason() {
  const { installed } = readState();
  const head = git('rev-parse', 'HEAD');
  if (!installed?.commit) return 'nothing installed from here yet';
  if (installed.commit === head) return null;
  // Same build inputs under another sha (reword, rebase onto the same base, docs-only commit).
  const unchanged = gitOk(
    'diff',
    '--quiet',
    installed.commit,
    head,
    '--',
    '.',
    ...NOT_IN_BUILD.map((p) => `:(exclude)${p}`)
  );
  return unchanged ? null : `installed ${short(installed.commit)}, HEAD is ${short(head)}`;
}

const autoOn = () => {
  try {
    return git('config', '--get', 'portal.autoInstall') === 'true';
  } catch {
    return false; // unset
  }
};

// --- build ------------------------------------------------------------------------------------

/** Cargo dirs from the config, or a fallback when their drive is missing. */
function cargoSetup() {
  const config = readFileSync(join(ROOT, 'src-tauri/.cargo/config.toml'), 'utf8');
  const fromConfig = (key) => config.match(new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm'))?.[1];
  const missing = (p) => !existsSync(parse(p).root);
  const fallback =
    process.env.PORTAL_BUILD_ROOT ?? join(parse(ROOT).root, 'build', 'cargo', 'portal-desktop');

  let target = process.env.CARGO_TARGET_DIR ?? fromConfig('target-dir');
  const build = process.env.CARGO_BUILD_BUILD_DIR ?? fromConfig('build-dir');
  const env = {};
  if (target && missing(target)) {
    target = fallback;
    env.CARGO_TARGET_DIR = target;
  }
  if (build && missing(build)) {
    env.CARGO_BUILD_BUILD_DIR = join(target ?? fallback, 'build', '{workspace-path-hash}');
  }
  return {
    env,
    bundleDir: join(target ?? join(ROOT, 'src-tauri', 'target'), 'release', 'bundle', 'nsis'),
  };
}

const hasSigningKey = () =>
  Boolean(process.env.TAURI_SIGNING_PRIVATE_KEY || process.env.TAURI_SIGNING_PRIVATE_KEY_PATH);

const version = () =>
  JSON.parse(readFileSync(join(ROOT, 'src-tauri/tauri.conf.json'), 'utf8')).version;

/**
 * The sidecar is downloaded from GitHub on a fresh checkout, and the anonymous API limit is
 * easy to hit (403). fetch-agent-platformd.mjs reads GITHUB_TOKEN, so lend it the `gh` login.
 */
function githubToken() {
  if (process.env.GITHUB_TOKEN) return {};
  const r = spawnSync('gh', ['auth', 'token'], { encoding: 'utf8', shell: true });
  const token = r.status === 0 ? r.stdout.trim() : '';
  return token ? { GITHUB_TOKEN: token } : {};
}

function run(cmd, args, env) {
  // shell: pnpm is pnpm.cmd on Windows. Every arg is quoted by the caller.
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: true,
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) throw new Error(`${cmd} ${args[0] ?? ''} failed (exit ${r.status})`);
}

/** Builds the NSIS installer and returns its path. */
function build(setup) {
  const startedAt = Date.now();
  const args = [
    'tauri',
    'build',
    '--bundles',
    'nsis',
    '--config',
    'src-tauri/tauri.sidecar.conf.json',
  ];
  let tmpConfig;
  if (!hasSigningKey()) {
    tmpConfig = join(tmpdir(), 'portal-release-install.tauri.json');
    writeFileSync(tmpConfig, JSON.stringify({ bundle: { createUpdaterArtifacts: false } }));
    args.push('--config', `"${tmpConfig}"`);
  }
  try {
    run('node', ['scripts/fetch-agent-platformd.mjs'], { ...setup.env, ...githubToken() });
    run('pnpm', args, setup.env);
  } finally {
    if (tmpConfig) rmSync(tmpConfig, { force: true });
  }

  const name = (f) => f.startsWith(`Portal Desktop_${version()}_`) && f.endsWith('-setup.exe');
  const found = existsSync(setup.bundleDir) ? readdirSync(setup.bundleDir).filter(name) : [];
  const fresh = found
    .map((f) => join(setup.bundleDir, f))
    .filter((p) => statSync(p).mtimeMs >= startedAt - 1000);
  if (!fresh.length) throw new Error(`Build finished but no new installer in ${setup.bundleDir}`);
  return fresh[0];
}

// --- install ----------------------------------------------------------------------------------

const portalRunning = () =>
  Number(
    ps(
      `@(Get-Process portal_desktop -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:ARG }).Count`,
      EXE
    )
  ) > 0;

/** Sidecars that are not the installed one: a running dev build's. */
const devSidecars = () =>
  Number(
    ps(
      `@(Get-Process agent-platformd -ErrorAction SilentlyContinue | Where-Object { $_.Path -ne $env:ARG }).Count`,
      join(INSTALL_DIR, 'agent-platformd.exe')
    ) || 0
  );

/**
 * Asks the installed Portal to exit (it cleans up its own sidecar). True once it is gone.
 * Sends WM_CLOSE to the app windows by class, like clicking X: `Process.CloseMainWindow()`
 * can pick Tao's untitled helper window, which ignores it. The app may still refuse (a
 * project move is running).
 */
function closePortal() {
  ps(
    `$u = Add-Type -Name User32 -Namespace Portal -PassThru -MemberDefinition '
      [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, IntPtr title);
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
      [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr window, uint msg, IntPtr w, IntPtr l);'
    $apps = @(Get-Process portal_desktop -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:ARG })
    $windows = @()
    $h = [IntPtr]::Zero
    while (($h = $u::FindWindowEx([IntPtr]::Zero, $h, 'Tauri Window', [IntPtr]::Zero)) -ne [IntPtr]::Zero) { $windows += $h }
    foreach ($window in $windows) {
      $owner = [uint32]0
      [void]$u::GetWindowThreadProcessId($window, [ref]$owner)
      if ($apps.Id -contains $owner) { [void]$u::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }
    }
    $apps | ForEach-Object { [void]$_.WaitForExit(30000) }`,
    EXE
  );
  return !portalRunning();
}

function install(installer, { interactive, auto }) {
  const wasRunning = portalRunning();
  if (devSidecars() > 0) {
    const msg =
      'a dev build is running and the installer will stop its agent-platformd (the dev app stays up)';
    if (auto) throw new Error(`Not installing: ${msg}. Run pnpm release:install when ready.`);
    say(`Heads up: ${msg}.`);
  }
  if (wasRunning && !closePortal()) {
    throw new Error(
      'Portal did not exit within 30s. Close it, then run pnpm release:install again.'
    );
  }
  say(`Installing ${installer}`);
  const r = spawnSync(installer, [interactive ? '/P' : '/S', '/UPDATE'], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Installer exited with ${r.status}`);

  if (!wasRunning) return say('Portal was not running; left closed.');
  if (existsSync(join(DATA_DIR, 'portal_desktop.db.restore-pending'))) {
    return say('A restore is staged and applies at the next launch, so Portal was not relaunched.');
  }
  say('Relaunching Portal...');
  spawnSync(process.execPath, [join(ROOT, 'scripts/ensure-portal.mjs')], { stdio: 'inherit' });
}

// --- run --------------------------------------------------------------------------------------

/** Pid of the install that holds the lock, or null (a dead owner's lock is cleared). */
function lockOwner() {
  try {
    const pid = Number(readFileSync(LOCK_PATH, 'utf8').trim());
    process.kill(pid, 0);
    return pid;
  } catch (error) {
    if (error?.code !== 'ENOENT') rmSync(LOCK_PATH, { force: true });
    return null;
  }
}

function lock(quiet) {
  mkdirSync(STATE_DIR, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const owner = lockOwner();
    if (owner) {
      if (!quiet) say(`Another install is running (pid ${owner}); log: ${LOG_PATH}`);
      return false;
    }
    try {
      writeFileSync(LOCK_PATH, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      // lost the race to another process; look at who holds it
    }
  }
  return false;
}

async function main(flags, auto) {
  if (process.platform !== 'win32') throw new Error('Installing the NSIS build is Windows-only.');
  const setup = cargoSetup();
  const head = git('rev-parse', 'HEAD');
  const dirty = Boolean(git('status', '--porcelain', '--', '.', ...IGNORED));

  if (flags.has('--dry-run')) {
    say(`Would build ${version()} from ${short(head)}${dirty ? ' + uncommitted changes' : ''}`);
    say(`Cargo overrides: ${JSON.stringify(setup.env)}`);
    say(`Signing key set: ${hasSigningKey()} (off: updater artifacts disabled for the build)`);
    say(`Installer dir: ${setup.bundleDir}`);
    say(`Installed exe: ${EXE} (running: ${portalRunning()}, dev sidecars: ${devSidecars()})`);
    say(`Behind HEAD: ${staleReason() ?? 'no'}`);
    return;
  }

  if (!lock(auto)) return;
  try {
    for (let pass = 0; pass < 3; pass++) {
      const at = new Date().toISOString();
      const commit = git('rev-parse', 'HEAD');
      const isDirty = Boolean(git('status', '--porcelain', '--', '.', ...IGNORED));
      if (isDirty) say('Uncommitted changes are included in this build.');
      try {
        const installer = build(setup);
        if (flags.has('--build-only')) {
          writeState({ last: { ok: true, at, commit, builtOnly: true } });
          return say(`Built ${installer}`);
        }
        install(installer, { interactive: !auto, auto });
        writeState({
          installed: { commit, version: version(), dirty: isDirty, at: new Date().toISOString() },
          last: { ok: true, at, commit },
        });
        say(`Installed ${version()} from ${short(commit)}.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        writeState({ last: { ok: false, at, commit, error: message } });
        throw error;
      }
      // Auto: a commit landed during the build, so go again. Manual: one build is what was asked for.
      if (!auto || !staleReason()) return;
      say('HEAD moved during the build; building again.');
    }
  } finally {
    rmSync(LOCK_PATH, { force: true });
  }
}

// --- git hooks and toggles --------------------------------------------------------------------

function gitMidOperation() {
  return ['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].some(
    (name) => existsSync(resolve(ROOT, git('rev-parse', '--git-path', name)))
  );
}

function onHook(name, kind) {
  if (git('branch', '--show-current') !== BRANCH) return;
  // post-commit also fires on each commit a rebase replays; post-rewrite / post-merge fire once, at the end.
  if (name === 'post-commit' && gitMidOperation()) return;
  // An amend already ran post-commit; post-rewrite would only repeat it.
  if (name === 'post-rewrite' && kind === 'amend') return;
  const reason = staleReason();
  if (!reason) return;

  if (!autoOn()) {
    const failed = readState().last;
    console.log(
      `portal: installed release is behind (${reason}). Install it: pnpm release:install`
    );
    if (failed?.ok === false) console.log(`portal: the last attempt failed: ${failed.error}`);
    return;
  }
  if (lockOwner()) return; // a running install rechecks HEAD itself when it finishes
  const log = openSync(LOG_PATH, 'w');
  spawn(process.execPath, [SELF, '--auto'], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', log, log],
  }).unref();
  closeSync(log);
  console.log(`portal: installing the new release in the background (${reason}). Log: ${LOG_PATH}`);
}

function setAuto(value) {
  if (value === 'on' || value === 'off') {
    git('config', '--local', 'portal.autoInstall', value === 'on' ? 'true' : 'false');
  } else if (value !== undefined && value !== 'status') {
    throw new Error('Usage: pnpm release:auto on|off|status');
  }
  say(`Auto-install after commit / merge / rebase on ${BRANCH}: ${autoOn() ? 'ON' : 'off'}`);
}

function status() {
  const { installed, last } = readState();
  say(
    `Installed: ${installed ? `${installed.version} from ${short(installed.commit)}${installed.dirty ? ' (+ uncommitted)' : ''} at ${installed.at}` : 'nothing recorded'}`
  );
  say(`HEAD: ${short(git('rev-parse', 'HEAD'))} on ${git('branch', '--show-current')}`);
  say(`Behind: ${staleReason() ?? 'no'}`);
  say(`Last run: ${last ? `${last.ok ? 'ok' : `FAILED: ${last.error}`} (${last.at})` : 'none'}`);
  say(`Auto-install: ${autoOn() ? 'ON' : 'off'}  Log: ${LOG_PATH}`);
}

// ---------------------------------------------------------------------------------------------

const USAGE = `Usage:
  pnpm release:install [--build-only] [--dry-run]
  pnpm release:status
  pnpm release:auto on|off|status`;

const HOOKS = ['post-commit', 'post-merge', 'post-rewrite'];

/** What the arguments ask for, or null when any of them is unknown. */
function command(args) {
  const [first, ...rest] = args;
  const alone = rest.length === 0;
  if (first === '--hook') {
    const [name, kind] = rest;
    const known = HOOKS.includes(name) && rest.length <= 2 && !kind?.startsWith('-');
    return known ? () => onHook(name, kind) : null;
  }
  if (first === 'auto') return rest.length <= 1 ? () => setAuto(rest[0]) : null;
  if (alone && (first === 'status' || first === '--status')) return status;
  if (alone && first === '--help') return () => console.log(USAGE);
  if (alone && first === '--auto') return () => main(new Set(), true); // started by onHook
  // Only these may reach a build. No arguments at all is the plain install.
  const install = args.every((a) => a === '--build-only' || a === '--dry-run');
  return install ? () => main(new Set(args), false) : null;
}

const args = process.argv.slice(2);

try {
  const action = command(args);
  if (!action) throw new Error(`Unknown arguments: ${args.join(' ')}\n${USAGE}`);
  await action();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  // A git hook must never fail the commit, merge or rebase that triggered it.
  process.exitCode = args.includes('--hook') ? 0 : 1;
}
