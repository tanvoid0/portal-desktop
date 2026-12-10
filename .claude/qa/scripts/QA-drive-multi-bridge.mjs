// Bridge for several "QA drive ..." projects over one folder drive (see QA-drive-multi.mjs).
// Every drive_sync_* IPC call is answered by the harness exe; any other project is refused.
import { DRIVE } from './drive-sync-folder.mjs';
import { run } from './drive-sync-folder.mjs';
import { NAMES, pcOf } from './QA-drive-multi.mjs';
import { open } from './app.mjs';

const QROOT = 'Q:' + String.fromCharCode(92);

export async function multiBridge({ width = 1280, height = 800 } = {}) {
  const app = await open('');
  const { page } = app;
  await page.setViewportSize({ width, height });
  // The instance's DB pool can be exhausted (seen 2026-12-10). Then the project list is answered in the page too:
  // only the 12 fixtures, ids 283-294 as created by QA-drive-multi.mjs setup. QA_STUB_PROJECTS=1 forces it.
  let all = null;
  if (!process.env.QA_STUB_PROJECTS)
    all = await Promise.race([
      page.evaluate(() => window.__TAURI_INTERNALS__.invoke('get_all_projects')).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 15000)),
    ]);
  const stubbed = !all;
  if (stubbed) {
    all = NAMES.filter((n) => !n.includes('/')).map((name, i) => ({ id: 283 + i, name, path: pcOf(name).split(String.fromCharCode(92)).join('/') }));
    console.log('NOTE: project list stubbed in the page (DB pool unavailable), 12 fixtures only');
  }
  const byId = new Map(all.filter((p) => NAMES.includes(p.name)).map((p) => [Number(p.id), p.name]));
  if (stubbed) await page.addInitScript((list) => { window.__qaProjects = list; }, all);
  if (byId.size < 12) throw new Error(`expected the QA drive fixtures, found ${byId.size}: run QA-drive-multi.mjs setup`);
  const applies = [];
  await page.exposeFunction('__qaDrive', (cmd, a) => {
    if (cmd === 'drive_sync_drives')
      return { ok: [{ mountPoint: QROOT, label: 'QA folder drive', fsKind: 'NTFS', totalBytes: 64e9, availableBytes: 32e9, removable: true, hasMirror: true }] };
    if (a.drive !== QROOT) return { err: 'QA bridge: unexpected drive' };
    const name = byId.get(Number(a.projectId));
    // Any other project: a quiet "not supported" (an error here would WARN once per project in the app log).
    if (!name)
      return cmd === 'drive_sync_status'
        ? { ok: { state: 'unsupported', localAhead: 0, driveAhead: 0, localOnlyFiles: 0, driveOnlyFiles: 0, localDirty: 0, driveDirty: 0, branches: [], note: 'QA harness: this project is not bridged', coveredBy: null, driveFolder: null, syncedAt: null } }
        : { err: 'QA bridge: only the QA drive projects are bridged' };
    const pc = pcOf(name);
    if (cmd === 'drive_sync_status') return run('status', pc, DRIVE);
    applies.push({ name, ...a });
    return a.direction === 'toLocal' ? run('toLocal', pc, DRIVE) : run('toDrive', pc, DRIVE, name, String(!!a.force), String(!!a.confirmRemoval));
  });
  await page.addInitScript(() => {
    const real = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const cmd = decodeURIComponent(String(input?.url ?? input).split('ipc.localhost/')[1] ?? '');
      if (cmd === 'get_all_projects' && window.__qaProjects)
        return new Response(JSON.stringify(window.__qaProjects), { headers: { 'Content-Type': 'application/json', 'Tauri-Response': 'ok' } });
      if (!cmd.startsWith('drive_sync_')) return real(input, init);
      const args = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const r = await window.__qaDrive(cmd, args);
      const failed = 'err' in r;
      return new Response(JSON.stringify(failed ? r.err : r.ok), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': failed ? 'error' : 'ok' },
      });
    };
  });
  const rowOf = (name) => page.locator('main li').filter({ has: page.getByLabel(`Select ${name}`, { exact: true }) }).first();
  const load = async () => {
    // The wedged instance sometimes needs a second load before the tab strip renders.
    for (let attempt = 1; ; attempt++) {
      try {
        await loadOnce();
        return;
      } catch (e) {
        if (attempt >= 3) throw e;
        console.log('load retry', attempt, String(e.message).slice(0, 120));
      }
    }
  };
  const loadOnce = async () => {
    await page.goto(new URL('/projects/sync', page.url()).href);
    await page.waitForTimeout(1200);
    const probe = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('drive_sync_drives'));
    if (probe?.[0]?.label !== 'QA folder drive') throw new Error('stub not effective, stopping');
    await page.getByRole('tab', { name: 'External drive' }).click({ timeout: 20000 });
    await page.getByLabel('Filter projects').waitFor({ timeout: 15000 });
    await page.getByLabel('Filter projects').fill('QA drive');
    await rowOf(NAMES[0]).waitFor({ timeout: 15000 });
    // wait until no "Checking N..." remains
    for (let i = 0; i < 40; i++) {
      if (!(await page.getByText(/^Checking \d+\.\.\.$/).count())) break;
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(800);
  };
  const rowInfo = async (name) => {
    const row = rowOf(name);
    const text = (await row.innerText()).split('\n').map((s) => s.trim()).filter(Boolean);
    const buttons = await row.locator('button:not([role="checkbox"])').evaluateAll((bs) => bs.map((b) => ({ text: b.innerText.trim(), title: b.getAttribute('title') ?? '', disabled: b.disabled })));
    return { text, joined: text.join(' | '), buttons };
  };
  const finish = async () => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => document.documentElement.classList.remove('dark')).catch(() => {});
    await page.goto(new URL('/', page.url()).href);
    await app.done();
  };
  return { app, page, load, rowOf, rowInfo, finish, applies, byId };
}
