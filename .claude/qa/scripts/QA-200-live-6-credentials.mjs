// QA-200 live 6: credential delete confirm (looked at, then CANCELLED), and the vault unlock error (wrong password, then closed).
import { connect, setTheme, go, scan, report, measure, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await go(page, '/credentials');
const rows = await page.getByRole('button', { name: /^Delete / }).count();
for (const dark of [true, false]) {
  const t = dark ? 'dark' : 'light';
  await setTheme(page, dark);
  await page.getByRole('button', { name: /^Delete / }).first().click();
  const dlg = page.getByRole('alertdialog'); await dlg.waitFor(); await page.waitForTimeout(500);
  const del = dlg.getByRole('button', { name: /delete|remove/i }).last();
  await page.mouse.move(0, 0); await page.waitForTimeout(300);
  report(`${t} delete-action rest `, [await measure(del)]);
  await del.hover(); await page.waitForTimeout(400);
  report(`${t} delete-action hover`, [await measure(del)]);
  await shot(page, `QA-200-after-credential-delete-confirm-${t}`, dlg);
  await dlg.getByRole('button', { name: /cancel/i }).click(); await dlg.waitFor({ state: 'detached' });
}
console.log('credential delete buttons before/after cancel:', rows, await page.getByRole('button', { name: /^Delete / }).count());

await page.locator('main').getByRole('button', { name: 'Lock' }).click();
await page.waitForTimeout(1000);
const unlock = page.locator('main').getByRole('button', { name: /unlock/i }).first();
let dlg = page.getByRole('dialog');
if (!(await dlg.isVisible().catch(() => false))) { await unlock.click(); }
await dlg.waitFor();
const pw = dlg.locator('input[type="password"]').first();
if (!(await pw.count())) console.log('no password field in unlock dialog:', (await dlg.innerText()).replace(/\s+/g, ' ').slice(0, 300));
else {
  await pw.fill('QA wrong password'); await pw.press('Enter');
  await page.waitForTimeout(4000);
  for (const dark of [true, false]) {
    const t = dark ? 'dark' : 'light';
    await setTheme(page, dark);
    report(`${t} unlock-dialog`, await scan(page));
    await shot(page, `QA-200-after-vault-wrong-password-${t}`, dlg);
  }
}
await page.keyboard.press('Escape');
await page.waitForTimeout(500);
await app.done();
