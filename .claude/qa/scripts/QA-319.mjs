// QA-319: a command sent from the input bar to a bash tab on Windows is followed by an empty Enter (`\r\n`), so every command is followed by an extra blank prompt and a second PROMPT_COMMAND run.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-319.mjs   (dev instance 2, any HOME). Opens a Git Bash tab, sends 3 commands from the input bar, counts prompt-only lines in the Terminal view; closes the tab.
import { open, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = await newTab(page, 'Git Bash');
await ensurePanel(page, true);
for (const c of ['echo qa319-1', 'echo qa319-2', 'echo qa319-3']) await run(page, c, 1800);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1500);
const screen = (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
const blankPrompts = screen.filter((l) => l.trim() === '$').length;
console.log(screen.slice(-16).join('\n'));
console.log(`prompt-only "$" lines: ${blankPrompts} (the live prompt is 1; 3 commands typed in the bar should leave no others)`);
console.log('shot', await app.shot('QA-319-before-input-bar-extra-empty-prompt'));
console.log(blankPrompts > 1 ? 'BUG' : 'ok');
await closeTab(page, tab);
await app.done();
