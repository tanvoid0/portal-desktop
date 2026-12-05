// QA-307/308 verification: Git Bash tab. Typed commands -> one History row each with real exit code, duration, output; counts match rpc after a reload.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-verify-gitbash-exit-codes-and-rows.mjs [new | "Terminal 2"]   (dev instance 2). `new` (default) opens a Git Bash tab and leaves it open; a title reuses that Git Bash tab.
//   `(exit 3)` is deliberately NOT here: bash's DEBUG trap does not fire for a subshell, see QA-312.
import { open, rpc, tabsOf, run, ensurePanel, rows, reload, crashed, newTab } from './term-helpers.mjs';
const which = process.argv[2] ?? 'new';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
let tab;
if (which === 'new') tab = await newTab(page, 'Git Bash');
else { tab = (await tabsOf(page)).find((t) => t.title === which); await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500); }
if (!tab || !/bash/i.test(tab.shell)) throw new Error(`not a Git Bash tab: ${JSON.stringify(tab)}`);
console.log('tab', JSON.stringify(tab));
await ensurePanel(page, true);
const tag = `qa307-${Date.now() % 100000}`;
const results = [];
const check = (label, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} ${extra}`); };
const cmds = [
  [`echo ${tag}-a`, 0], [`ls | grep x # ${tag}`, 0], [`true && false # ${tag}`, 1], [`sleep 3 # ${tag}`, 0],
  [`false # ${tag}`, 1], [`true # ${tag}`, 0], [`bash -c 'exit 3' # ${tag}`, 3], [`ls /qa-307-nonexistent 2>/dev/null # ${tag}`, 2], [`true | false # ${tag}`, 1],
];
for (const [c] of cmds) await run(page, c, c.startsWith('sleep') ? 5000 : 2400);
await page.waitForTimeout(2500);
const stored = async () => (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.includes(tag));
let st = await stored();
console.log('stored (newest first):', JSON.stringify(st.map((s) => [s.command.replace(` # ${tag}`, ''), s.exit_code, s.duration, (s.output || '').trim().replace(/\s+/g, ' ').slice(0, 24)])));
for (const [c, ec] of cmds) {
  const s = st.filter((x) => x.command === c);
  check(`"${c.replace(` # ${tag}`, '')}": 1 stored row, exit ${ec}, duration set`, s.length === 1 && s[0].exit_code === ec && s[0].duration != null, JSON.stringify(s.map((x) => [x.exit_code, x.duration])));
}
check('echo row has its output', st.find((x) => x.command === `echo ${tag}-a`)?.output?.includes(`${tag}-a`));
check('ls | grep x row has the grep output', (st.find((x) => x.command.startsWith('ls | grep'))?.output ?? '').includes('g_privs'));
check('sleep 3 row duration >= 2.5 s', (st.find((x) => x.command.startsWith('sleep'))?.duration ?? 0) >= 2500, String(st.find((x) => x.command.startsWith('sleep'))?.duration));
const ui = (await rows(page)).filter((r) => r.text.includes(tag));
console.log('UI rows:', ui.map((r) => r.text.slice(0, 70)).join(' | '));
check(`UI shows ${cmds.length} rows, no hourglass`, ui.length === cmds.length && !ui.some((r) => r.text.includes('⏳')));
console.log('shot', await app.shot('QA-307-after-gitbash-exit-codes-history'));
await reload(page, 5000);
await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1800);
await ensurePanel(page, true);
const ui2 = (await rows(page)).filter((r) => r.text.includes(tag)); st = await stored();
check(`after reload: UI ${ui2.length} rows == rpc ${st.length} == ${cmds.length}, none pending`, ui2.length === st.length && st.length === cmds.length && st.every((s) => s.exit_code != null));
check('page not crashed, no console errors', !(await crashed(page)) && app.errors.length === 0, JSON.stringify(app.errors.map((e) => e.split('\n')[0]).slice(0, 3)));
console.log(results.every(Boolean) ? 'PASS' : 'FAIL (see above)');
await app.done();
