// qa-stop-all-runs: stop every run in instance 2 via the top-bar Stop + confirm (this is the Stop path under test).
import { open } from './app.mjs';
const app = await open('');
const { page } = app;
await page.waitForTimeout(4000);
for (let guard = 0; guard < 6; guard++) {
  const t = page.locator('button[aria-expanded]').filter({ hasText: /^\+\d+/ }).first();
  if (await t.count()) { const open = await t.getAttribute('aria-expanded'); if (open !== 'true') await t.click(); await page.waitForTimeout(300); }
  const stops = page.locator('button[aria-label^="Stop"]');
  if (!(await stops.count())) break;
  const label = await stops.first().getAttribute('aria-label');
  await stops.first().click();
  await page.getByRole('alertdialog').or(page.getByRole('dialog')).first().getByRole('button', { name: 'Stop', exact: true }).click();
  console.log('stopped:', label);
  await page.waitForTimeout(2500);
}
console.log('stop buttons left:', await page.locator('button[aria-label^="Stop"]').count());
await app.done();
