// QA-220 (partial, browser mode): /projects/sync tabs and the External drive tab the card should land on.
import { open } from './app.mjs';
const app = await open('projects/sync', { width: 1280, height: 800 });
const { page } = app;
await page.waitForTimeout(3500);
console.log('tabs:', await page.getByRole('tab').allInnerTexts(), 'selected:', await page.getByRole('tab', { selected: true }).allInnerTexts());
await page.getByRole('tab', { name: /External drive/ }).click();
await page.waitForTimeout(1000);
console.log('selected after click:', await page.getByRole('tab', { selected: true }).allInnerTexts());
console.log('shot', await app.shot('QA-220-after-sync-external-drive-tab-browser'));
await app.done();
