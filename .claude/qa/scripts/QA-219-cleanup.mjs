// Remove the QA fixtures this verification created (dev DB rows only; "Delete from Portal" never touches the folder).
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(3500);
const header = page.getByRole('button', { name: /scratchpad\/qa-fixtures/ });
if ((await header.count()) && (await header.getAttribute('aria-expanded')) === 'false') { await header.click(); await page.waitForTimeout(500); }
for (const name of ['QA verify gamma', 'qa-verify-apps', 'QA verify alpha', 'QA verify beta']) {
  const b = page.getByRole('button', { name: `Actions for ${name}` });
  if (!(await b.count())) { console.log('not found', name); continue; }
  await b.click({ timeout: 8000 }).catch(async (e) => { console.log('click blocked for', name, 'dialogs:', await page.getByRole('alertdialog').count(), await page.getByRole('alertdialog').allInnerTexts()); console.log('shot', await app.shot('sweep-projects-delete-overlay-stuck')); throw e; });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await page.getByRole('button', { name: 'Delete from Portal' }).click();
  await page.waitForTimeout(1500);
  console.log('deleted', name, '| alertdialogs left:', await page.getByRole('alertdialog').count());
}
await page.reload(); await page.waitForTimeout(3500);
console.log((await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 600));
await app.done();
