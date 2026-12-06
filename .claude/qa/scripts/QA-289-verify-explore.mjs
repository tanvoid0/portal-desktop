// QA-289 verify: look at the rail items that show 0 and what the board says for them (instance 2, CDP 9223).
import { open } from './app.mjs';
const app = await open('tasks');
const { page } = app;
await page.waitForTimeout(2500);
for (const name of ['pocket_portal', 'No project']) {
  await page.getByRole('button', { name }).first().click().catch(async () => { await page.getByText(name, { exact: true }).first().click(); });
  await page.waitForTimeout(1200);
  const t = (await page.locator('main, body').first().innerText()).replace(/\s+/g, ' ');
  console.log(name, '->', page.url(), '|', t.match(/(These tasks are in Archive|No tasks yet|No matching tasks|To Do \d+)[^|]{0,160}/)?.[0]);
  console.log('shot', await app.shot(`QA-289-after-rail-${name.replace(/\W+/g, '-')}-explore`));
}
await app.done();
