// QA-307/308 second pass helper: open a tab with the given profile and leave it open (close with closeTab afterwards). Prints the tab; screenshot of the terminal view if a shot name is given.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-open-profile-tab.mjs "WSL" [shot-name]
import { open, newTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, process.argv[2]);
console.log('tab', JSON.stringify(tab));
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
console.log((await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim()).slice(-8).join('\n'));
if (process.argv[3]) console.log('shot', await app.shot(process.argv[3]));
await app.done();
