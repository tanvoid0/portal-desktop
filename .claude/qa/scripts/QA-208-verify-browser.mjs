// QA-208 verify, browser-mode half: the project overview must not create a "<name> Terminal 1" tab record (and so no shell);
// the Terminal tab creates it; deleting the project from the Projects list removes the project's tab records.
// The PTY itself (a live shell locking the folder) only exists in the desktop window: not covered here.
//   node .claude/qa/scripts/QA-208-verify-browser.mjs
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { open } from './app.mjs';
import { dismissVault } from './util.mjs';

const dir = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-verify/qa-verify-shell';
mkdirSync(dir, { recursive: true });
writeFileSync(dir + '/package.json', '{ "name": "qa-verify-shell", "version": "1.0.0" }');
const app = await open('projects');
const { page } = app;
const rpc = (cmd, args = {}) => page.evaluate(async ([c, a]) => { const r = await fetch('/rpc/' + c, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }); const t = await r.text(); if (!r.ok) throw new Error(c + ' ' + r.status + ' ' + t); return t ? JSON.parse(t) : null; }, [cmd, args]);
const tabs = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}'); return (s.tabs ?? []).filter((t) => (t.workingDirectory ?? '').includes('qa-verify-shell') || (t.title ?? '').includes('QA Verify Shell')).map((t) => ({ title: t.title, hasProcess: !!t.processId })); });
const project = (await rpc('get_all_projects')).find((p) => p.name === 'QA Verify Shell') ?? (await rpc('create_project', { name: 'QA Verify Shell', path: dir }));
console.log('project id', project.id, '| tabs before visiting:', JSON.stringify(await tabs()));
await page.goto(new URL(`/projects/${project.id}`, page.url()).href);
await page.getByText('QA Verify Shell').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
console.log('dialog on overview:', (await page.getByRole('alertdialog').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').slice(0, 160)));
await dismissVault(page, 500);
await page.waitForTimeout(3000);
console.log('tabs after visiting the overview:', JSON.stringify(await tabs()), '(expected [])');
await page.getByRole('tab', { name: /^Actions/ }).click();
await page.waitForTimeout(1500);
console.log('tabs after the Actions tab:', JSON.stringify(await tabs()), '(expected [])');
await page.getByRole('tab', { name: /^Terminal/ }).click();
await page.waitForTimeout(4000);
console.log('tabs after opening the Terminal tab:', JSON.stringify(await tabs()), '(a record is expected now)');
console.log('shot', await app.shot('QA-208-after-terminal-tab-opened-on-demand'));
// delete from the Projects list (the UI path that runs projectService.deleteProject)
await page.goto(new URL('/projects', page.url()).href);
await page.waitForTimeout(2500);
await page.getByPlaceholder('Search projects...').fill('QA Verify Shell');
await page.waitForTimeout(1200);
await page.getByText('QA Verify Shell', { exact: true }).first().hover();
await page.getByRole('button', { name: /Actions for QA Verify Shell/ }).click();
await page.getByRole('menuitem', { name: /Delete/ }).click();
const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
await dlg.waitFor({ timeout: 5000 });
await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
await page.waitForTimeout(2500);
console.log('tabs after deleting the project:', JSON.stringify(await tabs()), '(expected [])');
await page.goto(new URL('/terminal', page.url()).href);
await page.waitForTimeout(3000);
console.log('tabs after reopening /terminal:', JSON.stringify(await tabs()), '(expected [])');
await app.done();
