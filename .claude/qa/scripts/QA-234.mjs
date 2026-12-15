// QA-234 verify: no-activity project reads "No activity yet" in row and card, tooltip too.
import { open } from './app.mjs';
const app = await open('projects', { width: 1280, height: 800 });
const { page } = app;
await page.waitForTimeout(3500);
const label = page.getByText('No activity yet').first();
console.log('row label:', await label.innerText(), '| bounding', await label.boundingBox());
console.log('row truncated?', await label.evaluate((e) => e.scrollWidth > e.clientWidth));
await label.hover();
await page.waitForTimeout(1200);
const tips = await page.locator('[role=tooltip], [data-slot=tooltip-content]').allInnerTexts();
console.log('row tooltip:', tips, '| title attr:', await label.evaluate((e) => e.getAttribute('title') ?? e.parentElement?.getAttribute('title')));
console.log('shot', await app.shot('QA-234-after-row-tooltip'));
await page.mouse.move(5, 5);
// grid / card view
await page.getByRole('radio', { name: 'Grid view' }).click();
await page.waitForTimeout(800);
const cardLabel = page.getByText(/No activity yet|never|stale/i);
console.log('card texts:', await cardLabel.allInnerTexts());
const cl = page.getByText('No activity yet').first();
await cl.hover();
await page.waitForTimeout(1200);
console.log('card tooltip:', await page.locator('[role=tooltip], [data-slot=tooltip-content]').allInnerTexts());
console.log('card title attr:', await cl.evaluate((e) => e.getAttribute('title') ?? e.parentElement?.getAttribute('title')));
console.log('card truncated?', await cl.evaluate((e) => e.scrollWidth > e.clientWidth));
console.log('shot', await app.shot('QA-234-after-card-tooltip'));
await app.done();
