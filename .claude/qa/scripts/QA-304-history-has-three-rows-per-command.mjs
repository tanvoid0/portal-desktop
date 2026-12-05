// QA-304 (reopened): one command typed in the Terminal command bar appears several times in the History panel and in the stored rows.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-history-has-three-rows-per-command.mjs        (dev instance 2; rpc 18422)
// Also reports how many times the completion listener fires for ONE shell report (dev build only: imports the store module into the page).
import { open, rpc, tabsOf, run, ensurePanel, rows, count } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const [tab] = await tabsOf(page);
await ensurePanel(page, true);
await page.evaluate(async () => { const m = await import('/src/lib/domains/terminal/stores/commandBlockStore.ts'); window.__done = []; m.commandBlockStore.onCommandCompleted((d) => window.__done.push(d.command)); });
const cmd = `echo qa-304-once-${Date.now() % 100000}`;
await run(page, cmd, 3500);
const ui = count(await rows(page), cmd);
const stored = (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.trim() === cmd);
const fired = await page.evaluate(() => window.__done.length);
console.log(`typed once: ${cmd}`);
console.log(`History panel rows: ${ui} | stored rows: ${stored.length} (exit codes ${stored.map((s) => s.exit_code ?? 'null').join(',')}) | completion listener calls for that one command: ${fired}`);
const completed = stored.some((s) => s.exit_code != null);
console.log(!completed ? 'NOTE: no completion arrived in this page load (see QA-309): reload and rerun' : ui === 1 && stored.length === 1 ? 'ok: one row' : 'BUG: the command is listed more than once');
console.log('shot', await app.shot(!completed ? 'QA-304-after-history-no-completion-script' : ui > 1 ? 'QA-304-after-history-rows-repeated-script' : 'QA-304-after-history-one-row'));
await app.done();
