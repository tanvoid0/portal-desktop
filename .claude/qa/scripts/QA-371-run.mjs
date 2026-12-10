// QA-371 live: Run (not only Preview) in Quick Run on the unpinned pnpm fixture runs pnpm.
// Only `pnpm install` in D:\build\qa-fixtures\qa371-pnpm (dependency-free package.json + empty pnpm-lock.yaml).
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node <this file>
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const app = await open('automation/run');
const { page } = app;
await page.getByText('Or pick a registered project').waitFor({ timeout: 180000 });
await page.waitForTimeout(1500);
await page.getByRole('button', { name: /Select project|Custom path|QA / }).or(page.getByRole('combobox').filter({ hasText: /Select project|Custom path|QA / })).first().click();
await page.getByRole('option', { name: 'QA pnpm', exact: true }).click();
await page.waitForTimeout(1500);
console.log('Package manager =', (await page.locator('#package-manager').innerText()).trim());
await page.getByRole('button', { name: 'Install', exact: true }).click();
await page.waitForTimeout(500);
await page.getByRole('button', { name: 'Run', exact: true }).first().click();
await page.waitForTimeout(Number(process.env.RUN_WAIT ?? 20000));
const text = (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
console.log('after run (tail):', text.slice(-1500));
await page.evaluate(() => document.querySelectorAll('*').forEach((el) => { if (el.scrollHeight > el.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = el.scrollHeight; }));
await page.waitForTimeout(800);
console.log('shot', await app.shot('QA-371-after-quick-run-ran-pnpm-install'));
await app.done();
