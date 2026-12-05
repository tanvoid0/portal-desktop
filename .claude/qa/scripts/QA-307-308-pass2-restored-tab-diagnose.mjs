// QA-307/308 second pass: reload until a restored Git Bash tab's command stays pending, then inspect that shell in the Terminal view.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-restored-tab-diagnose.mjs "Terminal 2" [maxLoads=12]
import { open, rpc, tabsOf, run, ensurePanel, reload } from './term-helpers.mjs';
const title = process.argv[2]; const max = Number(process.argv[3] ?? 12);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = (await tabsOf(page)).find((t) => t.title === title);
let bad = 0;
for (let i = 1; i <= max; i++) {
  await reload(page, 3500);
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500);
  await ensurePanel(page, true);
  const tag = `qa-diag-${Date.now() % 1000000}`;
  await run(page, `echo ${tag}`, 1800); await page.waitForTimeout(1500);
  const mine = (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.includes(tag));
  const ok = mine.length === 1 && mine[0].exit_code === 0;
  console.log(`load ${i}: ${ok ? 'ok' : 'PENDING rows=' + mine.length}`);
  if (!ok) {
    bad++;
    await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
    await page.locator('.xterm:visible').first().click();
    const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
    console.log('--- screen as the user sees it ---\n' + (await screen()).slice(-12).join('\n'));
    for (const l of ['trap -p DEBUG', 'echo "PC=[$PROMPT_COMMAND]"', 'declare -F | grep -c portal', 'echo diag-$$ $BASHOPTS']) { await page.keyboard.type(l, { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1200); }
    console.log('--- after diagnostics ---\n' + (await screen()).slice(-14).join('\n'));
    console.log('shot', await app.shot('QA-307-pass2-before-gitbash-restored-tab-hooks-missing-diagnostics'));
    break;
  }
}
console.log(`bad=${bad}`);
await app.done();
