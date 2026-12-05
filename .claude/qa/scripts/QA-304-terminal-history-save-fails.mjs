// QA-304: the Terminal command history is never saved: save_command_history rejects every entry ("missing field `tab_id`").
//   CDP_PORT=9223 node .claude/qa/scripts/QA-304-terminal-history-save-fails.mjs
// Runs `echo` then `exit` in the Terminal page's shell (history is only saved when the shell ends), then proves the cause over rpc
// with a throwaway tab id "QA-304-tab" (removed again at the end). Needs the rpc port of the instance (PORTAL_RPC_PORT, default 18422).
import { open } from './app.mjs';
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('no');
const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return JSON.parse((await r.text()) || 'null'); };
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
const input = page.getByPlaceholder(/Enter command/);
await input.waitFor({ timeout: 15000 });
for (const c of ['echo QA-304 history', 'exit']) { await input.fill(c); await page.keyboard.press('Enter'); await page.waitForTimeout(c === 'exit' ? 8000 : 3500); } // the exit is handled a few seconds after the shell ends
const saveErrs = app.errors.filter((e) => /save_command_history|Failed to save command history/.test(e));
console.log('save errors in the page console:', saveErrs.length, saveErrs[0]?.split('\n')[0] ?? '');
// The same entry shape the page sends (camelCase) vs the shape the Rust struct expects (snake_case).
const entry = { id: 'qa304', timestamp: '2026-12-05T00:00:00.000Z', command: 'echo qa', output: 'qa' };
console.log('camelCase entry (what the page sends):', JSON.stringify(await rpc('save_command_history', { tabId: 'QA-304-tab', entries: [{ ...entry, tabId: 'QA-304-tab', exitCode: 0 }] })));
console.log('snake_case entry:', JSON.stringify(await rpc('save_command_history', { tabId: 'QA-304-tab', entries: [{ ...entry, tab_id: 'QA-304-tab', exit_code: 0 }] })));
await rpc('clear_command_history', { tabId: 'QA-304-tab' });
await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3000);
const historyToggle = page.getByRole('tab', { name: 'History' }).or(page.getByRole('button', { name: 'History' })).first();
// The panel's open state is remembered, and an open panel crashes the next command (QA-306): open it only if it is closed, close it again below.
const wasOpen = (await page.getByText('Command History', { exact: true }).count()) > 0;
if (!wasOpen) await historyToggle.click();
await page.waitForTimeout(1000);
const empty = await page.getByText('No commands executed yet').count();
console.log(empty ? 'BUG: History tab says "No commands executed yet" after the commands above (never persisted)' : 'ok: history shows the earlier commands');
console.log('shot', await app.shot(empty ? 'QA-304-before-terminal-history-empty-script' : 'QA-304-after-terminal-history-kept'));
if (!wasOpen) await historyToggle.click(); // leave the panel closed, as found
await app.done();
