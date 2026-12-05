// QA-280 verify: /ai/coder must stay up (no 500, no each_key_duplicate) for several seconds after load, and after two reloads.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-280-live.mjs
import { open } from './app.mjs';
const app = await open('ai/coder');
const { page } = app;
let bad = 0;
async function watch(label, ms = 9000) {
  for (let t = 0; t < ms; t += 1500) {
    await page.waitForTimeout(1500);
    const txt = (await page.locator('body').innerText()).slice(0, 4000);
    if (/500|Something went wrong|Internal Error/.test(txt)) { bad++; console.log(label, 'FAIL: error card at', t + 1500, 'ms'); return; }
  }
  const rows = await page.locator('main [data-workspace-row], main button').count();
  console.log(label, 'ok after', ms, 'ms; buttons on page:', rows);
}
await page.waitForSelector('main textarea', { timeout: 45000 }).catch(() => console.log('no textarea within 45 s'));
await watch('load');
await app.shot('QA-280-after-coder-page-up-after-load');
for (let i = 1; i <= 2; i++) {
  await page.reload();
  await page.waitForLoadState('load');
  await watch('reload ' + i);
}
await app.shot('QA-280-after-coder-page-up-after-reloads');
const dup = app.errors.filter((e) => /each_key_duplicate|Keyed each block/.test(e));
console.log('each_key_duplicate errors:', dup.length, dup[0] ?? '');
console.log(bad || dup.length ? 'FAIL' : 'PASS');
await app.done();
