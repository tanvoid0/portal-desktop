// QA-158 verify: clicking a run on /pipeline-runs opens the detail pane; back/forward follow.
// Only clicks rows of the QA Actions App fixture; never presses Stop/Re-run.
import { open } from './app.mjs';

const app = await open('pipeline-runs');
const { page } = app;
const rows = page.locator('main button').filter({ hasText: 'QA Actions App' }).filter({ hasText: 'node item.js' });
await rows.first().waitFor({ timeout: 45000 });
const probe = async (label) =>
  console.log(label, '| url', page.url().split('1420')[1], '| Run details:', await page.getByText('Run details').count(), '| output:', await page.getByText('qa item=undefined').count());
await probe('before click');
await rows.first().click();
await page.waitForTimeout(2500);
await probe('after click');
console.log(await app.shot('QA-158-after-detail-pane-on-click'));
await page.goBack();
await page.waitForTimeout(1500);
await probe('after back');
await page.goForward();
await page.waitForTimeout(1500);
await probe('after forward');
await page.setViewportSize({ width: 1024, height: 600 });
await page.waitForTimeout(1200);
await probe('at 1024x600');
console.log(await app.shot('QA-158-after-detail-pane-1024'));
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
