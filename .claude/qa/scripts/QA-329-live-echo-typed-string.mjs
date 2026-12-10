// QA-329 live: type a 9-char string (15 ms/key) at a fresh prompt right after the tab opens; time until all of it is echoed.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-329-live-echo-typed-string.mjs "PowerShell Core" [runs]
import { open, newTab, closeTab } from './term-helpers.mjs';
const [shell, runs = '3'] = process.argv.slice(2);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
for (let r = 0; r < Number(runs); r++) {
  const tab = await newTab(page, shell);
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
  await page.waitForTimeout(2000);
  await page.locator('.xterm:visible').first().click();
  await page.waitForTimeout(500);
  const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).replace(/ /g, ' ');
  await page.keyboard.type('qa329echo', { delay: 15 });
  const t0 = Date.now(); let ms = null;
  while (Date.now() - t0 < 3000) { if ((await screen()).includes('qa329echo')) { ms = Date.now() - t0; break; } await page.waitForTimeout(10); }
  console.log(shell, 'run', r + 1, 'ms from last key until fully echoed:', ms);
  await closeTab(page, tab);
}
await app.done();
