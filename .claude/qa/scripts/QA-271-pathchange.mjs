// Prefill from path 1, then change to path 2 (other stack / no stack): borrowed values must go.
import { open } from './app.mjs';
const [S, d1, d2, submit] = process.argv.slice(2);
const app = await open('projects/create'); const p = app.page;
await p.waitForTimeout(3000);
const vals = () => p.evaluate(() => ({ chips: [...document.querySelectorAll('[data-slot=badge], span')].filter(e=>e.children.length===1&&e.querySelector('svg')&&e.textContent.trim()).map(e=>e.textContent.trim()), b: document.querySelector('#build-command').value, s: document.querySelector('#start-command').value, dp: document.querySelector('#dev-port').value, name: document.querySelector('#name').value, note: (document.body.innerText.match(/[^\n]*(auto-detected|Filled)[^\n]*/)||[])[0] }));
const f = p.locator('#folder-picker-input');
await f.fill(S + '/' + d1); await f.blur(); await p.waitForTimeout(1500); console.log('path1', JSON.stringify(await vals()));
await f.fill(S + '/' + d2); await f.blur(); await p.waitForTimeout(1500); console.log('path2', JSON.stringify(await vals()));
await app.shot('sweep-projects-create-pathchange-' + d2);
if (submit) { await p.locator('#name').fill('QA pathchange'); await p.getByRole('button', { name: /Create Proj/ }).click(); await p.waitForTimeout(3000); }
await app.done();
