// QA-208 verify, desktop half (real window over CDP :9222, dev build, dev data).
// Throwaway projects "QA Live Shell A/B" on new folders under the session scratchpad.
// A shell is detected two ways: the backend's own list of PTYs (get_terminal_processes, with the
// working directory it was started in) and the process tree of the dev app (Win32_Process).
//   1. A overview: no PTY in A's folder, no tab record, no xterm node, folder can be renamed
//   2. Terminal tab: exactly one PTY in A's folder
//   3. B overview, then A overview again (client-side navigation, back/forward): still the one PTY, none for B
//   4. delete A from the Projects list: its PTY ends, the folder can be renamed and deleted
//      node .claude/qa/scripts/QA-208-verify-live.mjs
import { mkdirSync, writeFileSync, renameSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { open } from './app.mjs';

const ROOT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-208-live';
const dirA = `${ROOT}/qa-live-shell-a`;
const dirB = `${ROOT}/qa-live-shell-b`;
for (const d of [dirA, dirB]) {
  mkdirSync(d, { recursive: true });
  writeFileSync(`${d}/package.json`, JSON.stringify({ name: d.split('/').pop(), version: '1.0.0' }));
}

const ps = (cmd) => execFileSync('powershell.exe', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' });
const devPid = Number(
  process.env.DEV_PID ??
    ps(`(Get-CimInstance Win32_Process -Filter "Name='portal_desktop.exe'" | Where-Object { $_.ExecutablePath -like '*cargo*debug*' } | Select-Object -First 1).ProcessId`).trim()
);
console.log('dev app pid', devPid);
const aliveShells = (pids) =>
  pids.length
    ? ps(`Get-Process -Id ${pids.join(',')} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.ProcessName)#$($_.Id)" }; exit 0`).trim().split(/\r?\n/).filter(Boolean)
    : [];

const app = await open('projects');
const { page } = app;
if (app.mode !== 'tauri') throw new Error('not the real app: ' + app.mode);
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
// PTYs the backend started in one of my throwaway folders
const known = new Set((await invoke('get_terminal_processes', {})).map((p) => p.id)); // ended PTYs of earlier runs
const ptys = async (needle, all = false) =>
  (await invoke('get_terminal_processes', {})).filter((p) => !known.has(p.id) && (p.working_directory ?? '').includes(needle) && (all || p.status === 'running')).map((p) => ({ id: p.id.slice(0, 8), pid: p.pid, status: p.status }));
const fmt = (l) => JSON.stringify(l);
const tabRecords = (needle) =>
  page.evaluate((n) => (JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}').tabs ?? []).filter((t) => (t.title ?? '').includes(n) || (t.workingDirectory ?? '').includes(n)).map((t) => t.title), needle);
const xterms = () => page.locator('.xterm').count();
const canRename = (dir) => {
  try { renameSync(dir, dir + '-x'); renameSync(dir + '-x', dir); return true; } catch (e) { try { if (existsSync(dir + '-x')) renameSync(dir + '-x', dir); } catch {} return e.code; }
};
const report = async (label, name, dir) =>
  console.log(`${label}: PTYs in folder ${fmt(await ptys(dir.split('/').pop()))} | live processes ${fmt(aliveShells((await ptys(dir.split('/').pop())).map((p) => p.pid)))} | tab records ${JSON.stringify(await tabRecords(name))} | xterm nodes ${await xterms()} | folder rename -> ${canRename(dir)}`);

// leftovers from an earlier run
for (const p of await invoke('get_all_projects', {})) if (/^QA Live Shell /.test(p.name)) { console.log('removing leftover', p.name); await invoke('delete_project', { id: p.id }); }
const A = await invoke('create_project', { name: 'QA Live Shell A', path: dirA });
const B = await invoke('create_project', { name: 'QA Live Shell B', path: dirB });
console.log('created', A.id, B.id);

const clickProject = async (name) => {
  await page.locator('a[href="/projects"]').first().click();
  await page.getByPlaceholder('Search projects...').waitFor({ timeout: 20000 });
  await page.getByPlaceholder('Search projects...').fill(name);
  await page.waitForTimeout(1000);
  await page.getByText(name, { exact: true }).first().click();
  await page.getByRole('tab', { name: /^Terminal/ }).waitFor({ timeout: 15000 });
  await page.waitForTimeout(3000);
};

// 1. overview of A (full load, as the original repro did)
await page.goto(new URL(`/projects/${A.id}`, page.url()).href);
await page.getByText('QA Live Shell A').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(8000);
await report('1. A overview', 'QA Live Shell A', dirA);
console.log('   shot', await app.shot('QA-208-after-live-overview-no-shell'));

// 2. Terminal tab
await page.getByRole('tab', { name: /^Terminal/ }).click();
await page.waitForTimeout(6000);
await report('2. A Terminal tab', 'QA Live Shell A', dirA);
console.log('   shot', await app.shot('QA-208-after-live-terminal-tab-one-shell'));
const shellA = await ptys('qa-live-shell-a');
// 2b. another tab of the same project and back: the same shell, not a second one
await page.getByRole('tab', { name: /^Actions/ }).click();
await page.waitForTimeout(2500);
console.log('2b. Actions tab: PTYs in A folder', fmt(await ptys('qa-live-shell-a', true)));
await page.getByRole('tab', { name: /^Terminal/ }).click();
await page.waitForTimeout(3000);
console.log('2c. back on Terminal tab: PTYs in A folder', fmt(await ptys('qa-live-shell-a', true)), '(expected the same one pid as step 2)');

// 3. another project's overview and back, client-side navigation
await clickProject('QA Live Shell B');
console.log('3a. B overview (' + page.url() + '): PTYs in B folder', fmt(await ptys('qa-live-shell-b', true)), '(expected []) | A folder', fmt(await ptys('qa-live-shell-a', true)), '| B tab records', JSON.stringify(await tabRecords('QA Live Shell B')), '| xterm nodes', await xterms());
await clickProject('QA Live Shell A');
console.log('3b. A overview again: PTYs in A folder', fmt(await ptys('qa-live-shell-a', true)), '(step 2 had:', fmt(shellA) + ') | A tab records', JSON.stringify(await tabRecords('QA Live Shell A')));
await page.goBack(); await page.waitForTimeout(2500); await page.goForward(); await page.waitForTimeout(3000);
console.log('3c. after back/forward: PTYs in A folder', fmt(await ptys('qa-live-shell-a', true)), '| in B folder', fmt(await ptys('qa-live-shell-b')));

// 4. delete A through the Projects list (client-side)
await page.locator('a[href="/projects"]').first().click();
await page.getByPlaceholder('Search projects...').waitFor({ timeout: 20000 });
await page.getByPlaceholder('Search projects...').fill('QA Live Shell A');
await page.waitForTimeout(1200);
await page.getByText('QA Live Shell A', { exact: true }).first().hover();
await page.getByRole('button', { name: /Actions for QA Live Shell A/ }).click();
await page.getByRole('menuitem', { name: /Delete/ }).click();
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
await dlg.waitFor({ timeout: 5000 });
console.log('   delete dialog:', (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 200));
await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
await page.waitForTimeout(5000);
const pidsBefore = shellA.map((p) => p.pid);
console.log('4. A deleted: PTYs in A folder', fmt(await ptys('qa-live-shell-a')), '(expected []) | processes still alive', fmt(aliveShells(pidsBefore)), '(expected none) | A tab records', JSON.stringify(await tabRecords('QA Live Shell A')), '| folder rename ->', canRename(dirA));
console.log('   shot', await app.shot('QA-208-after-live-project-deleted-shell-gone'));
let removed = true;
try { rmSync(dirA, { recursive: true, force: true }); } catch (e) { removed = e.code; }
console.log('   folder A deleted from disk:', removed, '| still exists:', existsSync(dirA));

// cleanup: B (and anything left), then the throwaway folders
for (const p of await invoke('get_all_projects', {})) if (/^QA Live Shell /.test(p.name)) { await invoke('delete_project', { id: p.id }); console.log('cleanup deleted', p.name); }
await page.waitForTimeout(1500);
// a PTY still in a throwaway folder would be a leak: end it through the app (own fixture) and say so
for (const p of await invoke('get_terminal_processes', {})) if ((p.working_directory ?? '').includes('qa-live-shell') && p.status === 'running') { console.log('LEAK: pty still running in', p.working_directory, '- killing'); await invoke('kill_terminal_process', { processId: p.id }); }
try { rmSync(ROOT, { recursive: true, force: true }); } catch (e) { console.log('rm ROOT', e.code); }
console.log('remaining QA Live Shell projects:', (await invoke('get_all_projects', {})).filter((p) => /^QA Live Shell /.test(p.name)).length, '| throwaway folder exists:', existsSync(ROOT));
await app.done();
