// QA-317 verify (neighbourhood): a shell without hooks (Command Prompt, WSL) opens in the plain Terminal view; does the input bar still work?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-317-verify-input-bar.mjs   (throwaway instance 2 only)
import { open, newTab, closeTab, run, input } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4000);
for (const [profile, cmd, want] of [['Command Prompt', 'echo qa317-bar', /^qa317-bar$/m], ['WSL', 'echo qa317-bar', /^qa317-bar$/m]]) {
  const tab = await newTab(page, profile);
  const xtermVisible = (await page.locator('.xterm:visible').count()) > 0;
  const bar = (await input(page).count()) > 0;
  console.log(`${profile}: terminal view on open=${xtermVisible}; input bar present=${bar}`);
  if (bar) { await run(page, cmd, 2500); }
  const screen = (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '(no xterm)')).split('\n').filter((l) => l.trim());
  console.log(`${profile}: after input-bar "${cmd}" screen tail: ${JSON.stringify(screen.slice(-4))} -> ${want.test(screen.join('\n')) ? 'OK' : 'DID NOT REACH THE SHELL'}`);
  console.log('panel text:', ((await page.locator('body').innerText()).match(/Command Blocks[\s\S]{0,140}/) ?? [''])[0].replace(/\s+/g, ' '));
  console.log('shot', await app.shot(`QA-317-after-${profile.replace(/\s+/g, '-').toLowerCase()}-input-bar`));
  await closeTab(page, tab);
}
await app.done();
