// QA-308 verification: a Git Bash tab that already exists when the page loads (restored tab, new shell) still gets the hooks: its commands complete once with exit code/duration/output. N reloads.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-308-verify-gitbash-after-reload.mjs "Terminal 3" [loads=6]   (dev instance 2; the tab must be a Git Bash tab)
import { open, rpc, tabsOf, run, ensurePanel, reload } from './term-helpers.mjs';
const title = process.argv[2]; const loads = Number(process.argv[3] ?? 6);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = (await tabsOf(page)).find((t) => t.title === title);
if (!tab || !/bash/i.test(tab.shell)) throw new Error('pass the title of a Git Bash tab');
let bad = 0;
for (let i = 1; i <= loads; i++) {
  await reload(page, 3500);
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500);
  await ensurePanel(page, true);
  const tag = `qa308-rl-${Date.now() % 1000000}`;
  for (const c of [`echo ${tag}-a`, `echo ${tag}-b | cat`]) await run(page, c, 1800);
  await page.waitForTimeout(2500);
  const mine = (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.includes(tag));
  const ok = mine.length === 2 && mine.every((s) => s.exit_code === 0 && s.duration != null && (s.output || '').includes(tag));
  if (!ok) { bad++; console.log(`load ${i}: BUG rows ${mine.length}, exit codes ${mine.map((s) => s.exit_code ?? 'null').join(',')}`, await app.shot('QA-308-after-gitbash-restored-tab-no-integration')); }
  else console.log(`load ${i}: ok (2 rows, completed with output)`);
}
console.log(`${bad} of ${loads} page loads had a restored Git Bash tab whose commands did not complete`);
await app.done();
