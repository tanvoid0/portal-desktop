// QA-205 verify: header on the drive tab at the 1024x600 minimum window, and in dark theme (read-only).
import { open } from './app.mjs';
const app = await open('projects/sync');
const { page } = app;
await page.setViewportSize({ width: 1024, height: 600 });
await page.getByRole('tab', { name: 'External drive' }).click();
await page.waitForTimeout(2500);
const info = await page.evaluate(() => {
  const h1 = [...document.querySelectorAll('h1')].find((h) => h.textContent.trim() === 'Sync projects');
  const root = h1.parentElement.parentElement;
  const b = root.querySelector('button'); const r = b.getBoundingClientRect();
  return { button: b.innerText.trim(), left: Math.round(r.left), right: Math.round(r.right), width: innerWidth, pageScrollX: document.documentElement.scrollWidth > innerWidth };
});
console.log(JSON.stringify(info), info.right <= info.width && !info.pageScrollX ? 'PASS button inside the window' : 'FAIL');
console.log('shot', await app.shot('QA-205-after-drive-tab-1024x600'));
const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
await page.evaluate(() => document.documentElement.classList.add('dark'));
await page.waitForTimeout(600);
console.log('shot', await app.shot('QA-205-after-drive-tab-dark'));
if (!wasDark) await page.evaluate(() => document.documentElement.classList.remove('dark'));
await app.done();
