// QA-258: the Redis pane never shows which key is open, and key names with zero-width / bidi / control characters,
// or very long names, are indistinguishable or cut with no way to read them.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-258.mjs      (QA container, logical db 6, keys qa:r258:*)
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { cli, pipe } from './redis-fixture.mjs';

pipe(6, [
  ['SET', 'qa:r258:k', 'value of the plain key'],
  ['SET', 'qa:r258:k​', 'value of the key with a zero-width space'],
  ['SET', 'qa:r258:k\n‮', 'value of the key with a newline and an RTL override'],
  ['SET', 'qa:r258:long:' + 'k'.repeat(4000), 'value of the 4000-char key'],
]);
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await selectDb(page, 'portal-qa-redis', 6);
await page.waitForSelector('section button.font-mono');
const pat = page.getByPlaceholder(/^Pattern/);
await pat.fill('qa:r258:*'); await pat.press('Enter'); await page.waitForTimeout(800);
const rows = page.locator('section button.font-mono');
const shown = (await rows.allInnerTexts()).map((s) => s.replace(/\s+/g, ' ').trim());
console.log('rows as displayed:', JSON.stringify(shown.map((s) => s.slice(0, 40))));
const visual = shown.map((s) => s.replace(/[​‮]/g, ''));
console.log('rows that look identical on screen:', visual.length - new Set(visual.map((s) => s.slice(0, 40))).size > 0 ? 'YES (qa:r258:k appears more than once)' : 'no');
const right = page.locator('section .min-w-0.space-y-2').first();
for (let i = 0; i < (await rows.count()); i++) {
  await rows.nth(i).click(); await page.waitForTimeout(500);
  const v = await page.locator('section textarea').first().inputValue();
  const panel = (await right.innerText()).replace(/\n+/g, ' | ');
  console.log(`row ${i}: value="${v.slice(0, 30)}"  title attr=${JSON.stringify(await rows.nth(i).getAttribute('title'))}  panel mentions the key name: ${/qa:r258/.test(panel)}`);
}
console.log('shot', await shotOf(page, 'QA-258-before-identical-rows-and-no-key-name-in-panel'));
cli('-n', '6', 'del', 'qa:r258:k', 'qa:r258:k​', 'qa:r258:k\n‮', 'qa:r258:long:' + 'k'.repeat(4000));
await app.done();
