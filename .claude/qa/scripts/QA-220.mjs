// QA-220 verify: Backup tab carries the "Copy this project to a drive" card; Open drive copy lands on the External drive tab.
import { open } from './app.mjs';
const app = await open('projects/39', { width: 1280, height: 800 });
const { page } = app;
await page.waitForTimeout(4000);
await page.getByRole('tab', { name: 'Backup' }).click();
await page.waitForTimeout(1500);
const card = page.getByText('Copy this project to a drive').first();
console.log('card visible:', await card.isVisible());
console.log('card text:', (await page.getByRole('tabpanel').innerText()).replace(/\n+/g, ' | ').slice(0, 900));
console.log('shot', await app.shot('QA-220-after-backup-tab-drive-card-browser'));
const btn = page.getByRole('button', { name: 'Open drive copy' });
console.log('button count', await btn.count(), 'enabled', await btn.isEnabled().catch(() => 'n/a'));
if (await btn.count()) {
  await btn.click();
  await page.waitForTimeout(2500);
  console.log('url after click:', page.url());
  console.log('selected tab:', await page.getByRole('tab', { selected: true }).allInnerTexts());
  console.log('page text:', (await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 700));
  console.log('shot', await app.shot('QA-220-after-open-drive-copy-lands-on-external-drive'));
}
await app.done();
