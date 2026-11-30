// Drive sync UI sweep on the fake backend (drive-sync-stub.mjs).
import { fakeDriveSync } from './drive-sync-stub.mjs';

const t = await fakeDriveSync({ width: 1024, height: 600 });
const { page, app, calls, main, finish } = t;
try {
  console.log('STATES', (await main()).slice(0, 2200));
  console.log(await app.shot('sweep-drive-sync-fake-states-1024'));
  const overflow = await page.evaluate(() => [...document.querySelectorAll('li')].filter((l) => l.textContent.includes('QA')).map((l) => l.scrollWidth - l.clientWidth));
  console.log('row overflow px', overflow.join());

  // Overwrite: confirm dialog, cancel sends nothing
  await page.getByRole('button', { name: 'Overwrite drive' }).first().click();
  await page.waitForTimeout(700);
  console.log('DIALOG', (await page.locator('[role=alertdialog],[role=dialog]').allInnerTexts()).join(' ').replace(/\n+/g, ' | '));
  console.log(await app.shot('sweep-drive-sync-overwrite-confirm'));
  console.log('focused in dialog:', await page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 40)));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  console.log('apply calls after cancel', (await calls()).length);

  // Double click on one row action: one call, other buttons disabled meanwhile
  await page.getByRole('button', { name: 'Update drive' }).first().dblclick();
  await page.waitForTimeout(500);
  console.log('apply calls after double click', JSON.stringify(await calls()));
  console.log('enabled row buttons while syncing', await page.locator('li button:not([disabled])', { hasText: /drive|PC/ }).count());
  console.log(await app.shot('sweep-drive-sync-row-syncing'));
  await page.waitForTimeout(3000);

  // Failure: toast and row text
  await page.getByRole('button', { name: 'Copy to drive' }).first().click();
  await page.waitForTimeout(3200);
  console.log('toast visible', await page.getByText('Not enough free space').count(), 'times');
  console.log(await app.shot('sweep-drive-sync-apply-error'));

  // Filter with no match, then bulk copy with Stop
  await page.getByLabel('Filter projects').fill('zzz no such');
  console.log('no match:', await page.getByText('No projects match.').count());
  await page.getByLabel('Filter projects').fill('');
  await page.getByLabel('Select all shown projects').click();
  await page.waitForTimeout(500);
  console.log('AFTER SELECT ALL', (await main()).split('selected')[0].slice(-10), (await main()).split('Filter projects')[0].slice(-200));
  const bar = await page.getByRole('button', { name: /Copy \/ update selected/ }).innerText();
  console.log('bulk button', bar, '| need attention', await page.getByText(/need attention/).allInnerTexts());
  console.log(await app.shot('sweep-drive-sync-selected-all'));
} finally {
  await finish();
}
