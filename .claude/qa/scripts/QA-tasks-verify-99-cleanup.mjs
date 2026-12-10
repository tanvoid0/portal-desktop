// Tasks verify cleanup: delete the QA fixtures "QA verify A" (#691) and "QA verify B" (#690) from instance 2 (CDP :9223), through the UI, with the confirm dialog.
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks/691');
const { page } = app;
for (const [id, title] of [['691', 'QA verify A'], ['690', 'QA verify B']]) {
  await page.goto(new URL(`/tasks/${id}`, page.url()).href);
  await page.locator('main h1, main h2').first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(3000);
  const txt = await page.locator('main').innerText();
  if (!txt.includes(title)) { console.log(`#${id}: title "${title}" not on page, skipping`, JSON.stringify(txt.slice(0, 120))); continue; }
  await page.locator('main').getByRole('button', { name: /^Delete$/ }).first().click();
  await page.waitForTimeout(700);
  const dlg = page.getByRole('alertdialog').or(page.getByRole('dialog'));
  console.log(`#${id} confirm dialog:`, JSON.stringify((await dlg.innerText().catch(() => 'none')).replace(/\s+/g, ' ')));
  await dlg.getByRole('button', { name: /^Delete$/ }).click();
  await page.waitForTimeout(2500);
  console.log(`#${id} after delete ->`, page.url());
}
await page.goto(new URL('/tasks', page.url()).href);
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(5000);
console.log('QA verify cards left on board:', await page.locator('main').getByText(/^QA verify/).count());
await app.done();
