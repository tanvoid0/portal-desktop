// QA-308: in a Git Bash tab (Windows) the shell integration is never injected: blocks spin forever and History rows stay pending.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-308-gitbash-blocks-spin-forever.mjs   (dev instance 2). Opens a Git Bash tab, closes it again (its stored rows go with it).
import { open, rpc, run, ensurePanel, rows, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'Git Bash');
console.log('tab', tab.title, tab.shell);
await ensurePanel(page, true);
for (const c of ['echo qa-308-a', 'ls | grep x']) await run(page, c, 3000);
await page.waitForTimeout(4000);
const r = await rows(page);
const spinners = await page.locator('[class*=animate-spin], svg.animate-spin').count();
const st = await rpc('load_command_history', { tabId: tab.id });
console.log('History rows:', r.map((x) => x.text.slice(0, 40)).join(' | '));
console.log('pending (hourglass) rows:', r.filter((x) => x.text.includes('⏳')).length, 'of', r.length, '| stored rows without exit code:', st.filter((s) => s.exit_code == null).length, 'of', st.length, '| spinners on screen:', spinners);
console.log(r.length && r.every((x) => x.text.includes('⏳')) ? 'BUG: every Git Bash command stays pending: no output, exit code or duration in History, blocks spin forever' : 'ok');
console.log('shot', await app.shot('QA-308-after-gitbash-history-completed'));
await closeTab(page, tab);
await app.done();
