// QA-300 verify (after-run phase + the other two surfaces + copy buttons). Throwaway instance 2 only.
//   CDP_PORT=9223 QA_RUN_ID=<uuid> QA_FIXTURE_ID=276 node .claude/qa/scripts/QA-300-verify-after.mjs
import { execSync } from 'node:child_process';
import { open } from './app.mjs';
const RUN = process.env.QA_RUN_ID, ID = process.env.QA_FIXTURE_ID ?? '276';
const app = await open(`pipeline-runs/${RUN}`);
const { page } = app;
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
const clip = () => execSync('powershell -NoProfile -Command "Get-Clipboard -Raw"', { encoding: 'utf8' });
const spy = () => page.evaluate(() => { if (window.__qaOpener) return; window.__qaOpener = []; const f = window.fetch; window.fetch = function (...a) { const u = String(a[0]?.url ?? a[0]); if (/opener/i.test(u)) window.__qaOpener.push({ url: u, body: typeof a[1]?.body === 'string' ? a[1].body : '' }); return f.apply(this, a); }; });
const outPre = () => page.locator('pre').filter({ hasText: 'QA300 booting' }).first();
const linksOf = () => outPre().evaluate((el) => ({ links: [...el.querySelectorAll('a')].map((a) => a.textContent), text: el.textContent }));
const edgeTitle = () => execSync('powershell -NoProfile -Command "(Get-Process msedge | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle"', { encoding: 'utf8' }).trim();

await outPre().waitFor({ timeout: 20000 });
// wait for the run to end (fixture ticks 25 x 2 s)
for (let i = 0; i < 40; i++) {
  const t = await page.locator('main').innerText();
  if (/\b(completed|succeeded|success|failed|stopped|cancelled)\b/i.test(t) && !/\brunning\b/i.test(t)) break;
  await page.waitForTimeout(3000);
}
await page.waitForTimeout(2500);
const status = (await page.locator('main').innerText()).match(/\b(running|completed|succeeded|success|failed|stopped|cancelled)\b/i)?.[0];
console.log('run status now:', status);
let s = await linksOf();
console.log('links after end:', JSON.stringify(s.links));
check(!/running/i.test(status ?? ''), 'run has ended');
check(s.links.includes('http://localhost:5187') && s.links.includes('http://localhost:5187/ok'), 'localhost links still linked after the run ended');
check(s.links.length === 4, `exactly the 4 loopback links, including the URL on the last line (got ${s.links.length}): ${JSON.stringify(s.links)}`);
console.log('shot', await app.shot('QA-300-after-run-details-ended-link'));

// click after end: opener call + Edge window title count
await spy();
const before = edgeTitle();
await outPre().locator('a').first().click();
await page.waitForTimeout(3000);
const calls = await page.evaluate(() => window.__qaOpener);
console.log('opener calls after end:', JSON.stringify(calls), '| Edge title before/after:', before, '/', edgeTitle());
check(calls.length === 1 && /localhost:5187/.test(calls[0].body), 'click after the run ended calls the opener once with the localhost URL');
check(page.url().includes(`/pipeline-runs/${RUN}`), 'Portal still on Run details');

// middle click must not navigate / open a second window; no opener call needed
const n0 = (await page.evaluate(() => window.__qaOpener)).length;
await outPre().locator('a').first().click({ button: 'middle' });
await page.waitForTimeout(1500);
console.log('middle-click opener calls added:', (await page.evaluate(() => window.__qaOpener)).length - n0, '| url:', page.url());
check(page.url().includes(`/pipeline-runs/${RUN}`), 'middle click does not navigate Portal away');

// copy buttons copy raw text
await page.getByRole('button', { name: 'Command', exact: true }).click();
await page.waitForTimeout(800);
const cmd = clip();
console.log('Command clipboard:', JSON.stringify(cmd.trim()));
check(cmd.trim() === 'npm run dev', 'Command copy = raw command');
await page.getByRole('button', { name: 'Output', exact: true }).click();
await page.waitForTimeout(800);
const out = clip();
check(/QA app ready on http:\/\/localhost:5187\r?\n/.test(out) && /docs at https:\/\/example\.com\/x/.test(out) && /see http:\/\/localhost\.evil\.test/.test(out), 'Output copy has the raw lines');
check(!/<a |href=|<\/a>/.test(out), 'Output copy has no markup');
console.log('Output clipboard head:', JSON.stringify(out.slice(0, 160)));
console.log('toasts:', JSON.stringify(await page.locator('[data-sonner-toast]').allInnerTexts()));

// /pipeline-runs rail
await page.goto(new URL('/pipeline-runs', page.url()).href);
await page.waitForTimeout(3500);
const row = page.getByText('QA 300 fixture').first();
console.log('rail rows with fixture:', await row.count());
await row.click();
await page.waitForTimeout(2500);
await spy();
const railPre = outPre();
console.log('rail url:', page.url(), '| pre count', await railPre.count());
if (await railPre.count()) {
  s = await linksOf();
  console.log('rail links:', JSON.stringify(s.links));
  check(s.links.includes('http://localhost:5187'), '/pipeline-runs rail detail: link present');
  const urlRail = page.url();
  await railPre.locator('a').first().click();
  await page.waitForTimeout(2000);
  const c = await page.evaluate(() => window.__qaOpener);
  check(c.length === 1 && page.url() === urlRail, 'rail: click opens via opener, Portal stays put');
  console.log('shot', await app.shot('QA-300-after-pipeline-runs-rail-link'));
}

// project Actions tab (History sub-tab)
await page.goto(new URL(`/projects/${ID}?sub=history`, page.url()).href);
await page.waitForTimeout(5000);
await page.getByRole('tab', { name: 'Actions' }).click().catch(() => {});
await page.waitForTimeout(1500);
const histRow = page.getByText('npm run dev').first();
console.log('history rows with command:', await histRow.count());
if (await histRow.count()) await histRow.click();
await page.waitForTimeout(2500);
await spy();
if (await outPre().count()) {
  s = await linksOf();
  console.log('project Actions links:', JSON.stringify(s.links), '| url', page.url());
  check(s.links.includes('http://localhost:5187'), 'project Actions tab detail: link present');
  const u = page.url();
  await outPre().locator('a').first().click();
  await page.waitForTimeout(2000);
  check((await page.evaluate(() => window.__qaOpener)).length === 1 && page.url() === u, 'project Actions: click opens via opener, Portal stays put');
  console.log('shot', await app.shot('QA-300-after-project-actions-tab-link'));
} else {
  console.log('shot', await app.shot('QA-300-after-project-actions-tab-no-output'));
  check(false, 'project Actions tab: could not reach a run detail with output');
}
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS (after phase)');
