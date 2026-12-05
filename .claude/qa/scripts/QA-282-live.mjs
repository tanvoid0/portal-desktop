// QA-282: top-bar Stop confirm names the project, never says "(action)".
//   CDP_PORT=9223 node .claude/qa/scripts/QA-282-live.mjs
// Needs fixture projects "QA Run A" (278) and "QA Run B" (279) and a package.json `dev` script in each folder
// (and qa-noproj, which is not a project). Starts runs, reads the confirm, cancels it; stops everything at the end.
import { open } from './app.mjs';
const FX = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/620047378673/scratchpad/qa-fixtures/'.replaceAll('/', String.fromCharCode(92));
const PORT = process.env.PORTAL_RPC_PORT ?? '18422';
if (PORT === '18420') throw new Error('no');
const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await r.text(); if (!r.ok) throw new Error(c + ': ' + t.slice(0, 200)); return t ? JSON.parse(t) : null; };
const app = await open('projects/278');
const { page } = app;
const results = [];
async function startFromProject(id, name) {
  await page.goto(new URL(`/projects/${id}`, page.url()).href);
  await page.waitForLoadState('load');
  await page.getByText(name, { exact: true }).first().waitFor({ timeout: 20000 });
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Run', exact: true }).first().click();
  await page.waitForTimeout(2500);
}
await startFromProject(278, 'QA Run A');
await startFromProject(279, 'QA Run B');
// run in a folder that is not a project, started over the app's own rpc
const noproj = await rpc('execute_script', { params: { command: 'npm run dev', working_directory: FX + 'qa-noproj', triggered_by: 'qa' } }).catch((e) => 'ERR ' + e.message);
console.log('noproj run id:', noproj);
await page.goto(new URL('/', page.url()).href);
await page.waitForLoadState('load');
await page.waitForTimeout(5000);
const stops = page.locator('button[aria-label^="Stop"], button[title^="Stop"]');
const n = await stops.count();
console.log('stop buttons in top bar:', n);
for (let i = 0; i < n; i++) console.log('  label:', await stops.nth(i).getAttribute('aria-label'), '| title:', await stops.nth(i).getAttribute('title'));
console.log('shot', await app.shot('QA-282-after-top-bar-runs'));
for (let i = 0; i < n; i++) {
  await stops.nth(i).click();
  await page.waitForTimeout(600);
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  const txt = (await dlg.innerText().catch(() => 'NO DIALOG')).replace(/\s+/g, ' ');
  console.log(`confirm ${i}:`, txt);
  results.push(txt);
  if (i === 0) console.log('shot', await app.shot('QA-282-after-stop-confirm-with-project'));
  await dlg.getByRole('button', { name: /cancel/i }).click().catch(() => page.keyboard.press('Escape'));
  await page.waitForTimeout(400);
}
console.log('any "(action)":', results.some((t) => /\(action\)/.test(t)));
await app.done();
