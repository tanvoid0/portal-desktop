// QA-318: after a tab's shell has exited, the input bar still accepts commands: History row stays pending, nothing on screen says the shell is gone, only a console error.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-318.mjs   (dev instance 2). Opens a PowerShell tab, runs `exit`, then types `echo after-exit`; closes the tab again.
import { open, rpc, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'PowerShell');
await ensurePanel(page, true);
await run(page, 'exit', 2500);
const before = app.errors.length;
await run(page, 'echo qa318-after-exit', 2500);
const toasts = await page.locator('[data-sonner-toast]').allInnerTexts();
const rows = (await rpc('load_command_history', { tabId: tab.id })).filter((r) => r.command.includes('qa318'));
console.log('rows', JSON.stringify(rows.map((r) => [r.command, r.exit_code, r.duration])));
console.log('console errors after typing:', JSON.stringify(app.errors.slice(before).map((e) => e.split('\n')[0])));
console.log('toasts visible:', JSON.stringify(toasts));
console.log('shot', await app.shot('QA-318-before-input-after-shell-exit'));
console.log(rows[0]?.exit_code == null && toasts.length === 0 ? 'BUG: row pending forever, no toast' : 'ok');
await closeTab(page, tab);
await app.done();
