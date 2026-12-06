// QA-200 live 4: task form (nothing is saved): validation message, and the tag remove button on hover, both themes.
import { connect, setTheme, go, scan, report, measure, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await go(page, '/tasks/create');
const tag = page.getByPlaceholder('Add a tag...');
await tag.fill('qa-tag'); await tag.press('Enter');
const remove = page.getByText('qa-tag', { exact: true }).locator('xpath=ancestor-or-self::*[.//button][1]').locator('button').first();
console.log('remove button accessible name:', JSON.stringify(await remove.evaluate((b) => b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText)));
await page.locator('main').getByRole('button', { name: /^(create|save|add)( task)?$/i }).first().click();
await page.waitForTimeout(800);
console.log('url after empty submit', page.url());
for (const dark of [true, false]) {
  const t = dark ? 'dark' : 'light';
  await setTheme(page, dark);
  report(`${t} scan`, await scan(page));
  await remove.scrollIntoViewIfNeeded(); await page.mouse.move(0, 0); await page.waitForTimeout(300);
  report(`${t} tag-x rest `, [await measure(remove)]);
  await remove.hover(); await page.waitForTimeout(400);
  report(`${t} tag-x hover`, [await measure(remove)]);
  await shot(page, `QA-200-after-task-tag-remove-hover-${t}`, page.getByText('qa-tag', { exact: true }).locator('xpath=ancestor::*[.//input][1]'));
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.querySelector('main .text-destructive')?.scrollIntoView({ block: 'center' }));
  await shot(page, `QA-200-after-task-form-validation-${t}`);
}
await app.done();
