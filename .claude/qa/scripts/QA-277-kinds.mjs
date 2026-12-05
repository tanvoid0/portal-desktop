// QA-277: one row per kind, to read the sentences and tags a first-time user sees. Also star button label.
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
await page.getByText('What Portal has learned', { exact: true }).scrollIntoViewIfNeeded();
const kindBox = page.getByRole('combobox').nth(1);
for (const k of ['Terminal commands', 'Frameworks', 'Project setup', 'language']) {
  await kindBox.click();
  await page.getByRole('option', { name: k, exact: true }).click();
  await page.waitForTimeout(600);
  const txt = (await page.locator('main').innerText()).split('Search what Portal learned')[0];
  const rows = (await page.locator('main').innerText()).split(/Show raw/).slice(0, 2);
  console.log('=== kind', k);
  console.log(rows[0].split('All kinds')[1]?.slice(-420) ?? rows[0].slice(-420));
}
console.log('shot', await app.shot('QA-277-after-kind-language-rows'));
const star = page.locator('main button:has(svg)').filter({ has: page.locator('[class*="star" i]') }).first();
console.log('star buttons aria:', await page.locator('main [aria-label*="star" i], main [aria-label*="favorite" i], main [title*="avorite" i]').first().getAttribute('aria-label').catch(() => 'none'));
await app.done();
