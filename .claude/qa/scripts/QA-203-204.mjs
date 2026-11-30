// QA-203: breadcrumb shows the raw ?run= query. QA-204: the page title is cut at the minimum window.
// View only; works with or without any run in the list.
import { open } from './app.mjs';

const app = await open('pipeline-runs?run=qa-nonexistent');
const { page } = app;
await page.locator('main h1').first().waitFor({ timeout: 45000 });
await page.setViewportSize({ width: 1024, height: 600 });
await page.waitForTimeout(2000);
console.log('crumb with ?run= present:', await page.getByText('?run=qa-nonexistent').count());
const h = await page.evaluate(() => {
  const e = document.querySelector('main h1');
  return { title: e.textContent.trim(), visible: e.clientWidth, needed: e.scrollWidth };
});
console.log('title', JSON.stringify(h), h.needed > h.visible + 1 ? 'TRUNCATED' : 'ok');
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
