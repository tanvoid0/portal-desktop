// QA-307/308 second pass helper: type lines straight into a tab's Terminal view (xterm) and print the screen after each.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-type-in-terminal-view.mjs "Terminal 2" <shot-name|-> "line 1" "line 2" ...
import { open } from './term-helpers.mjs';
const [title, shotName, ...lines] = process.argv.slice(2);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
await page.locator(`[aria-label="Tab: ${title}"]`).click(); await page.waitForTimeout(1500);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
await page.locator('.xterm:visible').first().click(); await page.waitForTimeout(500);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
for (const l of lines) {
  await page.keyboard.type(l, { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
}
console.log((await screen()).slice(-40).join('\n'));
if (shotName && shotName !== '-') console.log('shot', await app.shot(shotName));
await app.done();
