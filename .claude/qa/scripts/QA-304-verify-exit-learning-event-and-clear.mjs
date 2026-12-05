// QA-304 second pass: `exit` -> listed once and learning gains exactly one command_executed event; then History Clear persists across a reload.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-verify-exit-learning-event-and-clear.mjs   (dev instance 2; empties the first tab's History at the end)
import { open, rpc, tabsOf, run, ensurePanel, rows, reload, count } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
const [tab] = await tabsOf(page);
await ensurePanel(page, true);
console.log('learning enabled (rpc get_ml_enabled):', await rpc('get_ml_enabled'));
const events = async () => (await rpc('get_recent_events', { limit: 1000 })).length;
const e0 = await events();
await run(page, 'echo qa304-exit-probe', 2500);
await run(page, 'exit', 9000);
const e1 = await events();
const ui = await rows(page);
console.log(`learning events ${e0} -> ${e1} (${e1 - e0 === 1 ? 'ok: exactly one' : 'FAIL: expected +1'}); rows: echo x${count(ui, 'echo qa304-exit-probe')}, exit x${ui.filter((r) => r.cmd === 'exit').length} (expect 1 and the exit row newest)`);
console.log('exit row:', ui.find((r) => r.cmd === 'exit')?.text.slice(0, 90));
await reload(page, 4500); await ensurePanel(page, true);
const st = await rpc('load_command_history', { tabId: tab.id });
console.log('after reload: UI rows', (await rows(page)).length, 'rpc', st.length);
await page.locator('.command-history:visible button[title="Clear history"]').click();
await page.waitForTimeout(2500);
console.log('after Clear: UI', (await rows(page)).length, 'rpc', (await rpc('load_command_history', { tabId: tab.id })).length);
await reload(page, 4500); await ensurePanel(page, true);
const u = (await rows(page)).length, r = (await rpc('load_command_history', { tabId: tab.id })).length;
console.log('after reload: UI', u, 'rpc', r, u === 0 && r === 0 ? 'ok: Clear persisted' : 'FAIL');
console.log('shot', await app.shot('QA-304-after-clear-persists-after-reload'));
await app.done();
