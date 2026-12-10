// Opens /pipeline-runs/<id> and reports what Run details shows: path line, copy-button labels,
// error box vs Output box, and the order of the numbered lines (O/E tags from mix.js, or the test.js lines).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-216-217-218-view.mjs <execution id> [shot name] [width] [height]
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const [id, shotName = 'sweep-run-details-page', w = '1280', h = '800'] = process.argv.slice(2);
const app = await open(`pipeline-runs/${id}`, { width: Number(w), height: Number(h) });
const { page } = app;
await page.setViewportSize({ width: Number(w), height: Number(h) });
await page.getByText('Run details').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);
const card = page.locator('main');
const info = await page.evaluate(() => {
  const main = document.querySelector('main');
  const desc = [...main.querySelectorAll('[data-slot="card-description"]')].map((e) => ({
    text: e.textContent.trim(),
    title: e.getAttribute('title'),
    h: Math.round(e.getBoundingClientRect().height),
    w: Math.round(e.getBoundingClientRect().width),
    truncated: e.scrollWidth > e.clientWidth,
  }));
  const pres = [...main.querySelectorAll('pre')].map((p) => ({
    cls: p.className.includes('destructive') ? 'error-box' : 'output',
    lines: p.textContent.split('\n').length,
    first: p.textContent.split('\n')[0],
  }));
  const buttons = [...main.querySelectorAll('button, a[data-slot="button"]')].map((b) => (b.textContent.trim() || b.getAttribute('title') || '') + (b.title ? ` [title: ${b.title}]` : ''));
  const sideways = main.scrollWidth > main.clientWidth || document.documentElement.scrollWidth > document.documentElement.clientWidth;
  return { desc, pres, buttons, sideways, mainScrollW: main.scrollWidth, mainClientW: main.clientWidth };
});
console.log(JSON.stringify(info, null, 1));
const outputPre = page.locator('main pre:not([class*="destructive"])').first();
if (await outputPre.count()) {
  const text = await outputPre.innerText();
  const tags = [...text.matchAll(/^([OE])(\d{5}) /gm)].map((m) => Number(m[2]));
  if (tags.length) {
    const ascending = tags.every((n, i) => i === 0 || n > tags[i - 1]);
    const dupes = tags.length - new Set(tags).size;
    console.log(`numbered lines: ${tags.length}, first ${tags[0]}, last ${tags.at(-1)}, strictly ascending: ${ascending}, duplicates: ${dupes}`);
    if (!ascending) console.log('first out-of-order:', tags.find((n, i) => i > 0 && n <= tags[i - 1]));
  } else {
    console.log('output text:\n' + text.slice(0, 1200));
  }
}
console.log('shot', await app.shot(shotName));
await page.setViewportSize({ width: 1280, height: 800 });
await app.done();
