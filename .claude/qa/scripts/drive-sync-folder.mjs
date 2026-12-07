// Real drive-sync UI over the working tree's drive_sync code, with a PLAIN FOLDER as the drive.
// The app's own command only accepts a mounted non-system volume, so every drive_sync_* IPC call is
// answered here by a harness binary linked to portal-core (QA_DSHARNESS = path to the exe).
// No real volume is listed, read or written. Not covered: volume() lookup, the APPLY/project locks.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { open } from './app.mjs';

const HARNESS = process.env.QA_DSHARNESS;
export const WORK = process.env.QA_DRIVE_WORK;
if (!HARNESS || !existsSync(HARNESS)) throw new Error('set QA_DSHARNESS to the harness exe');
if (!WORK) throw new Error('set QA_DRIVE_WORK to a scratch folder');

export const PC = join(WORK, 'QA drive pc');
export const DRIVE = join(WORK, 'folder-drive');

export const git = (cwd, ...args) =>
  execFileSync('git', ['-c', 'user.name=QA', '-c', 'user.email=qa@example.invalid', '-c', 'core.autocrlf=false', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

export const run = (...args) =>
  JSON.parse(execFileSync(HARNESS, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').at(-1));

/** A fresh PC repository and a finished copy of it on the folder drive. Returns the copy's path. */
export function finishedCopy() {
  rmSync(PC, { recursive: true, force: true, maxRetries: 5 });
  rmSync(DRIVE, { recursive: true, force: true, maxRetries: 5 });
  mkdirSync(PC, { recursive: true });
  mkdirSync(DRIVE, { recursive: true });
  git(PC, 'init', '-q', '-b', 'main');
  writeFileSync(join(PC, 'a.txt'), 'one\n');
  git(PC, 'add', '-A');
  git(PC, 'commit', '-q', '-m', 'one');
  const r = run('toDrive', PC, DRIVE, 'QA drive', 'false', 'false');
  if (r.err) throw new Error(`finished copy failed: ${r.err}`);
  return join(DRIVE, r.ok.status.driveFolder);
}

export const manifestPath = () => join(DRIVE, '.portal-sync', 'portal-sync.json');

/** Marks the copy unfinished, optionally as started by `writer`. */
export function unfinished(writer) {
  const m = JSON.parse(readFileSync(manifestPath(), 'utf8'));
  for (const e of Object.values(m.projects)) {
    e.inProgress = true;
    if (writer) e.writer = writer;
  }
  writeFileSync(manifestPath(), JSON.stringify(m));
}

export async function bridge() {
  const app = await open('');
  const { page } = app;
  const all = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_all_projects'));
  const mine = all.find((p) => p.name === 'QA drive');
  if (!mine) throw new Error('add a project named "QA drive" pointing at QA_DRIVE_WORK/QA drive pc first');
  const applies = [];
  await page.exposeFunction('__qaDrive', (cmd, a) => {
    if (cmd === 'drive_sync_drives')
      return { ok: [{ mountPoint: 'Q:\\', label: 'QA folder drive', fsKind: 'NTFS', totalBytes: 64e9, availableBytes: 32e9, removable: true, hasMirror: true }] };
    if (a.drive !== 'Q:\\') return { err: 'QA bridge: unexpected drive' };
    if (a.projectId !== mine.id) return { err: 'QA bridge: only the "QA drive" project is bridged' };
    if (cmd === 'drive_sync_status') return run('status', PC, DRIVE);
    applies.push(a);
    return a.direction === 'toLocal'
      ? run('toLocal', PC, DRIVE)
      : run('toDrive', PC, DRIVE, 'QA drive', String(!!a.force), String(!!a.confirmRemoval));
  });
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const cmd = decodeURIComponent(String(input?.url ?? input).split('ipc.localhost/')[1] ?? '');
      if (!cmd.startsWith('drive_sync_')) return real(input, init);
      const args = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const r = await window.__qaDrive(cmd, args);
      const failed = 'err' in r;
      return new Response(JSON.stringify(failed ? r.err : r.ok), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': failed ? 'error' : 'ok' },
      });
    };
  });

  const row = () => page.locator('main li').filter({ hasText: 'QA drive pc' }).first();
  /** Full load of the External drive tab (stub installed before any app code). */
  const load = async () => {
    await page.goto(new URL('/projects/sync', page.url()).href);
    await page.waitForTimeout(1200);
    const probe = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('drive_sync_drives'));
    if (probe?.[0]?.label !== 'QA folder drive') throw new Error('stub not effective, stopping');
    await page.getByRole('tab', { name: 'External drive' }).click();
    await row().waitFor({ timeout: 15000 });
    await page.waitForTimeout(1500);
  };
  const look = async (label) => {
    const text = (await row().innerText()).replace(/\n+/g, ' | ');
    const buttons = (await row().locator('button:not([role="checkbox"])').allInnerTexts()).map((s) => s.trim());
    console.log(`  [${label}] ${text}`);
    console.log(`  [${label}] buttons: ${JSON.stringify(buttons)}`);
    return { text, buttons };
  };
  const press = async (name) => {
    await row().getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(3500);
  };
  const finish = async () => {
    await page.goto(new URL('/', page.url()).href);
    await app.done();
  };
  return { app, page, load, look, press, row, finish, applies };
}
