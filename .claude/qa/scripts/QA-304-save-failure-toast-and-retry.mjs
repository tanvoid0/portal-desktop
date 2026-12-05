// QA-304 verification: save_command_history answers 500 (page.route on ipc.localhost) -> one toast, one log line per failure, retries store the commands once unblocked.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-save-failure-toast-and-retry.mjs  (dev instance 2 only: the log path below is its data dir; ~2 min)
import { open, rpc, tabsOf, run, ensurePanel } from './term-helpers.mjs';
import { TOAST_WATCH } from './term-toast-watch.mjs';
import { readFileSync } from 'node:fs';
const LOG = 'C:/Users/tanvo/AppData/Roaming/com.tanvoid0.portal-desktop.dev.instance-2/instance-2/logs/portal.jsonl';
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*', 'access-control-allow-headers': '*' };
const app = await open('terminal');
const { page } = app;
const [tab] = await tabsOf(page);
await page.evaluate(TOAST_WATCH, 'Could not save the terminal command history');
await ensurePanel(page, true);
const before = (await rpc('load_command_history', { tabId: tab.id })).length;
const logLinesBefore = readFileSync(LOG, 'utf8').split('\n').length;
const hits = [];
const T0 = Date.now();
await page.route('**/ipc.localhost/save_command_history', (route) => { hits.push(((Date.now() - T0) / 1000).toFixed(1)); route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: JSON.stringify('QA forced failure: save_command_history 500') }); });
for (const c of ['echo qa9a-1', 'echo qa9a-2', 'echo qa9a-3', 'echo qa9a-4']) await run(page, c, 2500);
console.log('ran 4 commands with save failing; waiting 50 s ...');
await page.waitForTimeout(50000);
const toasts = await page.evaluate(() => window.__toasts);
const st = await rpc('load_command_history', { tabId: tab.id });
console.log(`after ${((Date.now() - T0) / 1000).toFixed(0)} s: error toasts appeared=${toasts.appear} (max concurrent ${toasts.max}); failing save calls=${hits.length} at t=[${hits.join(',')}]; stored rows ${before} -> ${st.length}; qa9a stored=${st.filter(s => /qa9a/.test(s.command)).length}`);
await page.waitForTimeout(1500); // let the log writer flush
const logLines = readFileSync(LOG, 'utf8').split('\n').slice(logLinesBefore - 1).filter(l => /command history/i.test(l));
console.log('app log entries about command history while failing:', logLines.length);
for (const l of logLines.slice(0, 10)) { try { const j = JSON.parse(l); console.log('  ', j.ts, j.level, j.source, j.context ?? '', '|', j.message.slice(0, 120)); } catch {} }
console.log('shot', await app.shot('verify-304-save-failing-one-toast'));
await page.unroute('**/ipc.localhost/save_command_history');
const tU = Date.now();
let ok = false;
for (let i = 0; i < 80 && !ok; i++) { await page.waitForTimeout(1000); const s = await rpc('load_command_history', { tabId: tab.id }); ok = s.some(x => /qa9a-4/.test(x.command)); }
console.log(ok ? `unblocked: commands stored by retry after ${((Date.now() - tU) / 1000).toFixed(0)} s` : 'unblocked: NOT stored within 80 s');
const st2 = await rpc('load_command_history', { tabId: tab.id });
console.log('stored rows now', st2.length, 'qa9a distinct', [...new Set(st2.filter(s => /qa9a/.test(s.command)).map(s => s.command.trim()))].sort().join(','));
console.log('errors', JSON.stringify(app.errors.map(e => e.split('\n')[0]).slice(0, 6)));
await app.done();
