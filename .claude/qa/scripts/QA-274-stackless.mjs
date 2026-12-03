// usage: <scratch> <dir> [submit]  -- no wait before picking the path when EARLY=1
import { open } from './app.mjs';
const [S, dir, submit] = process.argv.slice(2);
const app = await open('projects/create'); const p = app.page;
if (!process.env.EARLY) await p.waitForTimeout(3000);
await p.locator('#folder-picker-input').fill(S + '/' + dir); await p.locator('#folder-picker-input').blur();
await p.waitForTimeout(1500);
console.log(JSON.stringify(await p.evaluate(() => ({ chips: [...document.querySelectorAll('[data-slot=badge], span')].filter(e=>e.children.length===1&&e.querySelector('svg')&&e.textContent.trim()).map(e=>e.textContent.trim()), b: document.querySelector('#build-command').value, s: document.querySelector('#start-command').value, dp: document.querySelector('#dev-port').value, hints: [...document.querySelectorAll('p')].map(e=>e.textContent.trim()).filter(x=>/past project/i.test(x)) }))));
await app.shot('sweep-projects-create-stackless-' + dir.toLowerCase());
if (submit) { await p.locator('#name').fill('QA stackless ' + dir); await p.locator('#build-command').fill('make qa'); await p.locator('#start-command').fill('make run'); await p.getByRole('button', { name: /Create Proj/ }).click(); await p.waitForTimeout(2500); console.log(p.url()); }
await app.done();
