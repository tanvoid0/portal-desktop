// QA-304/308 regression: after a full app restart (instance 2 relaunched) each tab's History rows equal the stored rows, nothing pending left over, and a Git Bash tab still completes new commands.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-308-verify-counts-after-app-restart.mjs   (dev instance 2)
import { open, rpc, tabsOf, run, ensurePanel, rows, crashed } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(6000);
const tabs = await tabsOf(page);
let ok = true;
for (const t of tabs) {
  await page.locator(`[aria-label="Tab: ${t.title}"]`).click(); await page.waitForTimeout(1800);
  await ensurePanel(page, true);
  const ui = await rows(page); const st = await rpc('load_command_history', { tabId: t.id });
  const pending = ui.filter((r) => r.text.includes('⏳')).length;
  const good = ui.length === st.length;
  ok = ok && good;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${t.title} (${t.shell}): UI ${ui.length} rows, rpc ${st.length}, pending in UI ${pending}, stored without exit code ${st.filter((s) => s.exit_code == null).length}`);
}
const gb = tabs.find((t) => /bash/i.test(t.shell));
if (gb) {
  await page.locator(`[aria-label="Tab: ${gb.title}"]`).click(); await page.waitForTimeout(1500);
  const tag = `qa308-restart-${Date.now() % 100000}`;
  await run(page, `echo ${tag}`, 2500); await run(page, 'false', 2500);
  const st = (await rpc('load_command_history', { tabId: gb.id })).slice(0, 2);
  const good = st.length === 2 && st[0].command === 'false' && st[0].exit_code === 1 && st[1].exit_code === 0 && st[1].output.includes(tag);
  ok = ok && good;
  console.log(`${good ? 'ok  ' : 'FAIL'} Git Bash tab after the restart completes new commands`, JSON.stringify(st.map((s) => [s.command, s.exit_code, s.duration])));
}
console.log('page not crashed:', !(await crashed(page)), '| console errors:', app.errors.length);
console.log('shot', await app.shot('QA-308-after-app-restart-gitbash-history'));
console.log(ok ? 'PASS' : 'FAIL (see above)');
await app.done();
