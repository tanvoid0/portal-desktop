// QA-288: can the auto-opened nav drawer be dismissed (Escape, scrim click)?
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1200);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
const state = () => page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].map((e) => e.getAttribute('data-state')).join(',') || 'none');
await page.setViewportSize({ width: 600, height: 900 });
await page.waitForTimeout(1000);
console.log('narrowed:', await state());
await page.keyboard.press('Escape'); await page.waitForTimeout(700);
console.log('after Escape:', await state());
await page.mouse.click(500, 450); await page.waitForTimeout(900);
console.log('after scrim click at (500,450):', await state());
const overlay = page.locator('[data-slot="sheet-overlay"], [data-dialog-overlay]').first();
console.log('overlay count:', await overlay.count());
if (await overlay.count()) { await overlay.click({ position: { x: 20, y: 20 }, force: true }).catch((e) => console.log('overlay click:', e.message.split('\n')[0])); await page.waitForTimeout(900); console.log('after overlay click:', await state()); }
console.log('shot', await app.shot('QA-288-before-drawer-after-escape-and-scrim-click'));
await page.setViewportSize({ width: orig.w, height: orig.h });
await app.done();
