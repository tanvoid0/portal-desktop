// QA-205 verify: with a drive chosen and one copyable project ticked the header button enables ("(1)").
// Read-only: drive_sync_status only; never presses Copy / update selected. Throwaway instance 2 only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-205-verify-drive-copy-enable.mjs
import { open } from './app.mjs';
const app = await open('projects/sync');
const { page } = app;
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
const btn = () => page.evaluate(() => {
  const h1 = [...document.querySelectorAll('h1')].find((h) => h.textContent.trim() === 'Sync projects');
  const root = h1?.parentElement?.parentElement;
  return [...(root?.querySelectorAll('button') ?? [])].map((b) => ({ text: b.innerText.replace(/\s+/g, ' ').trim(), disabled: b.disabled }));
});
await page.getByRole('tab', { name: 'External drive' }).click();
await page.waitForTimeout(2000);
await page.getByRole('combobox', { name: 'Drive to sync with' }).click();
await page.getByRole('option', { name: /^E:/ }).click();
// wait for statuses to settle
for (let i = 0; i < 40; i++) {
  await page.waitForTimeout(1500);
  const t = await page.locator('body').innerText();
  if (!/Checking/.test(t) && /Not on drive/.test(t)) break;
}
console.log('header after choosing drive:', JSON.stringify(await btn()));
const row = page.locator('div, li, tr').filter({ hasText: /Not on drive/ }).filter({ has: page.getByRole('checkbox') }).last();
const rowCount = await page.locator('text=Not on drive').count();
console.log('rows saying "Not on drive":', rowCount);
check(rowCount > 0, 'at least one copyable project row shown');
const first = page.locator('text=Not on drive').first();
const container = first.locator('xpath=ancestor::*[.//*[@role="checkbox"]][1]');
const cb = container.getByRole('checkbox').first();
console.log('ticking row:', (await container.innerText()).replace(/\s+/g, ' ').slice(0, 90));
await cb.click();
await page.waitForTimeout(800);
let b = (await btn())[0];
console.log('after tick:', JSON.stringify(b));
check(b?.text === 'Copy / update selected (1)' && b.disabled === false, 'ticked one copyable project: button reads (1) and is enabled');
console.log('shot', await app.shot('QA-205-after-drive-tab-one-ticked'));
await cb.click();
await page.waitForTimeout(800);
b = (await btn())[0];
console.log('after untick:', JSON.stringify(b));
check(b?.text === 'Copy / update selected (0)' && b.disabled === true, 'unticked: back to (0) and disabled');
// tab round-trip keeps the header right
await page.getByRole('tab', { name: 'Projects' }).click(); await page.waitForTimeout(800);
const onProjects = (await btn()).map((x) => x.text);
await page.getByRole('tab', { name: 'External drive' }).click(); await page.waitForTimeout(1500);
const back = await btn();
check(onProjects.join() === 'Sync all' && back.length === 1 && /^Copy \/ update selected \(0\)$/.test(back[0].text), `round trip: Projects ${JSON.stringify(onProjects)} then drive ${JSON.stringify(back.map((x) => x.text))}`);
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
