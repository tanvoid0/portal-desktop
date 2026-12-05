// QA-229/230: delete a fixture project from its own page (More > Delete project). Fixture: "QA Delete One" (id passed as ARGV[2], default 280).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-229-230-project-page-delete.mjs 280
import { open } from './app.mjs';
import { existsSync } from 'node:fs';
const ID = process.argv[2] ?? '280';
const MARKER = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/620047378673/scratchpad/qa-fixtures/qa-del-1/MARKER.txt';
const app = await open(`projects/${ID}`);
const { page } = app;
await page.getByText('QA Delete One', { exact: true }).first().waitFor({ timeout: 20000 });
await page.waitForTimeout(1500);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
// More menu at the minimum window
await page.setViewportSize({ width: 1024, height: 600 });
await page.waitForTimeout(600);
await page.getByRole('button', { name: 'More' }).click();
await page.waitForTimeout(500);
const items = await page.getByRole('menuitem').allInnerTexts();
console.log('More menu @1024x600:', JSON.stringify(items.map((s) => s.trim())));
const del = page.getByRole('menuitem', { name: /Delete project/ });
console.log('Delete project last:', (await page.getByRole('menuitem').last().innerText()).includes('Delete project'), '| destructive class:', await del.evaluate((e) => /destructive/.test(e.className)));
console.log('shot', await app.shot('QA-229-after-more-menu-delete-project-1024x600'));
await page.keyboard.press('Escape');
await page.setViewportSize({ width: orig.w, height: orig.h });
await page.waitForTimeout(500);
// default size: open, read the confirm, cancel
await page.getByRole('button', { name: 'More' }).click();
await page.getByRole('menuitem', { name: /Delete project/ }).click();
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
await dlg.waitFor({ timeout: 5000 });
console.log('confirm text:', (await dlg.innerText()).replace(/\s+/g, ' '));
console.log('shot', await app.shot('QA-230-after-delete-confirm-says-files-not-deleted'));
await dlg.getByRole('button', { name: /cancel/i }).click();
await page.waitForTimeout(600);
console.log('after Cancel url:', new URL(page.url()).pathname, '| still on project page:', await page.getByText('QA Delete One', { exact: true }).first().isVisible());
// confirm the delete
await page.getByRole('button', { name: 'More' }).click();
await page.getByRole('menuitem', { name: /Delete project/ }).click();
await dlg.waitFor();
await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
await page.waitForTimeout(1200);
const toast = await page.getByText(/Deleted .* from Portal/).first().innerText().catch(() => 'NO TOAST');
console.log('toast:', toast);
await page.waitForTimeout(1500);
console.log('url after delete:', new URL(page.url()).pathname);
console.log('shot', await app.shot('QA-229-after-delete-lands-on-projects'));
const list = await (await fetch('http://127.0.0.1:18422/rpc/get_all_projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
console.log('project still in backend:', list.some((p) => String(p.id) === ID), '| marker on disk:', existsSync(MARKER), '| folder on disk:', existsSync(MARKER.replace('/MARKER.txt', '')));
await app.done();
