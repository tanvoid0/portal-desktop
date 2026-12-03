// With intensity Light: create a project; count "Learning is off" toasts in the page and report the text.
import { open } from './app.mjs';
const S = process.argv[2], dir = process.argv[3] ?? 'QA-proj-E10';
const app = await open('projects/create'); const p = app.page;
await p.waitForTimeout(3000);
await p.locator('#folder-picker-input').fill(S + '/' + dir); await p.locator('#folder-picker-input').blur();
await p.waitForTimeout(1200);
await p.locator('#name').fill('QA ' + dir + ' light'); await p.locator('#build-command').fill('pnpm run light-v4');
await p.getByRole('button', { name: /Create Proj/ }).click();
let max = 0, text = '', shot = false;
for (let i = 0; i < 24; i++) {
  await p.waitForTimeout(250);
  const r = await p.evaluate(() => { const b = document.body.innerText; const n = (b.match(/Learning is off for project setups/g) || []).length; const i = b.indexOf('Learning is off'); return { n, t: i >= 0 ? b.slice(i, i + 330).replace(/\n+/g, ' | ') : '' }; });
  max = Math.max(max, r.n); if (r.t) text = r.t;
  if (r.n && !shot) { shot = true; await app.shot('QA-273-after-light-toast'); }
}
console.log('url', p.url(), '| max toasts with the title:', max); console.log(text);
await app.done();
