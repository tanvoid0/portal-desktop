// Tasks verify 11 (QA-225 / QA-291): click a board card (fixture B) and see where it goes; compare rail/badge counts; Archive page. Instance 2.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-11-rail-and-counts.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
const vshot = (name) => page.screenshot({ path: new URL(`../shots/${name}.png`, import.meta.url).pathname.replace(/^\//, '') });
await page.locator('main').first().waitFor({ timeout: 60000 });
for (let i = 0; i < 20; i++) { if (await page.evaluate(() => [...document.querySelectorAll('a[href="/tasks"] *')].some((e) => /^\d+$/.test(e.textContent.trim()) && e.children.length === 0))) break; await page.waitForTimeout(1000); }
const counts = () => page.evaluate(() => {
  const badge = [...document.querySelectorAll('a[href="/tasks"] *')].find((e) => /^\d+$/.test(e.textContent.trim()) && e.children.length === 0);
  const rail = (name) => { const el = [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && e.textContent.trim() === name); return el?.parentElement?.innerText.replace(/\s+/g, ' '); };
  return { navBadge: badge?.textContent.trim(), navTitle: badge?.getAttribute('title') || badge?.parentElement?.getAttribute('title'), allProjects: rail('All projects'), archive: rail('Archive') };
});
console.log('counts:', JSON.stringify(await counts()));
await page.waitForTimeout(300);
// click fixture B card
await page.locator('main').getByText('QA verify B', { exact: true }).first().click();
await page.waitForTimeout(1500);
console.log('after clicking a card ->', page.url());
console.log('page has Edit Task buttons:', await page.getByRole('button', { name: /Edit Task/ }).count(), '| Edit buttons:', await page.getByRole('button', { name: /^Edit$/ }).count());
await vshot('QA-225-after-click-card-opens-detail');
// archive page
await page.goto(new URL('/tasks?project=archive', page.url()).href).catch(() => {});
await app.done();
