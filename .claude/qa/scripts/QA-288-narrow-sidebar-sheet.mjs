// Does the nav drawer open on its own when the window is narrowed under 768px? (observed on /tasks/create at 600x900)
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1500);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
const sheet = async () => page.evaluate(() => { const d = document.querySelector('[data-sidebar="sidebar"][data-mobile="true"], [data-mobile="true"]'); const dlg = [...document.querySelectorAll('[role="dialog"]')].filter((e) => e.offsetParent !== null || getComputedStyle(e).display !== 'none'); return { mobileAttr: !!d, dialogs: dlg.map((e) => (e.getAttribute('data-state') || '') + ':' + e.innerText.slice(0, 30).replace(/\s+/g, ' ')) }; });
console.log('desktop:', JSON.stringify(await sheet()));
await page.setViewportSize({ width: 600, height: 900 });
await page.waitForTimeout(1200);
console.log('after narrowing to 600 (no click):', JSON.stringify(await sheet()));
console.log('shot', await app.shot('QA-288-before-nav-drawer-open-after-narrowing'));
await page.setViewportSize({ width: orig.w, height: orig.h });
await page.waitForTimeout(800);
console.log('after widening back:', JSON.stringify(await sheet()));
await app.done();
