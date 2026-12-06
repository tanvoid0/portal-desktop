// QA-309 live run: does Ctrl+C interrupt a running command in the interactive terminal view?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-ctrlc.mjs "Terminal 1" "ping -n 30 127.0.0.1"
import { open } from './term-helpers.mjs';
const [title = 'Terminal 1', cmd = 'ping -n 30 127.0.0.1'] = process.argv.slice(2);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(4500);
await page.locator(`[aria-label="Tab: ${title}"]`).click();
await page.waitForTimeout(3000);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
await page.waitForTimeout(1500);
const lines = async (n) => (await page.locator('.xterm-rows:visible').first().innerText()).split('\n').filter((l) => l.trim()).slice(-n);
await page.locator('.xterm:visible').first().click();
await page.keyboard.type(cmd, { delay: 10 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
await page.keyboard.press('Control+C');
await page.waitForTimeout(2500);
await page.keyboard.type('echo qa309-after-ctrlc', { delay: 10 });
await page.keyboard.press('Enter');
await page.waitForTimeout(2000);
const after = await lines(5);
const back = after.some((l) => l.trim() === 'qa309-after-ctrlc');
console.log(title, '/', cmd, '->', back ? 'INTERRUPTED (the shell ran the next command)' : 'NOT INTERRUPTED (the command kept running, the next command did not run)');
console.log('screen tail:', after.join(' | ').slice(0, 300));
if (process.argv[4] && /Reply from/.test(after.join(' '))) console.log('shot', await app.shot(process.argv[4])); // only a live shell is worth a shot
await app.done();
