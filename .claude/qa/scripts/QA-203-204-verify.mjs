// QA-203 + QA-204 verify on Action Runs with a real run open: breadcrumb has no "?run=", title is not cut at 1024x600 / 1280x800.
//   node .claude/qa/scripts/QA-203-204-verify.mjs
import { open } from './app.mjs';
const app = await open('pipeline-runs');
const { page } = app;
await page.locator('main h1').first().waitFor({ timeout: 45000 });
await page.getByText('QA Verify Runs').first().waitFor({ timeout: 30000 });
const title = () => page.evaluate(() => { const e = document.querySelector('main h1'); return { text: e.textContent.trim(), visible: e.clientWidth, needed: e.scrollWidth }; });
const crumbs = () => page.evaluate(() => [...document.querySelectorAll('nav[aria-label*="readcrumb" i] li, [data-slot="breadcrumb"] li, header nav li')].map((l) => l.innerText.trim()).filter(Boolean));
const report = async (label) => { const t = await title(); console.log(label, 'title', JSON.stringify(t), t.needed > t.visible + 1 ? 'TRUNCATED' : 'whole', '| url', new URL(page.url()).pathname + new URL(page.url()).search.slice(0, 20), '| crumbs', JSON.stringify(await crumbs()), '| "?run=" in page:', await page.getByText('?run=').count()); };

await page.setViewportSize({ width: 1024, height: 600 });
await page.waitForTimeout(800);
await report('1024x600 no run open:');
console.log('shot', await app.shot('QA-204-after-title-whole-1024x600'));
await page.getByText('QA Verify Runs').first().click();
await page.waitForTimeout(2500);
await report('1024x600 run open:   ');
console.log('shot', await app.shot('QA-204-after-title-whole-run-open-1024x600'));
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForTimeout(800);
await report('1280x800 run open:   ');
console.log('shot', await app.shot('QA-203-after-breadcrumb-no-run-query'));
await app.done();
