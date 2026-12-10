// QA-337 live, failed-send case: type into a tab whose shell has exited (TerminalService.submitCommand).
//   CDP_PORT=9223 node <this file>
// Own Git Bash tab (QA fixture, closed at the end).
import { open, newTab, closeTab, input, ensurePanel, rows } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/term-helpers.mjs';

const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));
const toasts = async () => page.locator('[data-sonner-toast]').evaluateAll((els) => els.map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '(no xterm)')).split('\n').map((l) => l.replace(/\u00a0/g, ' ').trimEnd()).filter((l) => l.trim());

// 1. end the shell from the Terminal view
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
await page.waitForTimeout(2000);
await page.locator('.xterm:visible').first().click();
await page.keyboard.type('exit', { delay: 20 });
await page.keyboard.press('Enter');
await page.waitForTimeout(3000);
console.log('xterm after exit:', JSON.stringify((await screen()).slice(-4)));
console.log('toasts after exit:', JSON.stringify(await toasts()));
console.log('shot', await app.shot('QA-337-after-shell-exited-terminal-view'));

// 2. back to the blocks view, type a command in the input bar into the dead shell
await page.locator('[title="Blocks view"]:visible, [title^="Command blocks"]:visible, [title*="Block"]:visible').first().click().catch(async () => {
  console.log('no blocks-view toggle by title; toggles:', JSON.stringify(await page.locator('[title]:visible').evaluateAll((e) => e.map((x) => x.getAttribute('title')).slice(0, 30))));
});
await page.waitForTimeout(1000);
await ensurePanel(page, true);
const before = await rows(page);
console.log('history rows before sending:', JSON.stringify(before.slice(0, 5)));
await input(page).fill('echo qa337-into-dead-shell');
await page.keyboard.press('Enter');
for (let i = 0; i < 12; i++) { await page.waitForTimeout(500); const t = await toasts(); if (t.length) { console.log('toasts after', (i + 1) * 500, 'ms:', JSON.stringify(t)); break; } }
await page.waitForTimeout(1500);
const after = await rows(page);
console.log('history rows after sending:', JSON.stringify(after.slice(0, 5)));
console.log('row for the dead-shell command present:', after.some((r) => r.cmd === 'echo qa337-into-dead-shell'));
console.log('spinners:', await page.locator('[class*="animate-spin"]:visible').count());
console.log('shot', await app.shot('QA-337-after-send-into-exited-shell-toast'));
try { await closeTab(page, tab); } catch (e) { console.log('close tab failed:', e.message.split('\n')[0]); }
await app.done();
