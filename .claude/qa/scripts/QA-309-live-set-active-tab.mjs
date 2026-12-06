// QA-309 live helper: make a tab (by title) the active one so the next app start restores it as the first terminal. CDP_PORT=9223 node ... "Terminal 2"
import { open, tabsOf } from './term-helpers.mjs';
const app = await open('terminal'); const { page } = app;
await page.waitForTimeout(3500);
const t = (await tabsOf(page)).find((x) => x.title === process.argv[2]);
if (!t) throw new Error('no tab ' + process.argv[2]);
await page.locator(`[aria-label="Tab: ${t.title}"]`).click(); await page.waitForTimeout(2500);
console.log('tabs', JSON.stringify((await tabsOf(page)).map((x) => x.title)), 'active', await page.evaluate(() => JSON.parse(localStorage.getItem('portal-terminal-state')).activeTabId), '->', t.id);
await app.done();
