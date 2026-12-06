// QA-321 live probe: what does /coder offer (buttons, threads)? No clicks that start a model call. CDP_PORT=9223 node ... 
import { open } from './term-helpers.mjs';
const app = await open('coder'); const { page } = app; await page.waitForTimeout(3500);
console.log('url', page.url());
console.log('buttons:', JSON.stringify((await page.locator('button:visible').evaluateAll((bs) => bs.map((b) => (b.getAttribute('aria-label') || b.getAttribute('title') || b.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean))).slice(0, 40)));
console.log('shot', await app.shot('sweep-coder-QA-321-probe'));
await app.done();
