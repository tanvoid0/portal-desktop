// QA-200 live 5: the "Title is required" message measured directly in both themes (nothing is saved).
import { connect, setTheme, go, measure, report, shot } from './QA-200-live-lib.mjs';
const app = await connect(); const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await go(page, '/tasks/create');
await page.locator('main').getByRole('button', { name: /^(create|save|add)( task)?$/i }).first().click();
const msg = page.getByText('Title is required', { exact: true });
await msg.waitFor();
for (const dark of [true, false]) {
  const t = dark ? 'dark' : 'light';
  await setTheme(page, dark);
  await msg.scrollIntoViewIfNeeded(); await page.waitForTimeout(300);
  report(`${t} validation`, [await measure(msg)]);
  await shot(page, `QA-200-after-title-required-${t}`, msg.locator('xpath=ancestor::*[.//input][1]'));
}
app.errors.length = 0; // the "Please fix the errors" toast is the expected result of this step
await app.done();
