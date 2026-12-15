// QA-228: sweep window widths; report where the Details rail docks and whether it ever overlaps the tab strip.
import { open } from './app.mjs';
const [id = '39'] = process.argv.slice(2);
const app = await open(`projects/${id}`, { width: 1024, height: 600 });
const { page } = app;
await page.waitForTimeout(4000);
for (const w of [800, 1024, 1100, 1150, 1200, 1250, 1300, 1350, 1400, 1500, 1920, 2560]) {
  await page.setViewportSize({ width: w, height: 700 });
  await page.waitForTimeout(500);
  const m = await page.evaluate(() => {
    const strip = document.querySelector('[role=tablist]').getBoundingClientRect();
    const h = [...document.querySelectorAll('h1,h2,h3,div,aside')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Details');
    const rail = h ? h.getBoundingClientRect() : null;
    const row = document.querySelector('[role=tablist]').closest('.flex.items-start');
    return { stripRight: Math.round(strip.right), railHeadingLeft: rail ? Math.round(rail.left) : null, rowW: row ? Math.round(row.getBoundingClientRect().width) : null };
  });
  const detailsBtn = await page.getByRole('button', { name: 'Project details' }).isVisible().catch(() => false);
  const overlap = m.railHeadingLeft !== null && m.railHeadingLeft < m.stripRight;
  console.log(`w=${w} rowW=${m.rowW} stripRight=${m.stripRight} railLeft=${m.railHeadingLeft} detailsBtn=${detailsBtn} overlap=${overlap}`);
}
await app.done();
