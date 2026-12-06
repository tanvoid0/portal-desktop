// QA-326: a hook-less shell tab (Command Prompt, WSL) records a "command block" for every input-bar command that never finishes (spinner) and whose output is garbled.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-326.mjs   (throwaway instance 2 only; opens and closes two tabs)
import { open, newTab, closeTab, run } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
let bad = 0;
for (const profile of ['Command Prompt', 'WSL']) {
  const tab = await newTab(page, profile);
  await run(page, 'echo qa326-one', 2500);
  await run(page, 'echo qa326-two', 2500);
  await page.waitForTimeout(8000); // give a real "command finished" signal every chance
  const panel = page.locator('.command-history:visible, [class*="command-blocks"]:visible').first();
  const spinners = await page.locator('main .animate-spin:visible, [class*="animate-spin"]:visible').count();
  const text = ((await page.locator('body').innerText()).match(/Command Blocks[\s\S]{0,400}/) ?? [''])[0].replace(/\s+/g, ' ');
  console.log(`${profile}: tab.shell=${tab.shell}; spinners still turning 10 s later: ${spinners}; panel: ${text}`);
  if (spinners > 0) bad++;
  console.log('shot', await app.shot(`QA-326-before-${profile.replace(/\s+/g, '-').toLowerCase()}-block-spinner`));
  await closeTab(page, tab);
}
console.log(bad ? `BUG: a block never finishes in ${bad} hook-less tab(s)` : 'OK');
await app.done();
process.exitCode = bad ? 1 : 0;
