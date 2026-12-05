// QA-307/308 second pass, B3: the user's PROMPT_COMMAND hook (array form) runs exactly once per prompt.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-307-308-pass2-b3-hook-once-per-prompt.mjs <home-b3 path>
// Opens a NEW Git Bash tab (instance 2 launched with HOME=<home-b3>); `myhook` in that .bashrc appends a line to <home-b3>/hook.log per prompt.
// Part 1 types 3 commands straight into the Terminal view (expect +3 lines). Part 2 types 2 commands in the input bar (it sends an extra Enter: +4, i.e. still one per prompt).
import { open, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
import { existsSync, readFileSync } from 'node:fs';
const home = process.argv[2];
const lines = () => (existsSync(`${home}/hook.log`) ? readFileSync(`${home}/hook.log`, 'utf8').split('\n').filter(Boolean).length : 0);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'Git Bash');
await ensurePanel(page, true);
await page.waitForTimeout(1500);
const n0 = lines();
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
await page.locator('.xterm:visible').first().click();
for (const c of ['echo hk-1', 'false', 'echo hk-3']) { await page.keyboard.type(c, { delay: 12 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1500); }
const n1 = lines();
console.log(`Terminal view, 3 commands: hook.log ${n0} -> ${n1} (expect +3): ${n1 - n0 === 3 ? 'ok' : 'MISMATCH'}`);
await page.locator('[title="Blocks view"]:visible, [title*="Blocks"]:visible').first().click().catch(() => {});
await page.waitForTimeout(800);
for (const c of ['echo hk-4', 'echo hk-5']) await run(page, c, 1800);
const n2 = lines();
console.log(`input bar, 2 commands: hook.log ${n1} -> ${n2} (the bar sends an extra Enter, so +4 = two prompts per command): ${n2 - n1}`);
await closeTab(page, tab);
await app.done();
