// QA helper for the Redis run: open /database on the CDP instance, wait for the UI, screenshot.
//   CDP_PORT=9223 node .claude/qa/scripts/redis-look.mjs <shot-name>
import { open } from './app.mjs';
const app = await open('database');
await app.page.waitForTimeout(6000);
console.log('url', app.page.url());
console.log('body text:', (await app.page.locator('body').innerText()).slice(0, 600).replace(/\n+/g, ' | '));
console.log('shot', await app.shot(process.argv[2] ?? 'sweep-database-redis-sources'));
await app.done();
