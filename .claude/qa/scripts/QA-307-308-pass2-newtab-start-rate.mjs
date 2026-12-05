// QA-307/308 second pass: does a Git Bash tab opened with "New tab" start (prompt, hooks) every time? N new tabs, each runs `echo` and is closed again.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-newtab-start-rate.mjs [n=8] [profile="Git Bash"]
import { open, rpc, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const n = Number(process.argv[2] ?? 8); const profile = process.argv[3] ?? 'Git Bash';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
let bad = 0;
for (let i = 1; i <= n; i++) {
  const tab = await newTab(page, profile);
  await ensurePanel(page, true);
  const tag = `qa-nt-${Date.now() % 1000000}`;
  await run(page, `echo ${tag}`, 1800); await page.waitForTimeout(1500);
  const mine = (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.includes(tag));
  const ok = mine.length === 1 && mine[0].exit_code === 0;
  if (!ok) bad++;
  console.log(`tab ${i} (${tab.shell}): ${ok ? 'ok' : 'NOT COMPLETED rows=' + mine.length}`);
  await closeTab(page, tab);
}
console.log(`${bad} of ${n} new ${profile} tabs did not complete their first command`);
await app.done();
