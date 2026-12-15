// QA-232/233: dark theme legend + keyboard activation of the sortable headers.
import { open } from './app.mjs';
const app = await open('system');
const { page } = app;
await page.waitForTimeout(4000);
const table = page.locator('table').filter({ has: page.getByRole('button', { name: /Memory/ }) }).first();
const memBtn = table.getByRole('button', { name: /Memory/ });
await memBtn.focus();
await page.keyboard.press('Enter');
await page.waitForTimeout(300);
console.log('after Enter on Memory:', await page.getByRole('heading', { name: /Top processes/ }).allInnerTexts());
await page.keyboard.press('Tab');
await page.keyboard.press('Space');
await page.waitForTimeout(300);
console.log('after Tab+Space (CPU):', await page.getByRole('heading', { name: /Top processes/ }).allInnerTexts());
console.log('accessible names:', await table.getByRole('button').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label') ?? x.textContent.trim())));
// Dark
await page.getByRole('button', { name: /toggle theme/i }).click();
await page.waitForTimeout(300);
const items = await page.getByRole('menuitem').allInnerTexts().catch(() => []);
console.log('theme menu:', items);
const dark = page.getByRole('menuitem', { name: /dark/i });
if (await dark.count()) await dark.click();
await page.waitForTimeout(600);
console.log('html class:', await page.evaluate(() => document.documentElement.className));
await page.getByText(/logical cores/i).first().scrollIntoViewIfNeeded();
console.log('shot', await app.shot('QA-233-after-core-legend-dark'));
await table.scrollIntoViewIfNeeded();
await memBtn.click();
console.log('shot', await app.shot('QA-232-after-top-processes-memory-dark'));
// restore light
await page.getByRole('button', { name: /toggle theme/i }).click();
const light = page.getByRole('menuitem', { name: /light/i });
if (await light.count()) await light.click();
await app.done();
