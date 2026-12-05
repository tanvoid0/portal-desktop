// QA-282: with three dev runs going (QA Run A, QA Run B, one in a non-project folder) read every top-bar Stop confirm. Cancels each.
import { open } from './app.mjs';
const app = await open('');
const { page } = app;
await page.waitForTimeout(5000);
await page.locator('button[aria-expanded]').filter({ hasText: /^\+\d+/ }).first().click().catch((e) => console.log('no +N toggle', e.message.split('\n')[0]));
await page.waitForTimeout(500);
const stops = page.locator('button[aria-label^="Stop"]');
const n = await stops.count();
console.log('stop buttons:', n);
const labels = [];
for (let i = 0; i < n; i++) labels.push(await stops.nth(i).getAttribute('aria-label'));
console.log(labels);
console.log('shot', await app.shot('QA-282-after-top-bar-three-runs'));
for (let i = 0; i < n; i++) {
  await stops.nth(i).click();
  await page.waitForTimeout(500);
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  const txt = (await dlg.innerText().catch(() => 'NO DIALOG')).replace(/\s+/g, ' ');
  console.log(`confirm ${i} [${labels[i]}]:`, txt);
  if (/ in QA Run A\?/.test(txt)) console.log('shot', await app.shot('QA-282-after-stop-confirm-run-a'));
  if (!/ in /.test(txt)) console.log('shot', await app.shot('QA-282-after-stop-confirm-no-project'));
  await dlg.getByRole('button', { name: /cancel/i }).click();
  await page.waitForTimeout(400);
}
await app.done();
