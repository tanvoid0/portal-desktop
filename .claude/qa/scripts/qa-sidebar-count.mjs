// qa-sidebar-count: compare the sidebar Projects badge with the real project count (instance 2).
import { open } from './app.mjs';
const app = await open('projects');
const { page } = app;
await page.waitForTimeout(3000);
const badge = await page.evaluate(() => { const a = [...document.querySelectorAll('a, button')].find((e) => /^Projects\s*\d+/.test((e.innerText || '').trim())); return a?.innerText.replace(/\s+/g, ' '); });
const list = await (await fetch('http://127.0.0.1:18422/rpc/get_all_projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json();
console.log('sidebar:', badge, '| backend count:', list.length, '| list Total:', (await page.locator('main').innerText()).match(/Total\s*\n?\s*(\d+)/)?.[1]);
await app.done();
