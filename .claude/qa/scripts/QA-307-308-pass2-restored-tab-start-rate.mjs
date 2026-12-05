// QA-307/308 second pass: a tab that exists when the page loads (restored, new shell): does its first command complete? N page loads, any shell.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-restored-tab-start-rate.mjs "Terminal 2" [loads=10] [activeOnlyFirst=0]
// Counts a load as bad when the tab's two typed commands stay pending (exit_code null) -- for Git Bash the shell is then blank, see the pass-2 notes in QA-308.
import { open, rpc, tabsOf, run, ensurePanel, reload } from './term-helpers.mjs';
const title = process.argv[2]; const loads = Number(process.argv[3] ?? 10);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = (await tabsOf(page)).find((t) => t.title === title);
if (!tab) throw new Error('no such tab');
console.log('tab', JSON.stringify(tab), 'tabs', JSON.stringify((await tabsOf(page)).map((t) => t.title + ':' + t.shell)));
let bad = 0;
for (let i = 1; i <= loads; i++) {
  await reload(page, 3500);
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500);
  await ensurePanel(page, true);
  const tag = `qa-rs-${Date.now() % 1000000}`;
  for (const c of [`echo ${tag}-a`, `echo ${tag}-b`]) await run(page, c, 1800);
  await page.waitForTimeout(2500);
  const mine = (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.includes(tag));
  const ok = mine.length === 2 && mine.every((s) => s.exit_code === 0);
  if (!ok) bad++;
  console.log(`load ${i}: ${ok ? 'ok' : 'NOT COMPLETED rows=' + mine.length + ' exit=' + mine.map((s) => s.exit_code ?? 'null').join(',')}`);
}
console.log(`${bad} of ${loads} page loads: the restored "${title}" tab did not complete its commands`);
await app.done();
