// QA-260: truncation notices in the Redis value viewer are wrong or missing, and collections cannot be paged.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-260.mjs      (QA container, logical db 6, keys qa:r260:*)
import { openDb, selectDb, shotOf, setEditing } from './redis-ui.mjs';
import { cli, pipe } from './redis-fixture.mjs';

const members = Array.from({ length: 5000 }, (_, i) => `m${i}`);
pipe(6, [
  ['RPUSH', 'qa:r260:list-cell100k', 'small', 'x'.repeat(100000), 'tail'],
  ['SADD', 'qa:r260:set-5000', ...members],
  ['RPUSH', 'qa:r260:list-500', ...Array.from({ length: 500 }, (_, i) => `e${i}`)],
  ['XADD', 'qa:r260:stream', '1-1', 'f', 'v'], ['XADD', 'qa:r260:stream', '2-1', 'f', 'v2'],
  ['SET', 'qa:r260:str-2mib', 'q'.repeat(2 * 1024 * 1024 + 5)],
  ['RPUSH', 'qa:r260:list-short', 'a', 'b'],
]);
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await setEditing(page, 'portal-qa-redis', true);
await selectDb(page, 'portal-qa-redis', 6);
await page.waitForSelector('section button.font-mono');
const pat = page.getByPlaceholder(/^Pattern/);
await pat.fill('qa:r260:*'); await pat.press('Enter'); await page.waitForTimeout(800);
const right = page.locator('section .min-w-0.space-y-2').first();
for (const [key, what] of [
  ['qa:r260:list-cell100k', 'list of 3, middle element is 100000 bytes (cut at 64 KiB)'],
  ['qa:r260:set-5000', 'set of 5000'],
  ['qa:r260:list-500', 'list of 500'],
  ['qa:r260:stream', 'stream with 2 entries'],
  ['qa:r260:str-2mib', 'string of 2 MiB + 5 bytes'],
  ['qa:r260:list-short', 'list of 2, editing enabled'],
]) {
  await page.locator('section button.font-mono', { has: page.locator('span', { hasText: new RegExp(`^${key}$`) }) }).first().click();
  await page.waitForTimeout(700);
  const head = (await right.innerText()).split('\n').slice(0, 6).join(' ').replace(/\s+/g, ' ').slice(0, 110);
  const rows = await page.locator('section table tbody tr').count();
  const clipped = await page.evaluate(() => [...document.querySelectorAll('section table td')].some((c) => c.innerText.length === 65536));
  console.log(`${what}\n   header: ${head}\n   table rows: ${rows}; a cell is exactly 65536 chars (silently cut): ${clipped}; buttons: ${JSON.stringify(await right.locator('button').allInnerTexts())}`);
  if (key.endsWith('list-cell100k')) console.log('   shot', await shotOf(page, 'QA-260-before-showing-first-3-of-3-with-a-cut-cell'));
}
cli('-n', '6', 'del', 'qa:r260:list-cell100k', 'qa:r260:set-5000', 'qa:r260:list-500', 'qa:r260:stream', 'qa:r260:str-2mib', 'qa:r260:list-short');
await app.done();
