// QA-261: a hash/list whose cells are large (but under the 8 MiB budget) renders every cell in full - millions of px of text.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-261.mjs      (QA container, logical db 6, key qa:r261:hash)
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { cli, pipe } from './redis-fixture.mjs';

pipe(6, [['HSET', 'qa:r261:hash', ...Array.from({ length: 120 }, (_, i) => [`field${i}`, `${i}:` + 'w'.repeat(60000)]).flat()]]);
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await selectDb(page, 'portal-qa-redis', 6);
await page.waitForSelector('section button.font-mono');
const t0 = Date.now();
await page.locator('section button.font-mono', { hasText: 'qa:r261:hash' }).first().click();
await page.waitForSelector('section table', { timeout: 60000 });
const ms = Date.now() - t0;
const d = await page.evaluate(() => ({
  rows: document.querySelectorAll('section table tbody tr').length,
  chars: document.querySelector('section table').innerText.length,
  tallestScroller: Math.max(...[...document.querySelectorAll('*')].map((e) => (getComputedStyle(e).overflowY === 'auto' ? e.scrollHeight : 0))),
  firstRowHeight: Math.round(document.querySelector('section table tbody tr').getBoundingClientRect().height),
}));
console.log(`120 fields x 60 KB (7.2 MB): table rendered after ${ms} ms; ${JSON.stringify(d)}`);
console.log(d.tallestScroller > 100000 ? 'BUG: the main pane is ' + d.tallestScroller + ' px tall - row 2 starts ' + d.firstRowHeight + ' px below row 1' : 'ok');
console.log('shot', await shotOf(page, 'QA-261-before-60kb-cells-render-as-endless-wall'));
cli('-n', '6', 'del', 'qa:r261:hash');
await app.done();
