// QA-312: in a Git Bash tab a command bash's DEBUG trap does not fire for (a `( ... )` subshell, a function definition) reports an end with no start;
// its History row stays pending and a later pipeline / `&&` command (reported under another text) completes that row instead of its own.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-312-gitbash-subshell-command-shifts-history.mjs   (dev instance 2). Opens a Git Bash tab and closes it again.
import { open, rpc, run, ensurePanel, rows, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'Git Bash');
await ensurePanel(page, true);
const cmds = ['(exit 3)', 'echo qa312-after-1', 'ls | grep x', 'false'];
const want = [3, 0, 0, 1];
for (const c of cmds) await run(page, c, 2500);
await page.waitForTimeout(3000);
const st = (await rpc('load_command_history', { tabId: tab.id })).reverse();
for (const s of st) console.log(`typed ${JSON.stringify(s.command)} -> exit ${s.exit_code ?? 'PENDING'} dur ${s.duration} output ${JSON.stringify((s.output || '').trim().slice(0, 30))}`);
const wrong = st.filter((s, i) => s.exit_code !== want[i]);
console.log(wrong.length ? `BUG: ${wrong.length} of ${st.length} History rows hold a wrong or missing exit code (expected ${want.join(',')})` : 'ok');
const r = await rows(page);
console.log('UI rows:', r.map((x) => x.text.slice(0, 60)).join(' | '));
console.log('shot', await app.shot('QA-312-before-gitbash-subshell-shifts-history'));
await closeTab(page, tab);
await app.done();
