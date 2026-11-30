// Drive sync bulk copy, Stop, leaving mid-copy, keyboard, dark theme (fake backend).
import { fakeDriveSync } from './drive-sync-stub.mjs';

const t = await fakeDriveSync({ applyMs: 5000 });
const { page, app, calls, main, finish } = t;
const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
const bulk = async () => (await main()).split('selected | ')[1]?.split('| QA')[0];
try {
  await page.getByLabel('Select all shown projects').click();
  await page.getByRole('button', { name: /Copy \/ update selected/ }).click();
  await page.waitForTimeout(600);
  console.log('RUNNING:', await bulk());
  // leave mid-copy, come back by in-app navigation
  await page.locator('a[href="/system"]').filter({ hasText: 'Open System page.' }).click();
  await page.waitForTimeout(800);
  await page.goBack();
  await page.waitForTimeout(800);
  console.log('BACK:', page.url(), '|', await bulk());
  await page.getByRole('button', { name: 'Stop' }).click().catch((e) => console.log('no Stop:', e.message.split('\n')[0]));
  await page.waitForTimeout(400);
  console.log('STOPPING:', await bulk());
  console.log(await app.shot('sweep-drive-sync-bulk-stopping'));
  await page.waitForTimeout(6500);
  console.log('SUMMARY:', await bulk());
  console.log('apply calls', JSON.stringify(await calls()));
  console.log(await app.shot('sweep-drive-sync-bulk-summary'));

  // dark theme
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.waitForTimeout(300);
  console.log(await app.shot('sweep-drive-sync-dark'));

  // keyboard: Tab order from the drive select
  await page.getByLabel('Drive to sync with').focus();
  const order = [];
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press('Tab');
    order.push(await page.evaluate(() => {
      const e = document.activeElement;
      return `${e.tagName.toLowerCase()}:${(e.getAttribute('aria-label') || e.textContent || e.getAttribute('placeholder') || '').trim().slice(0, 30)}`;
    }));
  }
  console.log('tab order', order.join(' -> '));
  console.log(await app.shot('sweep-drive-sync-keyboard-focus'));
} finally {
  await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), wasDark);
  await finish();
}
