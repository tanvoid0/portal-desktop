// QA-224: narrow form stacked to one column, drawer closed so the form is visible.
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1200);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
await page.setViewportSize({ width: 600, height: 900 });
await page.waitForTimeout(800);
await page.mouse.click(500, 450); await page.waitForTimeout(1200);
await page.waitForTimeout(600);
console.log('shot', await app.shot('QA-224-after-create-form-600x900-stacked'));
await page.setViewportSize({ width: orig.w, height: orig.h });
await app.done();
