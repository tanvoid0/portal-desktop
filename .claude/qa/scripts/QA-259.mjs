// QA-259: keys whose name is not valid UTF-8 are dropped from the Redis key list while the sidebar count includes them.
//
//   CDP_PORT=9223 node .claude/qa/scripts/QA-259.mjs      (QA container, logical db 7, keys qa:r259:* and one binary-named key)
import { openDb, selectDb, shotOf } from './redis-ui.mjs';
import { cli, pipe } from './redis-fixture.mjs';

const binKey = Buffer.from([0xff, 0xfe, 0x72, 0x32, 0x35, 0x39]); // not UTF-8
pipe(7, [['SET', 'qa:r259:a', '1'], ['SET', 'qa:r259:b', '2'], ['SET', binKey, 'binary-named key']]);
const server = Number(cli('-n', '7', 'dbsize'));
const app = await openDb({ width: 1280, height: 800 });
const { page } = app;
await selectDb(page, 'portal-qa-redis', 7);
await page.waitForSelector('section button.font-mono');
const listed = await page.locator('section button.font-mono').count();
const side = (await page.locator('aside').first().innerText()).match(/portal-qa-redis[\s\S]*?db7\s+(\d+)/)?.[1];
console.log(`server dbsize ${server} | sidebar count ${side} | key rows listed ${listed} | any notice about hidden keys: ${/hidden|skipped|binary/i.test(await page.locator('section').innerText())}`);
console.log(listed < server ? 'BUG: a key exists that the pane neither lists nor mentions' : 'ok');
console.log('shot', await shotOf(page, 'QA-259-before-sidebar-counts-3-keys-pane-lists-2'));
pipe(7, [['DEL', 'qa:r259:a'], ['DEL', 'qa:r259:b'], ['DEL', binKey]]);
await app.done();
