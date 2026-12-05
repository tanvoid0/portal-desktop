// QA-307/308 second pass, case B: Git Bash tab started with a throwaway HOME whose .bashrc is the reviewer's scenario (instance 2 was launched with HOME=<scratchpad>/home-bN).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-throwaway-home.mjs b1|b2|b3 <homeDirWindowsPath>
// Opens a Git Bash tab (New tab), types commands in the input bar, prints stored rows, the Blocks panel labels and the screen; leaves the tab open unless the shell exited.
import { open, rpc, run, ensurePanel, newTab } from './term-helpers.mjs';
import { existsSync, readFileSync } from 'node:fs';
const [scenario, home] = process.argv.slice(2);
const cmds = {
  b1: ['qab1', 'echo hi', 'false', 'echo after-false'],
  b2: ['qab2', 'echo a | cat', 'true && echo X', 'false', 'echo after-false', 'exit'],
  b3: ['qab3', 'echo b3-one', 'false', 'echo b3-two | cat', 'true && echo X', 'echo b3-three'],
}[scenario];
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));
await ensurePanel(page, true);
const screen = async () => (await page.locator('.xterm-rows').evaluateAll((els) => els.map((e) => e.innerText).join('\n---\n')).catch(() => '')).split('\n').filter((l) => l.trim());
const stored = async () => await rpc('load_command_history', { tabId: tab.id });
console.log('first prompt screen (terminal view hidden: reading rows via DOM):', (await screen()).slice(-3).join(' | '));
for (const c of cmds) { await run(page, c, c.includes('sleep') ? 4000 : 2200); }
await page.waitForTimeout(2500);
const st = (await stored()).reverse();
console.log('stored rows (typed, exit, dur, output):');
for (const s of st) console.log('  ', JSON.stringify([s.command, s.exit_code, s.duration, (s.output || '').trim().replace(/\s+/g, ' ').slice(0, 30)]));
const body = await page.locator('body').innerText();
const blocks = body.split('Command Blocks')[1]?.split('Notes')[0] ?? '';
console.log('Blocks panel text:', JSON.stringify(blocks.replace(/\s+/g, ' ').trim().slice(0, 600)));
console.log('shot', await app.shot(`QA-307-308-pass2-after-throwaway-${scenario}-blocks`));
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
const sc = await screen();
console.log('terminal view (last 16):\n' + sc.slice(-16).join('\n'));
console.log('shot', await app.shot(`QA-307-308-pass2-after-throwaway-${scenario}-terminal-view`));
if (scenario === 'b3') {
  const f = (n) => (existsSync(`${home}/${n}`) ? readFileSync(`${home}/${n}`, 'utf8').split('\n').filter(Boolean) : []);
  const hook = f('hook.log'), dbg = f('dbg.log');
  console.log(`hook.log: ${hook.length} lines; dbg.log: ${dbg.length} lines; dbg has typed cmds: ${cmds.map((c) => `${c}=${dbg.includes(c)}`).join(' ')}`);
  console.log('dbg.log tail:', JSON.stringify(dbg.slice(-12)));
}
await app.done();
