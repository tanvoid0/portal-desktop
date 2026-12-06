// QA-320 live run, step C "New tab": a new tab per shell profile, ping, Ctrl+C, the next command must run. The tab is closed again.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-320-live-newtab-ctrlc.mjs "PowerShell" "Windows PowerShell" ["Git Bash" ...]
import { open, newTab, closeTab } from './term-helpers.mjs';
const profiles = process.argv.slice(2).length ? process.argv.slice(2) : ['PowerShell', 'Windows PowerShell'];
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(4000);
await page.getByRole('combobox').first().click();
console.log('shell profiles offered:', JSON.stringify(await page.getByRole('option').allInnerTexts()));
await page.keyboard.press('Escape');
for (const profile of profiles) {
  const tab = await newTab(page, profile);
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
  const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
  await page.locator('.xterm:visible').first().click();
  await page.keyboard.type('ping -n 30 127.0.0.1', { delay: 10 }); await page.keyboard.press('Enter'); await page.waitForTimeout(2500);
  await page.keyboard.press('Control+C'); await page.waitForTimeout(2500);
  await page.keyboard.type('echo qa320-newtab-ok', { delay: 10 }); await page.keyboard.press('Enter'); await page.waitForTimeout(2000);
  const tail = (await screen()).slice(-5);
  const ok = tail.some((l) => l.trim() === 'qa320-newtab-ok');
  console.log(`[${profile}] (${tab.shell}) Ctrl+C ->`, ok ? 'INTERRUPTED (next command ran)' : 'NOT INTERRUPTED', '| tail:', tail.join(' | ').slice(0, 220));
  if (!ok || profile === profiles[0]) console.log('  shot', await app.shot(`QA-320-after-newtab-${profile.replace(/\s+/g, '').toLowerCase()}-ctrlc`));
  await closeTab(page, tab);
}
await app.done();
