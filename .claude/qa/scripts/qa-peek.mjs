// qa-peek: open a route, wait N ms, print visible headings/buttons, optional screenshot name.
//   CDP_PORT=9223 node .claude/qa/scripts/qa-peek.mjs projects/278 [waitMs] [shotName]
import { open } from './app.mjs';
const [route, wait = '4000', name] = process.argv.slice(2);
const app = await open(route);
await app.page.waitForTimeout(Number(wait));
console.log('url', app.page.url());
console.log((await app.page.locator('body').innerText()).slice(0, 1500));
if (name) console.log('shot', await app.shot(name));
await app.done();
