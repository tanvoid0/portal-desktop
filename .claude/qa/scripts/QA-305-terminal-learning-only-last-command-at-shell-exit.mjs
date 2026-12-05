// QA-305: with learning On, Terminal commands are not recorded as they run; only the LAST command typed is recorded, when the shell exits (so it is usually "exit").
//   CDP_PORT=9223 node .claude/qa/scripts/QA-305-terminal-learning-only-last-command-at-shell-exit.mjs
// Needs learning On (instance rpc port: PORTAL_RPC_PORT, default 18422). Runs two `echo QA-305 ...` commands and then `exit` in ONE Terminal page session.
import { open } from './app.mjs';
const PORT = process.env.PORTAL_RPC_PORT ?? '18422'; if (PORT === '18420') throw new Error('no');
const rpc = async (c, b = {}) => { const r = await fetch(`http://127.0.0.1:${PORT}/rpc/${c}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return JSON.parse((await r.text()) || 'null'); };
if ((await rpc('get_ml_enabled')) !== true) throw new Error('learning must be On for this repro');
const app = await open('terminal');
const { page } = app;
const go = async (r) => { await page.goto(new URL('/' + r, page.url()).href); await page.waitForLoadState('load'); await page.waitForTimeout(2500); };
const learning = async () => {
  await go('settings/learning');
  const tabs = (await page.getByRole('tab').allInnerTexts()).join(' / ');
  const t = await page.locator('main').innerText();
  return { tabs, mentions: t.split('\n').filter((l) => /QA-305/.test(l)), newestRuns: t.split('\n').filter((l) => /^You ran /.test(l)).slice(0, 3) };
};
console.log('before:', JSON.stringify(await learning()));
await go('terminal');
const input = page.getByPlaceholder(/Enter command/);
await input.waitFor({ timeout: 15000 });
for (const c of ['echo QA-305 first-command', 'echo QA-305 second-command']) { await input.fill(c); await page.keyboard.press('Enter'); await page.waitForTimeout(3500); }
await input.fill('exit'); await page.keyboard.press('Enter');
await page.waitForTimeout(8000); // the exit is handled a few seconds after the shell ends: leaving the page sooner loses it
const after = await learning();
console.log('after exit:', JSON.stringify(after));
console.log(after.mentions.length ? 'ok: the echoes were recorded' : 'BUG: neither echo command was recorded; only the last one typed ("exit") is');
console.log('shot', await app.shot(after.mentions.length ? 'QA-305-after-terminal-learning-records-each-command' : 'QA-305-before-terminal-learning-records-exit-not-the-command'));
await app.done();
