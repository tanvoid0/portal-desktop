// QA-304 second pass: for every open tab, History rows (UI) == rpc load_command_history rows, with no repeated command text. Run before and after an app restart.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-verify-counts-vs-rpc.mjs   (dev instance 2)
import { open, rpc, tabsOf, ensurePanel, rows } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(5000);
let ok = true;
for (const tab of await tabsOf(page)) {
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click().catch(() => {}); await page.waitForTimeout(1800);
  await ensurePanel(page, true);
  const ui = await rows(page); const st = await rpc('load_command_history', { tabId: tab.id });
  const texts = ui.map((r) => r.cmd), dup = texts.filter((t, i) => texts.indexOf(t) !== i);
  const good = ui.length === st.length && dup.length === 0;
  ok = ok && good;
  console.log(`${good ? 'ok  ' : 'FAIL'} ${tab.title} (${tab.shell}, ${tab.id.slice(0, 8)}): UI ${ui.length} rows, rpc ${st.length} rows, repeated texts: ${JSON.stringify(dup)}`);
}
console.log('shot', await app.shot('QA-304-after-counts-match-rpc'));
console.log(ok ? 'PASS' : 'FAIL');
await app.done();
