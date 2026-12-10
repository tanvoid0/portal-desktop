// Tasks verify 2: task counts on the nav badge, Overview and the Tasks rail. Read-only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-2-counts.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
const badge = async () => page.evaluate(() => { const a = [...document.querySelectorAll('a[href="/tasks"]')].find((x) => /Tasks/.test(x.innerText)); if (!a) return 'no nav link'; return JSON.stringify([...a.querySelectorAll('*')].map((e) => ({ t: e.innerText?.trim(), title: e.getAttribute('title'), cls: String(e.className).slice(0, 30) })).filter((x) => x.t)); });
for (let i = 0; i < 6; i++) { console.log(`t+${i * 2}s overview badge`, await badge()); await page.waitForTimeout(2000); }
console.log('overview text', JSON.stringify((await page.locator('main').innerText()).replace(/\n+/g, ' | ').slice(0, 900)));
console.log('shot', await app.shot('QA-291-after-overview-and-nav-badge'));
await app.done();
