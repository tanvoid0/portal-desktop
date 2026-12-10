// QA-376 (+ QA-337 failed-send part) live, round 3: after the shell exited,
//   (a) keys typed into the Terminal view: ONE toast per process, with the reason (not one per key)
//   (b) a command sent from the input bar: the "Could not send the command" toast says why
//   CDP_PORT=9223 node <this file>
// Own Git Bash tab (QA fixture, closed at the end), HISTFILE unset so ~/.bash_history is not written.
import { open, newTab, closeTab, input, ensurePanel, rows } from './term-helpers.mjs';
import { unsetHistfile, toBlocksView, watchToasts, toastLog, dismissToasts } from './term-nohist.mjs';

const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
await dismissToasts(page); // leftovers of an earlier run (error toasts do not time out)
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));
await unsetHistfile(page, false); // stays in the Terminal view
await watchToasts(page);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '(no xterm)')).split('\n').map((l) => l.replace(/ /g, ' ').trimEnd()).filter((l) => l.trim());
const toastTexts = async () => (await toastLog(page)).map((t) => t.text);

// 1. end the shell from the Terminal view
await page.keyboard.type('exit', { delay: 20 });
await page.keyboard.press('Enter');
await page.waitForTimeout(3000);
console.log('xterm after exit:', JSON.stringify((await screen()).slice(-3)));
console.log('toasts after exit:', JSON.stringify(await toastTexts()));
const nAfterExit = (await toastLog(page)).length;

// 2. (a) type into the exited shell in the Terminal view: 12 keys, then Enter, then 8 more keys
await page.locator('.xterm:visible').first().click();
await page.keyboard.type('qa376keystyped', { delay: 40 });
await page.keyboard.press('Enter');
await page.waitForTimeout(1500);
console.log('toasts after 15 keys into the exited shell:', JSON.stringify((await toastTexts()).slice(nAfterExit)));
console.log('shot', await app.shot('QA-376-after-typed-keys-into-exited-shell-toast'));
await page.keyboard.type('morekeys', { delay: 40 });
await page.waitForTimeout(6000); // past the toast's own lifetime, still must not toast again
const typedToasts = (await toastLog(page)).slice(nAfterExit);
console.log('toast count for typed keys (must be 1):', typedToasts.length, JSON.stringify(typedToasts.map((t) => t.text)));
console.log('toasts still on screen (error toasts stay until closed):', await page.locator('[aria-label="Notifications"] [role="alert"]').count());

// 3. (b) the input bar into the dead shell
await toBlocksView(page);
await ensurePanel(page, true);
const before = await rows(page);
console.log('history rows before sending:', JSON.stringify(before.slice(0, 4)));
const nBeforeSend = (await toastLog(page)).length;
await input(page).fill('echo qa376-into-dead-shell');
await page.keyboard.press('Enter');
let barToast = null;
for (let i = 0; i < 20; i++) { await page.waitForTimeout(250); const t = (await toastLog(page)).slice(nBeforeSend); if (t.length) { barToast = t; break; } }
console.log('input-bar toast:', JSON.stringify(barToast?.map((t) => t.text) ?? null));
console.log('shot', await app.shot('QA-376-after-send-into-exited-shell-toast-reason'));
await page.waitForTimeout(1500);
const after = await rows(page);
console.log('history rows after sending:', JSON.stringify(after.slice(0, 4)));
console.log('row for the dead-shell command present (must be false):', after.some((r) => r.cmd === 'echo qa376-into-dead-shell'));
console.log('spinners (must be 0):', await page.locator('[class*="animate-spin"]:visible').count());
// 4. a second send: a second toast is fine here (each failed command is the user's own action); just report
const nSecond = (await toastLog(page)).length;
await input(page).fill('echo qa376-second');
await page.keyboard.press('Enter');
await page.waitForTimeout(2000);
console.log('toasts for a second input-bar send:', JSON.stringify((await toastLog(page)).slice(nSecond).map((t) => t.text)));
await dismissToasts(page);
try { await closeTab(page, tab); } catch (e) { console.log('close tab failed:', e.message.split('\n')[0]); }
await app.done();
