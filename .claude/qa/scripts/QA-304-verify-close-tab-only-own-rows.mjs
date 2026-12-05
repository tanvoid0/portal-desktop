// QA-304 second pass: closing a tab with its close button deletes only that tab's stored rows; a reload deletes nothing.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-verify-close-tab-only-own-rows.mjs "Terminal 3" "Terminal 2"   (dev instance 2; closes the named non-first tabs in that order)
import { open, rpc, tabsOf, ensurePanel, reload, closeTab } from './term-helpers.mjs';
const titles = process.argv.slice(2); if (!titles.length) throw new Error('pass the titles of the tabs to close, e.g. "Terminal 3"');
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
const tabs = await tabsOf(page);
const counts = async () => Object.fromEntries(await Promise.all(tabs.map(async (t) => [t.title, (await rpc('load_command_history', { tabId: t.id })).length])));
let before = await counts(); console.log('stored rows per tab before:', JSON.stringify(before));
await reload(page, 4500);
const afterReload = await counts(); console.log('after a plain reload:', JSON.stringify(afterReload), JSON.stringify(afterReload) === JSON.stringify(before) ? 'ok: nothing deleted' : 'FAIL: reload changed stored rows');
let ok = JSON.stringify(afterReload) === JSON.stringify(before);
for (const title of titles) {
  const tab = tabs.find((t) => t.title === title); if (!tab) throw new Error(`no tab ${title}`);
  await closeTab(page, tab);
  const now = await counts();
  const emptied = now[title] === 0;
  const others = Object.entries(before).filter(([k]) => !titles.slice(0, titles.indexOf(title) + 1).includes(k)).every(([k, v]) => now[k] === v);
  console.log(`closed ${title}:`, JSON.stringify(now), emptied && others ? 'ok: only its rows are gone' : 'FAIL');
  ok = ok && emptied && others;
}
console.log(ok ? 'PASS' : 'FAIL');
await app.done();
