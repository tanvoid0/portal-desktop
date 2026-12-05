// QA-314 probe 2: in a PowerShell Core (pwsh.exe) tab, send commands from the input bar, then read the Terminal view to see whether they ran at all.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-314-pwsh-tab-does-the-command-run.mjs   (dev instance 2). Opens a pwsh tab and closes it again.
import { open, rpc, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'PowerShell Core');
await ensurePanel(page, true);
await run(page, 'echo qa314-ran-1', 2500);
await run(page, '$PSVersionTable.PSVersion.ToString()', 2500);
const blocks = await page.locator('body').innerText();
console.log('blocks panel text includes output:', /qa314-ran-1/.test(blocks.split('Command History')[0]), '| version line:', (blocks.match(/\n7\.\d+\.\d+/) || ['none'])[0].trim());
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
const screen = await page.locator('.xterm-rows:visible').first().innerText().catch(() => '');
const lines = screen.split('\n').filter((l) => l.trim());
console.log('terminal view: lines', lines.length, '| distinct lines', JSON.stringify([...new Set(lines)].slice(0, 6)));
console.log('rows', JSON.stringify((await rpc('load_command_history', { tabId: tab.id })).map((r) => [r.command, r.exit_code, r.duration, (r.output || '').slice(0, 20)])));
console.log('shot', await app.shot('QA-314-before-pwsh-input-bar-commands-never-complete'));
await closeTab(page, tab);
await app.done();
