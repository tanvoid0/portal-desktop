// QA-229 side check: after deleting a project from the list, how long does the sidebar Projects badge lag behind the list Total?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-229-sidebar-count-lag.mjs   (creates and deletes one "QA Lag" fixture in instance 2)
import { open } from './app.mjs';
const FX = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/620047378673/scratchpad/qa-fixtures/qa-del-2'.replaceAll('/', String.fromCharCode(92));
const rpc = async (c, b = {}) => (await fetch(`http://127.0.0.1:18422/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json();
await rpc('create_project', { name: 'QA Lag', description: 'QA fixture', path: FX });
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(2500);
const badge = () => page.evaluate(() => { const e = [...document.querySelectorAll('a,button,span,div')].find((x) => /^Projects\s*\d+$/.test((x.innerText || '').trim())); return e ? e.innerText.replace(/\D+/g, '') : null; });
const total = async () => (await page.locator('main').innerText()).match(/Total\s*\n?\s*(\d+)/)?.[1];
console.log('start: badge', await badge(), 'total', await total());
await page.getByPlaceholder('Search projects...').fill('QA Lag');
await page.waitForTimeout(1000);
await page.getByText('QA Lag', { exact: true }).first().hover();
await page.getByRole('button', { name: /Actions for QA Lag/ }).click();
await page.getByRole('menuitem', { name: /Delete/ }).click();
await page.getByRole('alertdialog').or(page.getByRole('dialog')).first().getByRole('button', { name: /Delete from Portal/ }).click();
for (let s = 1; s <= 8; s++) { await page.waitForTimeout(1000); console.log(`+${s}s: badge ${await badge()} | list Total ${await total()}`); }
await app.done();
