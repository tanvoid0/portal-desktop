// QA-224: /tasks/create at 1024x600 and at a narrow 600x900: Status/Priority/Type/Due Date must stack to one column below the breakpoint, no horizontal overflow.
import { open } from './app.mjs';
const app = await open('tasks/create');
const { page } = app;
await page.waitForTimeout(1500);
const orig = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
for (const [w, h] of [[1024, 600], [600, 900]]) {
  await page.setViewportSize({ width: w, height: h });
  await page.waitForTimeout(600);
  const m = await page.evaluate(() => {
    const box = (label) => { const l = [...document.querySelectorAll('label')].find((x) => x.innerText.trim().startsWith(label)); const r = l?.closest('div')?.getBoundingClientRect(); return r ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width) } : null; };
    return { status: box('Status'), priority: box('Priority'), type: box('Type'), due: box('Due Date'), overflowX: document.documentElement.scrollWidth > innerWidth };
  });
  const stacked = m.status && m.priority ? m.priority.y > m.status.y + 20 && Math.abs(m.priority.x - m.status.x) < 20 : null;
  console.log(`${w}x${h}:`, JSON.stringify(m), '| Status/Priority stacked:', stacked);
  console.log('shot', await app.shot(`QA-224-after-create-form-${w}x${h}`));
}
await page.setViewportSize({ width: orig.w, height: orig.h });
await app.done();
