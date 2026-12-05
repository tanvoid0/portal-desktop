// QA-307/308 verification: Git Bash tab in Terminal view (interactive xterm): prompt, colours, rc file, cd, tab completion, Ctrl+C, empty Enter, exit.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-verify-gitbash-ergonomics.mjs   (dev instance 2). Opens a Git Bash tab; the `exit` step ends its shell and the script closes the tab.
import { open, rpc, ensurePanel, rows, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const results = [];
const check = (label, ok, extra = '') => { results.push(ok); console.log(`${ok ? 'ok  ' : 'FAIL'} ${label} ${extra}`); };
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));
await ensurePanel(page, true);
const stored = async () => await rpc('load_command_history', { tabId: tab.id });
const nStored0 = (await stored()).length;
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
await page.waitForTimeout(1500);
const screen = async () => {
  const dom = await page.locator('.xterm-rows:visible').first().innerText().catch(() => '');
  return dom || (await page.locator('.xterm-accessibility:visible').first().innerText().catch(() => ''));
};
const term = page.locator('.xterm:visible').first();
await term.click(); await page.waitForTimeout(500);
const typeLine = async (s, wait = 1500) => { await page.keyboard.type(s, { delay: 15 }); await page.keyboard.press('Enter'); await page.waitForTimeout(wait); };
let s = await screen();
console.log('--- first screen ---\n' + s.split('\n').filter((l) => l.trim()).slice(-6).join('\n'));
check('prompt is the usual user@host MINGW64 /path $', /\S+@\S+ MINGW64 .*\n?.*\$/.test(s) || /MINGW64/.test(s));
console.log('shot', await app.shot('QA-308-after-gitbash-terminal-view-prompt'));
check('blocks/rows at first prompt: none created', (await stored()).length === nStored0, `${(await stored()).length} stored`);

await typeLine("alias qa307ll='echo aliased-ok-qa307'");
await typeLine('qa307ll'); s = await screen();
check('alias defined in the session works', /aliased-ok-qa307/.test(s));
await typeLine('echo "SDK=$SDKMAN_DIR"'); s = await screen();
console.log('~/.bashrc sourced (SDKMAN_DIR from the real ~/.bashrc):', /SDK=\/c\/Users\/tanvo\/\.sdkman|SDK=\/.*sdkman/.test(s) ? 'yes' : 'NO', (s.match(/SDK=\S*/g) || []).slice(-1)[0]);
check('user ~/.bashrc still sourced', /SDK=\/.*sdkman/.test(s));
await typeLine(String.raw`printf "\033[31mRED\033[0m \033[32mGREEN\033[0m \033[34mBLUE\033[0m\n"`);
await typeLine('ls --color=always /c | head -8');
console.log('shot', await app.shot('QA-308-after-gitbash-terminal-view-colours-cd'));
await typeLine('cd /c/Users'); s = await screen();
check('cd works and the prompt shows the new directory', /MINGW64 \/c\/Users\b/.test(s), (s.match(/MINGW64 \S+/g) || []).slice(-1)[0]);
// tab completion
await page.keyboard.type('cd /c/Prog', { delay: 15 }); await page.keyboard.press('Tab'); await page.waitForTimeout(1200);
s = await screen();
check('Tab completes /c/Prog to Program Files', /cd \/c\/Program\ Files|cd \/c\/Program Files|Program\ Files/.test(s.split('\n').slice(-4).join('\n')), JSON.stringify(s.split('\n').filter((l) => l.trim()).slice(-1)[0]));
await page.keyboard.press('Control+C'); await page.waitForTimeout(1000);
await page.keyboard.type('echo after-ctrlc-qa307', { delay: 15 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
s = await screen();
check('Ctrl+C at a prompt (with text typed) returns to a working prompt', /\n\s*after-ctrlc-qa307/.test(s));
// Ctrl+C on a running command
const t0 = Date.now();
await typeLine('sleep 30', 2500);
await page.keyboard.press('Control+C'); await page.waitForTimeout(1500);
await page.keyboard.type('echo after-sleep-qa307', { delay: 15 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
s = await screen();
check(`Ctrl+C on a running sleep 30 returns to a prompt (${Math.round((Date.now() - t0) / 1000)} s since start)`, /\n\s*after-sleep-qa307/.test(s) && Date.now() - t0 < 25000);
// empty Enter
const before = await stored();
for (let i = 0; i < 3; i++) { await page.keyboard.press('Enter'); await page.waitForTimeout(600); }
await page.waitForTimeout(1500);
const afterEmpty = await stored();
check('three empty Enters create no History row', afterEmpty.length === before.length, `${before.length} -> ${afterEmpty.length}`);
console.log('stored rows:', JSON.stringify(afterEmpty.map((r) => [r.command, r.exit_code, r.duration]).reverse()));
console.log('shot', await app.shot('QA-308-after-gitbash-terminal-view-ctrlc-sleep'));
// exit
await typeLine('exit', 3000);
s = await screen();
console.log('--- after exit ---\n' + s.split('\n').filter((l) => l.trim()).slice(-4).join('\n'));
const afterExit = await stored();
check('History keeps the commands after exit', afterExit.length >= afterEmpty.length, `${afterExit.length} rows`);
console.log('stored after exit:', JSON.stringify(afterExit.map((r) => [r.command, r.exit_code, r.duration, r.output?.length]).reverse()));
console.log('shot', await app.shot('QA-308-after-gitbash-terminal-view-after-exit'));
console.log('errors', JSON.stringify(app.errors.slice(0, 3)));
await closeTab(page, tab);
console.log(results.every(Boolean) ? 'PASS' : 'FAIL (see above)');
await app.done();
