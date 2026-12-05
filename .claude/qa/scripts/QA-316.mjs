// QA-316: with `shopt -s extdebug` in ~/.bashrc, a Git Bash tab gets a phantom `__git_ps1` block and History row after every command.
//   Needs the app launched with HOME=<dir containing a .bashrc with: shopt -s extdebug>  (instance 2, HOME env var; Git Bash derives its home from HOME)
//   CDP_PORT=9223 node .claude/qa/scripts/QA-316.mjs   (opens a Git Bash tab, types 3 commands, counts the __git_ps1 rows, leaves the tab open)
import { open, rpc, run, ensurePanel, newTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'Git Bash');
await ensurePanel(page, true);
const tag = `qa316-${Date.now() % 100000}`;
for (const c of [`echo ${tag}-1`, `echo ${tag}-2 | cat`, `false # ${tag}`]) await run(page, c, 2000);
await page.waitForTimeout(2000);
const st = (await rpc('load_command_history', { tabId: tab.id })).reverse();
console.log('stored rows:', JSON.stringify(st.map((s) => [s.command.replace(` # ${tag}`, ''), s.exit_code])));
const phantom = st.filter((s) => s.command === '__git_ps1').length;
const body = await page.locator('body').innerText();
const blocksTotal = body.match(/(\d+) total/)?.[1];
console.log(`typed 3 commands -> ${st.length} History rows, ${phantom} of them "__git_ps1"; Blocks panel says ${blocksTotal} total (expected 3 rows / 3 blocks)`);
console.log('shot', await app.shot('QA-316-before-extdebug-phantom-git-ps1-rows'));
console.log(phantom === 0 ? 'OK' : 'BUG');
await app.done();
