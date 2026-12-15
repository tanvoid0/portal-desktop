// QA-231 step: delete the two "QA Verify Gone ..." projects from the Projects list (files stay on disk), like the owner would.
//   node .claude/qa/scripts/QA-231-delete-fixtures.mjs
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(2500);
for (const name of process.argv.slice(2).length ? process.argv.slice(2) : ['QA Verify Gone One', 'QA Verify Gone Two']) {
  await page.getByPlaceholder('Search projects...').fill(name);
  await page.waitForTimeout(1200);
  const row = page.getByText(name, { exact: true }).first();
  if (!(await row.count())) { console.log('not listed (already deleted?)', name); continue; }
  await row.hover();
  await page.getByRole('button', { name: 'Actions for ' + name, exact: true }).click();
  await page.getByRole('menuitem', { name: /Delete/ }).click();
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog')).first();
  await dlg.waitFor({ timeout: 5000 });
  console.log('confirm:', (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 220));
  await dlg.getByRole('button', { name: /Delete from Portal/ }).click();
  await page.waitForTimeout(1800);
  console.log('deleted', name, '| still listed:', await page.getByText(name, { exact: true }).count());
}
await app.done();
