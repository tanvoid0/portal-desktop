// QA-308 verification: Tab completion in a Git Bash tab in Terminal view. (QA-307-308-verify-gitbash-ergonomics.mjs checked `/c/Prog`, which is ambiguous by design: bash completes only the common prefix.)
//   CDP_PORT=9223 node .claude/qa/scripts/QA-308-verify-gitbash-tab-completion.mjs "Terminal 4"   (dev instance 2; the tab must be a Git Bash tab; it is left open)
import { open, tabsOf } from './term-helpers.mjs';
const title = process.argv[2];
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
const tab = (await tabsOf(page)).find((t) => t.title === title);
if (!tab || !/bash/i.test(tab.shell)) throw new Error('pass the title of a Git Bash tab');
await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
await page.locator('.xterm:visible').first().click(); await page.waitForTimeout(500);
const screen = async () => await page.locator('.xterm-rows:visible').first().innerText().catch(() => '');
await page.keyboard.type('cd /c/Users/tan', { delay: 15 }); await page.keyboard.press('Tab'); await page.waitForTimeout(1500);
const last = (await screen()).split('\n').filter((l) => l.trim()).slice(-1)[0];
console.log('line after Tab:', JSON.stringify(last));
console.log(/cd \/c\/Users\/tanvo\/\s*$/.test(last) ? 'ok   Tab completes /c/Users/tan to /c/Users/tanvo/' : 'FAIL Tab completion did not complete');
await page.keyboard.press('Control+C'); await page.waitForTimeout(800);
console.log('shot', await app.shot('QA-308-after-gitbash-tab-completion'));
await app.done();
