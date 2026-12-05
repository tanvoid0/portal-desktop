// QA-286: on /settings/learning the Learning switch cannot turn learning off. Click it and read the backend value.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-286-learning-switch-cannot-turn-off.mjs
import { open } from './app.mjs';
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('no');
const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return JSON.parse((await r.text()) || 'null'); };
const app = await open('settings/learning');
const { page } = app;
await page.waitForTimeout(3000);
const sw = page.getByRole('switch');
const badge = async () => (await page.locator('main').innerText()).match(/Learning\s*\n(On|Off)/)?.[1];
console.log('before: backend', await rpc('get_ml_enabled'), '| switch', await sw.getAttribute('aria-checked'), '| badge', await badge());
await sw.click();
await page.waitForTimeout(1500);
console.log('after click: backend', await rpc('get_ml_enabled'), '| switch', await sw.getAttribute('aria-checked'), '| badge', await badge());
console.log('toast:', JSON.stringify(await page.getByText(/^Learning turned/).allInnerTexts()));
const bad = (await rpc('get_ml_enabled')) === true;
// Name the shot by outcome: the bug keeps the "before" name, a fixed build gets "after" (shots are kept, never overwritten).
console.log('shot', await app.shot(bad ? 'QA-286-before-switch-off-toast-says-on' : 'QA-286-after-switch-off-script-rerun'));
console.log(bad ? 'BUG: learning is still on in the backend; the switch looks off and the toast says "turned on"' : 'ok: learning is off');
if ((await rpc('get_ml_enabled')) === false) await rpc('set_ml_enabled', { enabled: true });
await app.done();
