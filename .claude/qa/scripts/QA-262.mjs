// QA-262: on a big db a pattern whose first SCAN window has no match shows "No keys." (plus a Load more button) although
// matching keys exist; nothing says the scan is partial.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-262.mjs     (QA container; seeds db2 with 1,000,000 keys qa:mass:N if it is not there)
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { cli, pipe } from './redis-fixture.mjs';

if (Number(cli('-n', '2', 'dbsize')) < 500000) {
  for (let from = 1; from <= 1000000; from += 100000)
    pipe(2, Array.from({ length: 100000 }, (_, i) => ['SET', `qa:mass:${from + i}`, `v${from + i}`]));
}
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await selectDb(page, 'portal-qa-redis', 2);
await page.waitForSelector('section button.font-mono');
const pat = page.getByPlaceholder(/^Pattern/);
await pat.fill('qa:mass:777777'); await pat.press('Enter'); await page.waitForTimeout(900);
const list = page.locator('section .max-h-\\[calc\\(100vh-18rem\\)\\]').first();
const loadMore = page.locator('section button', { hasText: 'Load more' });
console.log('exact key qa:mass:777777 exists on the server:', cli('-n', '2', 'exists', 'qa:mass:777777') === '1');
console.log('list says:', JSON.stringify((await list.innerText()).replace(/\n+/g, ' ')), '| Load more visible:', await loadMore.isVisible());
console.log('shot', await shotOf(page, 'QA-262-before-no-keys-yet-load-more-and-key-exists'));
let clicks = 0;
while (!(await page.locator('section button.font-mono').count()) && clicks < 300) { await loadMore.click(); clicks++; await page.waitForTimeout(100); }
console.log(`the key appeared after ${clicks} Load more click(s); until then the list read "No keys."`);
await app.done();
