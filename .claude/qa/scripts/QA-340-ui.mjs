// QA-340: back up through Settings > Online sync to the local fake server (QA-340-fake-sync.mjs serve).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-340-ui.mjs configure|backup|restore|restart
// Throwaway instance only. Fake server login and a throwaway backup password.
import { open } from './app.mjs';

const SERVER = 'http://127.0.0.1:18999';
const PASSWORD = 'qa-340-backup-password';
const step = process.argv[2];
const app = await open('settings/sync');
const { page } = app;
await page.waitForTimeout(3000);
const dialog = page.getByRole('dialog').filter({ visible: true });
const text = async (l) => (await l.innerText()).replace(/\n+/g, ' | ').slice(0, 900);

if (step === 'configure') {
  await page.getByRole('button', { name: /Configure server|Server settings/ }).first().click();
  await page.fill('#sync-url', SERVER);
  await page.fill('#sync-email', 'qa@example.invalid');
  await page.fill('#sync-password', 'fake-login');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(3000);
  console.log(await text(page.locator('main')));
} else if (step === 'backup' || step === 'restore') {
  const url = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('sync_get_config'));
  if (url.serverUrl !== SERVER && url.server_url !== SERVER) throw new Error(`not the fake server: ${JSON.stringify(url)}`);
  await page.getByRole('button', { name: step === 'backup' ? /^Back ?up/i : 'Restore from cloud' }).first().click();
  console.log('dialog:', await text(dialog));
  for (const field of await dialog.locator('input[type="password"]').all()) await field.fill(PASSWORD);
  await dialog.getByRole('button').filter({ hasNotText: /Cancel|Close|show|hide/i }).first().click();
  const confirm = page.getByRole('alertdialog').getByRole('button', { name: 'Restore' });
  await page.waitForTimeout(1500);
  if (step === 'restore' && (await confirm.count())) {
    console.log('confirm:', await text(page.getByRole('alertdialog')));
    await confirm.click();
  }
  await page.waitForTimeout(8000);
  console.log('page:', await text(page.locator('main')));
  await app.shot(`QA-340-after-${step}-against-fake-server`);
} else if (step === 'restart') {
  await page.getByRole('button', { name: 'Restart now' }).click();
  console.log('clicked Restart now');
}
await app.done();
