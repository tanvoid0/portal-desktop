// Tasks verify 1: board layout at 1280x800 and 1024x600, nav badge. Read-only.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-tasks-verify-1-board.mjs
process.env.CDP_PORT ??= '9223';
process.env.CDP_TIMEOUT ??= '30000';
const { open } = await import('./app.mjs');
const app = await open('tasks?view=kanban');
const { page } = app;
await page.locator('main').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(4000);
const dims = () => page.evaluate(() => ({ w: innerWidth, h: innerHeight, docScrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth }));
console.log('1280 dims', JSON.stringify(await dims()));
const cols = async () => page.evaluate(() => {
  const heads = [...document.querySelectorAll('main *')].filter((e) => /^(To Do|In Progress|Completed|Done|Cancelled)$/.test((e.firstChild?.nodeType === 3 ? e.firstChild.textContent : '').trim()));
  return heads.map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim().slice(0, 30), x: Math.round(r.x), r: Math.round(r.right), y: Math.round(r.y) }; });
});
console.log('1280 headings', JSON.stringify(await cols()));
// any horizontally scrollable ancestor in main?
const scrollers = () => page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => e.scrollWidth > e.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(e).overflowX)).map((e) => ({ tag: e.tagName, cls: String(e.className).slice(0, 80), sw: e.scrollWidth, cw: e.clientWidth })));
console.log('1280 h-scrollers', JSON.stringify(await scrollers()));
console.log('shot', await app.shot('QA-227-after-board-three-columns-1280'));
await page.setViewportSize({ width: 1024, height: 600 });
await page.waitForTimeout(1200);
console.log('1024 dims', JSON.stringify(await dims()));
console.log('1024 headings', JSON.stringify(await cols()));
console.log('1024 h-scrollers', JSON.stringify(await scrollers()));
await page.screenshot({ path: new URL('../shots/QA-227-after-board-1024-sideways-by-design.png', import.meta.url).pathname.replace(/^\//, '') });
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForTimeout(800);
await app.done();
