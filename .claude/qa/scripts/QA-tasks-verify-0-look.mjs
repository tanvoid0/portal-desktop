// Tasks verify 0: look at /tasks on instance 2 (CDP :9223): size, columns, counts, nav badge. Read-only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-0-look.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 }).catch((e) => console.log('main never appeared', e.message.split('\n')[0]));
await page.waitForTimeout(4000);
console.log('url', page.url());
console.log('viewport', JSON.stringify(await page.evaluate(() => ({ w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth }))));
console.log('body text', JSON.stringify((await page.locator('body').innerText()).slice(0, 600)));
const nav = await page.evaluate(() => [...document.querySelectorAll('a')].filter((a) => /^\s*tasks/i.test(a.innerText)).map((a) => ({ text: a.innerText.replace(/\s+/g, ' '), title: a.getAttribute('title'), href: a.getAttribute('href') })));
console.log(JSON.stringify(nav));
await app.done();
