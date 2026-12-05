// QA-314 probe: what a PowerShell Core (pwsh.exe) tab shows in Terminal view and whether it runs the OSC 133 hook script.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-314-pwsh-tab-terminal-view.mjs   (dev instance 2). Opens a pwsh tab and closes it again.
import { open, rpc, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'PowerShell Core');
await ensurePanel(page, true);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
await page.locator('.xterm:visible').first().click(); await page.waitForTimeout(400);
const type = async (s) => { await page.keyboard.type(s, { delay: 15 }); await page.keyboard.press('Enter'); await page.waitForTimeout(2000); };
await type('echo qa314-hello');
await type('$PSVersionTable.PSVersion.ToString()');
await type('(Get-Command PSConsoleHostReadLine).CommandType');
await type('(Get-Command prompt).Definition.Length');
await type('$PROFILE');
const screen = await page.locator('.xterm-rows:visible').first().innerText().catch(() => '');
console.log(screen.split('\n').filter((l) => l.trim()).join('\n'));
console.log('rows', JSON.stringify((await rpc('load_command_history', { tabId: tab.id })).map((r) => [r.command, r.exit_code])));
console.log('shot', await app.shot('QA-314-before-pwsh-tab-terminal-view'));
await closeTab(page, tab);
await app.done();
