// QA-277 residual: rows of kind "language" read just "Language" with a lowercase tag.
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
await page.getByText('What Portal has learned', { exact: true }).scrollIntoViewIfNeeded();
await page.getByRole('combobox').nth(1).click();
await page.getByRole('option', { name: 'language', exact: true }).click();
await page.waitForTimeout(600);
const raws = page.getByRole('button', { name: 'Show raw' });
const n = await raws.count();
console.log('language rows:', n);
for (let i = 0; i < Math.min(n, 3); i++) {
  await raws.nth(0).scrollIntoViewIfNeeded();
  await raws.nth(0).click();
}
const items = await page.locator('main pre').allInnerTexts();
console.log('raw payloads:', JSON.stringify(items.map((s) => s.replace(/\s+/g, ' '))));
await page.locator('main pre').first().scrollIntoViewIfNeeded();
console.log('shot', await app.shot('QA-277-before-language-rows-read-just-language'));
await app.done();
