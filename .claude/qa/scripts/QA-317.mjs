// QA-317: the "WSL", "Ubuntu" and "Command Prompt" profiles open Windows PowerShell, not WSL / cmd. Each tab shows a `PS C:\...>` prompt.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-317.mjs   (dev instance 2). Opens one tab per profile, reads the Terminal view, asks the shell for its own name, closes the tab.
import { open, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
let bad = 0;
for (const profile of ['Command Prompt', 'WSL', 'Ubuntu']) {
  const tab = await newTab(page, profile);
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
  await page.locator('.xterm:visible').first().click();
  await page.keyboard.type('$PSVersionTable.PSEdition', { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
  const screen = (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
  const isPs = screen.some((l) => l.startsWith('PS ') && l.includes(':\\')) && screen.some((l) => l.trim() === 'Desktop');
  if (isPs) bad++;
  console.log(`${profile}: tab.shell=${tab.shell}; screen: ${JSON.stringify(screen.slice(-3))} -> ${isPs ? 'IT IS WINDOWS POWERSHELL' : 'not PowerShell'}`);
  if (profile === 'WSL') console.log('shot', await app.shot('QA-317-before-wsl-profile-opens-powershell'));
  await closeTab(page, tab);
}
console.log(bad ? `BUG: ${bad} of 3 profiles gave PowerShell` : 'OK');
await app.done();
