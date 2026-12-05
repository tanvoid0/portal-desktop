// QA-313 probe: what does the Git Bash `exit` History row and Blocks entry look like after the shell exits.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-313-gitbash-exit-row-output.mjs "Terminal 4"   (dev instance 2; the named Git Bash tab's shell is ended; the script does NOT close the tab)
import { open, rpc, tabsOf } from './term-helpers.mjs';
const title = process.argv[2];
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
const tab = (await tabsOf(page)).find((t) => t.title === title);
await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
await page.locator('.xterm:visible').first().click(); await page.waitForTimeout(400);
await page.keyboard.press('Control+C'); await page.waitForTimeout(500);
await page.keyboard.type('exit', { delay: 15 }); await page.keyboard.press('Enter'); await page.waitForTimeout(4000);
const st = await rpc('load_command_history', { tabId: tab.id });
console.log('stored:', JSON.stringify(st.map((r) => [r.command, r.exit_code, r.duration, r.output])));
const spinners = await page.locator('[class*=animate-spin]:visible').count();
console.log('spinning blocks visible after the shell exited:', spinners);
console.log('shot', await app.shot('QA-313-before-gitbash-exit-block-spins-and-stray-backslash'));
await app.done();
