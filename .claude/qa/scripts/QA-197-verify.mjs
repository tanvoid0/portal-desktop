// QA-197 verify: series colours differ in both themes; after shots per theme.
import { open } from './app.mjs';
const app = await open('system');
const { page } = app;
const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
await page.waitForTimeout(20000); // let the trace fill
for (const dark of [false, true]) {
  await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), dark);
  await page.waitForTimeout(500);
  const c = await page.evaluate(() => ({
    lines: [...document.querySelectorAll('polyline')].map((p) => getComputedStyle(p).stroke),
    dots: [...document.querySelectorAll('span.size-2.rounded-full')].map((s) => getComputedStyle(s).backgroundColor),
  }));
  console.log(dark ? 'dark ' : 'light', JSON.stringify(c));
  console.log(await app.shot(`QA-197-after-chart-series-${dark ? 'dark' : 'light'}`));
}
await page.evaluate((d) => document.documentElement.classList.toggle('dark', d), wasDark);
await app.done();
