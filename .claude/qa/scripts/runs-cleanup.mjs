// Deletes ONLY the QA fixture runs from Action Runs (rows whose command is `node show.js` or `pnpm install`,
// all made by the QA-327 / QA-371 verification today), one by one through the row's context menu, like the owner would.
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node <this file>
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';
const app = await open('pipeline-runs');
const { page } = app;
await page.waitForTimeout(6000);
const mine = (page) => page.locator('main button').filter({ hasText: /node show\.js|pnpm install/ });
let guard = 0;
while ((await mine(page).count()) > 0 && guard++ < 20) {
  const row = mine(page).first();
  const label = (await row.innerText()).replace(/\s+/g, ' ');
  await row.click({ button: 'right' });
  await page.waitForTimeout(500);
  await page.getByRole('menuitem', { name: /Delete/ }).first().click();
  await page.waitForTimeout(800);
  const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: /Delete|Remove|Confirm/ });
  if (await confirm.count()) await confirm.first().click();
  await page.waitForTimeout(1500);
  console.log('deleted:', label);
}
console.log('remaining text:', (await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 400));
await app.done();
