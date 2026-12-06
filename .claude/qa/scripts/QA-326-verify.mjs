// QA-326 verify: same probe as QA-326.mjs (shot names -after-), plus the panel text, the terminal echo, and the hooked shells.
// Throwaway instance 2 only; opens and closes four tabs.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-326-verify.mjs
import { open, newTab, closeTab, run } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
let bad = 0;
const check = (ok, msg) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${msg}`); if (!ok) bad++; };
const panelText = async () => ((await page.locator('body').innerText()).match(/Command Blocks[\s\S]{0,400}/) ?? [''])[0].replace(/\s+/g, ' ');
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '(no xterm)')).split('\n').filter((l) => l.trim());
for (const [profile, hooks] of [['Command Prompt', false], ['WSL', false], ['PowerShell', true], ['Git Bash', true]]) {
  const tab = await newTab(page, profile);
  const slug = profile.replace(/\s+/g, '-').toLowerCase();
  const view = (await page.locator('.xterm:visible').count()) > 0 ? 'plain terminal view' : 'blocks view';
  await run(page, 'echo qa326-one', 2500);
  await run(page, 'echo qa326-two', 2500);
  await page.waitForTimeout(8000);
  const spinners = await page.locator('main .animate-spin:visible, [class*="animate-spin"]:visible').count();
  const text = await panelText();
  const lines = await screen();
  console.log(`${profile}: tab.shell=${tab.shell}; view=${view}; spinners 10 s later: ${spinners}; screen tail: ${JSON.stringify(lines.slice(-5))}`);
  console.log(`${profile}: panel: ${text}`);
  if (!hooks) {
    check(spinners === 0, `${profile}: 0 spinners 10 s after the input-bar commands`);
    check(/shell integration/i.test(text), `${profile}: panel says blocks need shell integration`);
    check(!/qa326-(one|two)/.test(text), `${profile}: no block carries the command or prompt text`);
    check(/^qa326-one$/m.test(lines.join('\n')) && /^qa326-two$/m.test(lines.join('\n')), `${profile}: echo output still appears in the terminal`);
  } else {
    const hasBlocks = /qa326-one/.test(text) && /qa326-two/.test(text);
    check(hasBlocks, `${profile}: panel still lists both commands as blocks`);
    check(!/shell integration/i.test(text), `${profile}: panel does not claim it lacks shell integration`);
    console.log(`${profile}: spinners=${spinners} (informational for hooked shells)`);
    check(/qa326-one/.test(lines.join('\n')) || view === 'blocks view', `${profile}: echo output reachable (${view})`);
  }
  console.log('shot', await app.shot(`QA-326-after-${slug}-blocks-panel`));
  await closeTab(page, tab);
}
await app.done();
process.exitCode = bad ? 1 : 0;
console.log(bad ? `${bad} FAILED` : 'ALL PASS');
