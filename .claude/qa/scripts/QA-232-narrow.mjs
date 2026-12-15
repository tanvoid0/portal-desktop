// Narrow-window check for QA-232/233: node .claude/qa/scripts/QA-232-narrow.mjs <width> <height> <label>
import { open } from './app.mjs';
const [w = '1024', h = '600', label = '1024'] = process.argv.slice(2);
const app = await open('system', { width: Number(w), height: Number(h) });
const { page } = app;
await page.waitForTimeout(4000);
const sizes = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
console.log('doc scroll/client width', sizes);
const table = page.locator('table').filter({ has: page.getByRole('button', { name: /Memory/ }) }).first();
await table.getByRole('button', { name: /Memory/ }).click();
await page.waitForTimeout(400);
const overflow = await table.evaluate((t) => { const p = t.closest('[class*=overflow]') ?? t.parentElement; return { tw: t.scrollWidth, cw: p.clientWidth, sw: p.scrollWidth }; });
console.log('table overflow', overflow);
await table.scrollIntoViewIfNeeded();
console.log('shot', await app.shot(`QA-232-after-top-processes-memory-${label}`));
const cores = page.getByText(/logical cores/i).first();
await cores.scrollIntoViewIfNeeded();
console.log('shot', await app.shot(`QA-233-after-core-legend-${label}`));
await app.done();
