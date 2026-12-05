// QA-304 second pass: one typed command = ONE History row (PowerShell, a second PowerShell tab, Command Prompt), in order, and the counts match rpc after a reload.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-verify-one-row-per-command-all-shells.mjs   (dev instance 2; leaves the extra tabs open: run QA-304-verify-close-tab-only-own-rows.mjs 'Terminal N' ... next, it closes them)
import { open, rpc, tabsOf, run, ensurePanel, rows, newTab, reload, crashed } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tag = `qa304v${Date.now() % 100000}`;
const results = [];
const check = (label, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} ${extra}`); };
const mine = (list) => list.filter((r) => (r.cmd ?? r.command ?? '').includes(tag));
const stored = async (id) => mine((await rpc('load_command_history', { tabId: id })));
async function drive(label, tab, cmds, prior = []) {
  const all = [...prior, ...cmds];
  await ensurePanel(page, true);
  for (const c of cmds) await run(page, c, 2200);
  await page.waitForTimeout(2500);
  const ui = mine(await rows(page)); const st = await stored(tab.id);
  const order = ui.map((r) => r.cmd);
  check(`${label}: ${cmds.length} new commands -> ${ui.length} UI rows (expect ${all.length}), ${st.length} stored rows`, ui.length === all.length && st.length === all.length);
  check(`${label}: newest first`, JSON.stringify(order) === JSON.stringify([...all].reverse()), JSON.stringify(order));
  const done = st.every((s) => s.exit_code === 0 && s.duration != null && s.output && s.output.trim().length > 0);
  check(`${label}: each row has exit code 0, a duration and its output`, done, JSON.stringify(st.map((s) => [s.exit_code, s.duration, (s.output || '').trim().slice(0, 14)])));
}
const [t1] = await tabsOf(page);
await drive('PowerShell tab 1, one command', t1, [`echo ${tag}-1`]);
await drive('PowerShell tab 1, three more', t1, [`echo ${tag}-2`, `echo ${tag}-3`, `echo ${tag}-4`], [`echo ${tag}-1`]);
const t2 = await newTab(page, null);
console.log('second tab', JSON.stringify(t2));
await drive('PowerShell tab 2', t2, [`echo ${tag}-t2a`, `echo ${tag}-t2b`]);
const t3 = await newTab(page, 'Command Prompt');
console.log('third tab', JSON.stringify(t3));
await drive('Command Prompt tab', t3, [`echo ${tag}-cmda`, `echo ${tag}-cmdb`]);
console.log('shot', await app.shot('QA-304-after-one-row-per-command-cmd-tab'));
// reload: counts per tab vs rpc
await reload(page, 5000);
for (const tab of [t1, t2, t3]) {
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1800);
  await ensurePanel(page, true);
  const ui = mine(await rows(page)); const st = await stored(tab.id);
  const uniq = new Set(ui.map((r) => r.cmd)).size;
  check(`after reload, ${tab.title} (${tab.shell}): UI ${ui.length} rows, rpc ${st.length}, distinct commands ${uniq}`, ui.length === st.length && ui.length === uniq);
}
check('page not crashed, console errors none', !(await crashed(page)) && app.errors.length === 0, JSON.stringify(app.errors.map((e) => e.split('\n')[0]).slice(0, 3)));
console.log(results.every(Boolean) ? 'PASS' : 'FAIL (see above)'); 
console.log('tabs for next scripts:', JSON.stringify({ t1: t1.id, t2: t2.id, t3: t3.id, tag }));
await app.done();
