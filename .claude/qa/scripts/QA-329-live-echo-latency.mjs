// QA-329 live: latency from a key press to its echo in the Terminal view, at a fresh prompt and right after a 60-line burst.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-329-live-echo-latency.mjs "Git Bash"|"PowerShell Core"|"Windows PowerShell"
import { open, newTab, closeTab } from './term-helpers.mjs';
const [shell] = process.argv.slice(2);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
const tab = await newTab(page, shell);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
await page.waitForTimeout(2000);
await page.locator('.xterm:visible').first().click();
await page.waitForTimeout(500);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).replace(/ /g, ' ');
async function echoMs(ch, label) {
  const t0 = Date.now();
  await page.keyboard.press(ch);
  while (Date.now() - t0 < 3000) {
    if ((await screen()).split('\n').some((l) => /(\$|>)\s*q+\s*$/.test(l.trimEnd()) || l.trimEnd().endsWith('q'))) return Date.now() - t0;
    await page.waitForTimeout(10);
  }
  return null;
}
const results = [];
for (let i = 0; i < 5; i++) {
  results.push(await echoMs('q', 'fresh'));
  await page.keyboard.press('Control+C');
  await page.waitForTimeout(800);
}
console.log(shell, 'echo ms at fresh prompt (5 tries):', JSON.stringify(results));
// right after a burst
const cmd = shell === 'Git Bash' ? 'for i in $(seq 1 60); do echo line $i padding-padding-padding-padding; done' : '1..60 | % { "line $_ padding-padding-padding-padding" }';
await page.keyboard.type(cmd, { delay: 3 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2000);
const after = [];
for (let i = 0; i < 3; i++) { after.push(await echoMs('q', 'after')); await page.keyboard.press('Control+C'); await page.waitForTimeout(800); }
console.log(shell, 'echo ms after a 60-line burst (3 tries):', JSON.stringify(after));
await closeTab(page, tab);
await app.done();
