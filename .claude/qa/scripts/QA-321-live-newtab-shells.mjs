// QA-321 live run, step A "New tab": one New tab per shell profile; its first command must complete, the terminal view must show the prompt at the top with no cursor-report text,
// and the create_terminal_process request must carry cursor_row 1 / cursor_col 1 (recorded by QA-321-live-capture-create.init.js). The tab is closed again.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-newtab-shells.mjs "PowerShell" "Git Bash" "Windows PowerShell" "Command Prompt"
import { readFileSync } from 'node:fs';
import { open, rpc, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const profiles = process.argv.slice(2).length ? process.argv.slice(2) : ['PowerShell', 'Git Bash', 'Windows PowerShell', 'Command Prompt'];
const app = await open('terminal'); const { page } = app;
await page.addInitScript(readFileSync(new URL('./QA-321-live-capture-create.init.js', import.meta.url), 'utf8'));
await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3500);
let bad = 0;
for (const profile of profiles) {
  const before = await page.evaluate(() => window.__qa321.creates.length);
  const tab = await newTab(page, profile);
  const creates = await page.evaluate((n) => window.__qa321.creates.slice(n).map((c) => c.body), before);
  const m = creates.map((b) => /"cursor_row":(\d+),"cursor_col":(\d+)/.exec(b)).filter(Boolean).map((x) => `${x[1]}/${x[2]}`);
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
  const rowsText = await page.locator('.xterm-rows:visible').first().evaluate((el) => [...el.children].map((r) => r.textContent.replace(/\u00a0/g, ' ').trimEnd())).catch(() => []);
  const firstIdx = rowsText.findIndex((r) => r.trim());
  const stray = rowsText.filter((r) => /\^\[\[|\d+;\d+R/.test(r));
  console.log(`[${profile}] (${tab.shell}) create row/col: ${m.join(',') || 'not sent'} | first non-empty row ${firstIdx}: ${JSON.stringify(rowsText[firstIdx] ?? '')} | stray: ${stray.length ? JSON.stringify(stray) : 'none'}`);
  console.log('  shot', await app.shot(`QA-321-after-newtab-${profile.replace(/\s+/g, '').toLowerCase()}`));
  await page.locator('[title^="Blocks"]:visible, [title="Block view"]:visible').first().click({ timeout: 3000 }).catch(() => {});
  await ensurePanel(page, true);
  const tag = `qa-321-${Date.now() % 1000000}`;
  await run(page, `echo ${tag}`, 1800); await page.waitForTimeout(1500);
  const mine = ((await rpc('load_command_history', { tabId: tab.id })) || []).filter((s) => s.command.includes(tag));
  const ok = mine.length === 1 && mine[0].exit_code === 0;
  if (!ok) bad++;
  console.log(`  first command: ${ok ? 'completed (exit 0)' : 'NOT COMPLETED rows=' + mine.length + ' exit=' + mine.map((s) => s.exit_code ?? 'null')}`);
  await closeTab(page, tab);
}
console.log(`${bad} of ${profiles.length} new tabs did not complete their first command`);
await app.done();
