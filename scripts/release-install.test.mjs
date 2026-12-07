// Runs a COPY of release-install.mjs from a temp folder. The copy has no src-tauri/, so arguments
// that do reach the build fail there instead of installing over the real Portal.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let dir;
let env;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-install-test-'));
  // GIT_* (set inside a git hook) would point git back at the real repo.
  env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  Object.assign(env, { HOME: dir, USERPROFILE: dir }); // the script's state and lock dir

  mkdirSync(join(dir, 'scripts'));
  const script = fileURLToPath(new URL('./release-install.mjs', import.meta.url));
  copyFileSync(script, join(dir, 'scripts', 'release-install.mjs'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env, stdio: 'ignore' });
  git('init', '-b', 'main');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'x');
});

afterAll(() => rmSync(dir, { recursive: true, force: true }));

function cli(args) {
  const r = spawnSync(process.execPath, [join(dir, 'scripts', 'release-install.mjs'), ...args], {
    env,
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout + r.stderr };
}

/** The lock and the state file both live here; nothing else creates it. */
const started = () => existsSync(join(dir, '.portal-desktop'));

describe('release-install arguments', () => {
  it.each([
    'bogus',
    '--bogus',
    '--dry-run --bogus',
    '--build-only bogus',
    'status --bogus',
    '--status --build-only',
    'auto on --bogus',
    'auto bogus',
    '--auto --bogus',
  ])('refuses %s', (line) => {
    const { code, out } = cli(line.split(' '));
    expect(code).toBe(1);
    expect(out).toContain('Usage:');
    expect(started()).toBe(false);
  });

  it.each(['--hook', '--hook bogus', '--hook post-commit --bogus', '--bogus --hook post-commit'])(
    'refuses %s without failing the git operation',
    (line) => {
      const { code, out } = cli(line.split(' '));
      expect(code).toBe(0);
      expect(out).toContain('Usage:');
      expect(started()).toBe(false);
    }
  );

  it.each(['', '--build-only', '--dry-run', '--auto'])('takes "%s" to the build', (line) => {
    const { out } = cli(line ? [line] : []);
    // The first thing the build path trips over in the copy.
    expect(out).toMatch(/config\.toml|Windows-only/);
    expect(started()).toBe(false);
  });

  it.each([
    ['status', 'Installed: nothing recorded'],
    ['--status', 'Installed: nothing recorded'],
    ['--help', 'Usage:'],
    ['auto', 'rebase on main: off'],
    ['auto status', 'rebase on main: off'],
    ['auto on', 'rebase on main: ON'],
    ['auto off', 'rebase on main: off'],
    ['--hook post-commit', 'installed release is behind'],
    ['--hook post-merge', 'installed release is behind'],
    ['--hook post-rewrite rebase', 'installed release is behind'],
    ['--hook post-rewrite amend', ''],
  ])('runs %s', (line, expected) => {
    const { code, out } = cli(line.split(' '));
    expect(code).toBe(0);
    expect(out).toContain(expected);
    expect(started()).toBe(false);
  });
});
