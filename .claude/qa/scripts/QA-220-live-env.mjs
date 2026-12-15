// QA-220 live: the env block under the drive card still works (own fixture "QA Live Backup", fake .env). Rescan, Back up one row.
// Then removes the fixture project and its folder.
import { rmSync, existsSync } from 'node:fs';
import { open } from './app.mjs';
const ROOT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-220-live';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const P = (await invoke('get_all_projects', {})).find((p) => p.name === 'QA Live Backup');
await page.goto(new URL(`/projects/${P.id}`, page.url()).href);
await page.getByText('QA Live Backup').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(2500);
await page.getByRole('tab', { name: 'Backup' }).click();
await page.waitForTimeout(2500);
await page.getByRole('button', { name: 'Rescan' }).click();
await page.waitForTimeout(2500);
console.log('after Rescan:', (await page.getByRole('tabpanel').innerText()).replace(/\n+/g, ' | ').slice(-260));
await page.getByRole('button', { name: 'Back up', exact: true }).click();
await page.waitForTimeout(3000);
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
if (await dlg.count()) { console.log('dialog:', (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 300)); }
console.log('toasts:', JSON.stringify(await page.locator('[data-sonner-toast]').allInnerTexts()));
console.log('after Back up:', (await page.getByRole('tabpanel').innerText()).replace(/\n+/g, ' | ').slice(-260));
console.log('shot', await app.shot('QA-220-after-live-env-block-back-up-works'));
if (await dlg.count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(500); }
// cleanup
await invoke('delete_project', { id: P.id });
try { rmSync(ROOT, { recursive: true, force: true }); } catch (e) { console.log('rm', e.code); }
console.log('cleanup: project left', (await invoke('get_all_projects', {})).filter((p) => p.name === 'QA Live Backup').length, '| folder exists', existsSync(ROOT));
await app.done();
