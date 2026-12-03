import { open } from './app.mjs';
const app = await open('settings/learning'); const p = app.page;
await p.waitForTimeout(3500);
const t = await p.locator('body').innerText();
console.log('Used 1 times:', (t.match(/Used 1 times/g)||[]).length, ' Used 1 time:', (t.match(/Used 1 time\b/g)||[]).length);
console.log((t.match(/[^\n]*fastify[^\n]*\n[^\n]*\n[^\n]*\n[^\n]*/gi)||[]).slice(0,4).join(' || ').replace(/\n/g,' '));
await p.getByText(/Used 1 time\b/).first().scrollIntoViewIfNeeded();
await app.shot('QA-272-after-dashboard-per-field');
await app.done();
