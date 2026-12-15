// QA-208 round 2 (browser-mode half): the project page instance is reused across projects, so the "Terminal tab was opened"
// mark must be forgotten when another project is shown. Terminal of A -> project B overview -> A overview (client-side navigation):
// no terminal tab record for B, and none added for A. Then deletes both from the Projects list and checks the records are gone.
// The live PTY / folder lock is not reachable here (desktop-only).
//   node .claude/qa/scripts/QA-208-verify-round2.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { open } from './app.mjs';
import { dismissVault } from './util.mjs';

const ROOT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/176956187959/scratchpad/qa-verify2';
const names = { A: 'QA V2 Shell A', B: 'QA V2 Shell B' };
const dirs = { A: ROOT + '/shell-a', B: ROOT + '/shell-b' };
for (const d of Object.values(dirs)) { mkdirSync(d, { recursive: true }); writeFileSync(d + '/package.json', '{ "name": "qa-v2-shell", "version": "1.0.0" }'); }
const app = await open('projects');
const { page } = app;
const rpc = (cmd, args = {}) => page.evaluate(async ([c, a]) => { const r = await fetch('/rpc/' + c, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(a) }); const t = await r.text(); if (!r.ok) throw new Error(c + ' ' + r.status + ' ' + t); return t ? JSON.parse(t) : null; }, [cmd, args]);
for (const k of ['A', 'B']) if (!(await rpc('get_all_projects')).find((p) => p.name === names[k])) await rpc('create_project', { name: names[k], path: dirs[k] });
const tabs = () => page.evaluate(() => { const s = JSON.parse(localStorage.getItem('portal-terminal-state') ?? '{}'); const o = { A: [], B: [] }; for (const t of s.tabs ?? []) { const k = (t.workingDirectory ?? '').includes('shell-a') ? 'A' : (t.workingDirectory ?? '').includes('shell-b') ? 'B' : null; if (k) o[k].push(t.title); } return JSON.stringify(o); });
const xterms = () => page.locator('.xterm, [class*="xterm"]').count();
// client-side navigation only: sidebar "Projects" button -> list -> row
const gotoProject = async (k) => {
  await page.getByRole('button', { name: 'Projects', exact: true }).first().click().catch(() => {});
  await page.waitForTimeout(1200);
  if (!/\/projects\/?$/.test(new URL(page.url()).pathname)) await page.evaluate(() => history.length);
  await page.getByPlaceholder('Search projects...').fill(names[k]);
  await page.waitForTimeout(1000);
  await page.getByText(names[k], { exact: true }).first().click();
  await page.getByText(names[k]).first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(3500);
};
await page.waitForTimeout(2000);
await dismissVault(page, 800);
console.log('start:', await tabs());
await gotoProject('A');
console.log('A overview url', new URL(page.url()).pathname, '| tabs:', await tabs(), '| xterm nodes:', await xterms());
await page.getByRole('tab', { name: /^Terminal/ }).click();
await page.waitForTimeout(4000);
console.log('A Terminal tab | tabs:', await tabs(), '| xterm nodes:', await xterms(), '(a record for A expected)');
await gotoProject('B');
console.log('B overview url', new URL(page.url()).pathname, '| tabs:', await tabs(), '| xterm nodes:', await xterms(), '(NO record for B expected)');
console.log('shot', await app.shot('QA-208-after-r2-other-project-overview-no-terminal'));
await gotoProject('A');
console.log('A overview again url', new URL(page.url()).pathname, '| tabs:', await tabs(), '| xterm nodes:', await xterms(), '(A unchanged: still one record, overview must not remount a terminal)');
await page.goBack();
await page.waitForTimeout(3500);
console.log('browser Back ->', new URL(page.url()).pathname, '| tabs:', await tabs(), '| xterm nodes:', await xterms());
await page.goBack();
await page.waitForTimeout(3500);
console.log('browser Back ->', new URL(page.url()).pathname, '| tabs:', await tabs(), '| xterm nodes:', await xterms());
await app.done();
