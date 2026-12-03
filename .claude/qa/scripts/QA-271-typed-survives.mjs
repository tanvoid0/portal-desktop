// Prefill from path 1, type over the build command, change to another dir of the same stack: typed value must survive.
import { open } from './app.mjs';
const [S, d1, d2] = process.argv.slice(2);
const app = await open('projects/create'); const p = app.page;
await p.waitForTimeout(3000);
const vals = () => p.evaluate(() => ({ b: document.querySelector('#build-command').value, s: document.querySelector('#start-command').value, dp: document.querySelector('#dev-port').value }));
const f = p.locator('#folder-picker-input');
await f.fill(S + '/' + d1); await f.blur(); await p.waitForTimeout(1500); console.log('path1', JSON.stringify(await vals()));
await p.locator('#build-command').fill('my typed build');
await f.fill(S + '/' + d2); await f.blur(); await p.waitForTimeout(1500); console.log('path2', JSON.stringify(await vals()));
await app.done();
