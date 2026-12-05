// QA-304 verification: load_command_history answers 500 -> a toast, nothing overwritten while it fails, saved with the old rows once unblocked.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-load-failure-toast-no-overwrite.mjs  (dev instance 2 only; ~1.5 min)
import { open, rpc, tabsOf, run, ensurePanel, rows } from './term-helpers.mjs';
import { TOAST_WATCH } from './term-toast-watch.mjs';
import { readFileSync } from 'node:fs';
const LOG = 'C:/Users/tanvo/AppData/Roaming/com.tanvoid0.portal-desktop.dev.instance-2/instance-2/logs/portal.jsonl';
const CORS = { 'access-control-allow-origin': '*', 'access-control-expose-headers': '*', 'access-control-allow-headers': '*' };
const app = await open('terminal');
const { page } = app;
const [tab] = await tabsOf(page);
const before = (await rpc('load_command_history', { tabId: tab.id })).length;
const logBefore = readFileSync(LOG, 'utf8').split('\n').length;
const hits = []; const T0 = Date.now();
const URL = '**/ipc.localhost/load_command_history';
await page.route(URL, (route) => { hits.push(((Date.now() - T0) / 1000).toFixed(1)); route.fulfill({ status: 500, headers: CORS, contentType: 'application/json', body: JSON.stringify('QA forced failure: load_command_history 500') }); });
await page.evaluate(() => { setTimeout(() => location.reload(), 0); });
await page.waitForLoadState('load');
await page.evaluate(TOAST_WATCH, 'Could not load the terminal command history').catch(() => {});
await page.waitForTimeout(4000);
await page.evaluate(TOAST_WATCH, 'Could not load the terminal command history'); // (re)install after reload; toast may already be up
await ensurePanel(page, true);
const bodyNow = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
console.log('load failing: toast text on screen:', /Could not load the terminal command history/.test(bodyNow), '| panel rows:', (await rows(page)).length, '| empty-state:', await page.getByText('No commands executed yet').count());
console.log('shot', await app.shot('verify-304-load-failing-toast'));
await run(page, 'echo qa9b-1', 2500);
await run(page, 'echo qa9b-2', 2500);
await page.waitForTimeout(12000);
const mid = await rpc('load_command_history', { tabId: tab.id });
console.log(`stored while load keeps failing: ${before} -> ${mid.length} rows (must not shrink); qa9b stored: ${mid.filter(s => /qa9b/.test(s.command)).length}; failing load calls: ${hits.length}`);
const toasts = await page.evaluate(() => window.__toasts);
console.log('load-error toasts appeared after install:', toasts.appear, '(max concurrent', toasts.max + ')');
await page.unroute(URL);
const tU = Date.now(); let ok = false;
for (let i = 0; i < 80 && !ok; i++) { await page.waitForTimeout(1000); const s = await rpc('load_command_history', { tabId: tab.id }); ok = s.some(x => /qa9b-2/.test(x.command)); }
const fin = await rpc('load_command_history', { tabId: tab.id });
console.log(ok ? `unblocked: qa9b stored after ${((Date.now() - tU) / 1000).toFixed(0)} s` : 'unblocked: NOT stored in 80 s', '| rows', fin.length, '| old rows kept:', fin.filter(s => /qa9a|qa8|qa7|qa5/.test(s.command)).length > 0);
await page.waitForTimeout(1500);
const logLines = readFileSync(LOG, 'utf8').split('\n').slice(logBefore - 1).filter(l => /command history/i.test(l));
console.log('log entries:', logLines.length);
for (const l of logLines.slice(0, 8)) { try { const j = JSON.parse(l); console.log('  ', j.ts, j.level, j.source, j.context ?? '', '|', j.message.slice(0, 130)); } catch {} }
await app.done();
