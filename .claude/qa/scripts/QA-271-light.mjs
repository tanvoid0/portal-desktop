import { open } from './app.mjs';
const S = process.argv[2];
const app = await open('projects/create'); const p = app.page;
const toasts = []; 
await p.waitForTimeout(3000);
await p.locator('#folder-picker-input').fill(S + '/QA-proj-E4'); await p.locator('#folder-picker-input').blur();
await p.waitForTimeout(1200);
await p.locator('#name').fill('QA proj E4 light'); await p.locator('#build-command').fill('pnpm run light-change');
await p.getByRole('button', { name: /Create Proj/ }).click();
for (const t of [300, 800, 1500]) { await p.waitForTimeout(t); console.log('t', t, JSON.stringify(await p.evaluate(() => [...document.querySelectorAll('[data-sonner-toast],[role=status],[role=alert]')].map(e=>e.innerText.replace(/\n/g,' ')))), p.url()); }
await app.shot('sweep-projects-create-light-intensity-submit');
await app.done();
