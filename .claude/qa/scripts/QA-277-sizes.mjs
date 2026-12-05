// QA-277: dashboard section at 1024x600 and 1920x1080 (viewport screenshots after scrolling the section into view).
import { open } from './app.mjs';
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
for (const [w, h, tag] of [[1024, 600, '1024x600'], [1920, 1080, '1920x1080']]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(600);
  await page.getByText('Search what Portal learned', { exact: false }).first().scrollIntoViewIfNeeded().catch(() => {});
  await page.getByRole('tab', { name: /Learned/ }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  const sx = await page.evaluate(() => ({ docOverflowX: document.documentElement.scrollWidth > innerWidth, mainOverflowX: [...document.querySelectorAll('main, main *')].some((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX === 'visible') }));
  console.log(tag, 'horizontal overflow:', JSON.stringify(sx));
  console.log('shot', await app.shot(`QA-277-after-learned-dashboard-${tag}`));
  await page.locator('[role="combobox"]').first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  console.log('shot', await app.shot(`QA-277-after-level-select-${tag}`));
}
await page.setViewportSize({ width: orig.w, height: orig.h });
await app.done();
