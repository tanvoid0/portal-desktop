// QA-321 live check: a "Command Prompt" tab (shell cmd.exe) showed a PowerShell prompt ("PS C:\Users\tanvo>") in the terminal view. Which process runs, what does the xterm show?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-cmd-tab.mjs [profile="Command Prompt"] [shotName]
import { open, rpc, newTab, closeTab } from './term-helpers.mjs';
import { allProcs, describeShell } from './QA-309-live-procs.mjs';
const profile = process.argv[2] ?? 'Command Prompt';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(3500);
const tab = await newTab(page, profile);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(2500);
const rows = await page.locator('.xterm-rows:visible').first().evaluate((el) => [...el.children].map((r) => r.textContent.replace(/\u00a0/g, ' ').trimEnd()));
console.log('tab', JSON.stringify(tab), 'xterm rows 0-3:', JSON.stringify(rows.slice(0, 4)));
const procs = ((await rpc('get_terminal_processes')) || []).filter((p) => p.tab_id === tab.id);
const os = allProcs();
for (const p of procs) console.log('process', p.id, 'command:', JSON.stringify(p.command), 'shell:', JSON.stringify(p.shell), '|', p.pid ? describeShell(p.pid, os) : 'no pid');
if (process.argv[3]) console.log('shot', await app.shot(process.argv[3]));
await closeTab(page, tab);
await app.done();
