// QA-264: the Redis key list and the sidebar db counts never refresh (no Refresh control, 5 min react-query staleTime).
// (Ids 263 and 267 are skipped on the board: legacy GitHub-issue scripts QA-263.mjs / QA-267.mjs already use those names.)
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-264.mjs     (QA container, logical db 8, keys qa:r264:*)
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { cli } from './redis-fixture.mjs';

cli('-n', '8', 'set', 'qa:r264:first', 'v');
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
const keys = async () => (await page.locator('section button.font-mono').allInnerTexts()).map((s) => s.trim());
const side = async () => (await page.locator('aside').first().innerText()).match(/portal-qa-redis[\s\S]*?db8\s+(\d+)/)?.[1];
await selectDb(page, 'portal-qa-redis', 8);
await page.waitForSelector('section button.font-mono');
console.log('opened db8:', JSON.stringify(await keys()), 'sidebar count', await side());
cli('-n', '8', 'set', 'qa:r264:added-later', 'v');
console.log('server db8 size is now', cli('-n', '8', 'dbsize'));
const pat = page.getByPlaceholder(/^Pattern/);
await pat.press('Enter'); await page.waitForTimeout(800);
console.log('Enter on the same pattern  ->', JSON.stringify(await keys()), 'sidebar', await side());
await selectDb(page, 'portal-qa-redis', 9); await selectDb(page, 'portal-qa-redis', 8); await page.waitForTimeout(1000);
console.log('switch db9 -> db8          ->', JSON.stringify(await keys()), 'sidebar', await side());
await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForTimeout(800);
console.log('window focus               ->', JSON.stringify(await keys()), 'sidebar', await side());
console.log('refresh/reload controls in the pane:', await page.locator('section button', { hasText: /refresh|reload/i }).count(), '| toolbar buttons:', JSON.stringify(await page.locator('section .flex.flex-wrap.items-center.gap-2').first().locator('button').allInnerTexts()));
console.log('shot', await shotOf(page, 'QA-264-before-key-added-externally-not-shown-no-refresh'));
await pat.fill('qa:r264:*'); await pat.press('Enter'); await page.waitForTimeout(800);
console.log('only a changed pattern     ->', JSON.stringify(await keys()), '(different query key, so it scans again)');
cli('-n', '8', 'del', 'qa:r264:first', 'qa:r264:added-later');
await app.done();
