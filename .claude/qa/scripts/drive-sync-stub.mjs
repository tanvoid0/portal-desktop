// Drive sync UI with a FAKE backend answered in the page: no drive is read or written.
// The fake drive is Q:\ (not mounted), so even a call that slipped past the stub is refused.
// Needs projects named QA... (ids are looked up). Aborts unless the interception is proven.
import { open } from './app.mjs';

export async function fakeDriveSync({ width = 1280, height = 800, applyMs = 2500 } = {}) {
  const app = await open('projects/sync');
  const { page } = app;
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(2500);
  const proof = await page.evaluate(async (applyMs) => {
    const all = await window.__TAURI_INTERNALS__.invoke('get_all_projects');
    const ids = all.filter((p) => p.name.startsWith('QA')).map((p) => p.id);
    const base = (over) => ({
      state: 'inSync', localAhead: 0, driveAhead: 0, localOnlyFiles: 0, driveOnlyFiles: 0,
      localDirty: 0, driveDirty: 0, branches: [], note: null, coveredBy: null,
      driveFolder: 'QA/fake', syncedAt: null, ...over,
    });
    const kinds = [
      base({ state: 'driveBehind', localAhead: 3, localOnlyFiles: 2, localDirty: 1 }),
      base({ state: 'notOnDrive' }),
      base({ state: 'diverged', localAhead: 1, driveAhead: 2, driveOnlyFiles: 4, driveDirty: 1,
        note: 'main: both sides have commits; resolve_this_very_long_unbroken_reference_name_that_goes_on_and_on_and_on_and_on_and_on_and_on_and_on_and_on' }),
      base({ state: 'localBehind', driveAhead: 1 }),
      base({ state: 'error', note: 'The last copy to the drive did not finish: fatal: not a git repository' }),
    ];
    const real = window.fetch.bind(window);
    window.__qaCalls = [];
    const reply = (body, ok = true) =>
      new Response(JSON.stringify(body), {
        headers: { 'Content-Type': 'application/json', 'Tauri-Response': ok ? 'ok' : 'error' },
      });
    window.fetch = async (input, init) => {
      const cmd = decodeURIComponent(String(input?.url ?? input).split('ipc.localhost/')[1] ?? '');
      if (!cmd.startsWith('drive_sync_') && cmd !== 'qa_probe') return real(input, init);
      if (cmd === 'qa_probe') return reply('intercepted');
      const args = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      window.__qaCalls.push({ cmd, ...args });
      if (cmd === 'drive_sync_drives')
        return reply([{ mountPoint: 'Q:\\', label: 'QA Fake Stick', fsKind: 'exFAT',
          totalBytes: 64e9, availableBytes: 12e9, removable: true, hasMirror: true }]);
      const i = ids.indexOf(args.projectId);
      const status = kinds[((i % kinds.length) + kinds.length) % kinds.length];
      if (cmd === 'drive_sync_status') return reply(status);
      await new Promise((r) => setTimeout(r, applyMs));
      if (i === 1) return reply('Not enough free space on the drive: QA fake failure', false);
      return reply({ status: base({}), filesCopied: 7, bytesCopied: 12345678, failures: [], conflicts: [], notes: [] });
    };
    return window.__TAURI_INTERNALS__.invoke('qa_probe').catch(String);
  }, applyMs);
  if (proof !== 'intercepted') throw new Error(`stub not effective, stopping: ${proof}`);
  const stored = await page.evaluate(() => localStorage.getItem('drive-sync:drive'));
  await page.getByRole('tab', { name: 'External drive' }).click();
  await page.getByText('Q:\\ QA Fake Stick').first().waitFor({ timeout: 8000 });
  await page.waitForTimeout(1200);
  const calls = () => page.evaluate(() => window.__qaCalls.filter((c) => c.cmd === 'drive_sync_apply'));
  const main = async () => (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
  const finish = async () => {
    await page.evaluate((v) => (v === null ? localStorage.removeItem('drive-sync:drive') : localStorage.setItem('drive-sync:drive', v)), stored);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(new URL('/', page.url()).href); // full load drops the stub
    await app.done();
  };
  return { app, page, calls, main, finish };
}
