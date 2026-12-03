// usage: node QA-271-form.mjs <scratch> <dir> <name> [submit] [build|-] [start|-] [port|-] [edit field=value...]
import { open } from './app.mjs';
const [S, dir, name, submit, build, start, port, ...edits] = process.argv.slice(2);
const app = await open('projects/create');
const p = app.page;
await p.waitForTimeout(3000);
await p.locator('#folder-picker-input').fill(S + '/' + dir);
await p.locator('#folder-picker-input').blur();
await p.waitForTimeout(1200);
const vals = async () => p.evaluate(() => { const t=document.body.innerText; return { chips: [...document.querySelectorAll('[class*=badge],[data-slot=badge]')].map(e=>e.textContent.trim()), b: document.querySelector('#build-command').value, s: document.querySelector('#start-command').value, dp: document.querySelector('#dev-port').value, note: (t.match(/[^\n]*(auto-detected|Filled|synced)[^\n]*/)||[])[0], hints: [...document.querySelectorAll('p')].map(e=>e.textContent.trim()).filter(x=>/past project/i.test(x)) }; });
console.log('after path', JSON.stringify(await vals()));
await app.shot('sweep-projects-create-' + name.replace(/\W+/g,'-').toLowerCase());
await p.locator('#name').fill(name);
if (build && build !== '-') await p.locator('#build-command').fill(build);
if (start && start !== '-') await p.locator('#start-command').fill(start);
if (port && port !== '-') await p.locator('#dev-port').fill(port);
if (submit === 'submit') { await p.getByRole('button', { name: /Create Proj/ }).click(); await p.waitForTimeout(3000); console.log('url', p.url()); console.log('errors body', (await p.locator('body').innerText()).match(/[^\n]*(Failed|error)[^\n]*/i)?.[0]); }
await app.done();
