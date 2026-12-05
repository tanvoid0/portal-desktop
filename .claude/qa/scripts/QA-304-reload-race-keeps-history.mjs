// QA-304 verification: 30 quick commands, reload at once, reload again: every command must still be in History and in rpc.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-reload-race-keeps-history.mjs [tag]  (dev instance 2; leaves 30 rows named echo <tag>-NN in tab history)
import { open, rpc, tabsOf, input, ensurePanel, rows, reload } from './term-helpers.mjs';
const tag = process.argv[2] ?? 'qa5a';
const N = 30;
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const [tab] = await tabsOf(page);
await page.locator('[aria-label^="Tab: "]').first().click().catch(() => {}); await page.waitForTimeout(1500); // the commands go to the ACTIVE tab; make it the first one (tabsOf()[0] is read below)
await ensurePanel(page, true);
const want = Array.from({ length: N }, (_, i) => `echo ${tag}-${String(i + 1).padStart(2, '0')}`);
const t0 = Date.now();
for (const c of want) { await input(page).fill(c); await page.keyboard.press('Enter'); }
console.log(`typed ${N} commands in ${Date.now() - t0} ms; reloading immediately`);
await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
await page.waitForLoadState('load'); await page.waitForTimeout(4000);
await ensurePanel(page, true);
const distinct = (list) => new Set(list.map((r) => (r.cmd ?? r.command).trim()));
const report = async (label) => {
  const ui = await rows(page); const st = await rpc('load_command_history', { tabId: tab.id });
  const uiSet = distinct(ui), stSet = distinct(st);
  const missUi = want.filter((c) => !uiSet.has(c)), missSt = want.filter((c) => !stSet.has(c));
  console.log(`${label}: UI rows ${ui.length} distinct-wanted ${want.length - missUi.length}/${N}; stored rows ${st.length} distinct-wanted ${want.length - missSt.length}/${N}; missing in UI ${JSON.stringify(missUi.slice(0,5))}`);
  return { ui: ui.length, st: st.length };
};
const a = await report('after 1st reload (immediate)');
await reload(page, 4000); await ensurePanel(page, true);
const b = await report('after 2nd reload');
await page.waitForTimeout(3000);
const c = await report('3s later, no action');
console.log('errors', JSON.stringify(app.errors.map(e => e.split('\n')[0])));
console.log('shot', await app.shot(`verify-304-race-${tag}-after-reloads`));
await app.done();
