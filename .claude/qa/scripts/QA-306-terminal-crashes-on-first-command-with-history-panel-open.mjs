// QA-306: with the Terminal's History panel open, running any command replaces the whole page with "500 Something went wrong".
//   CDP_PORT=9223 node .claude/qa/scripts/QA-306-terminal-crashes-on-first-command-with-history-panel-open.mjs
// The open/closed state of the History panel is remembered, so the script closes it again at the end (a later run would crash straight away).
import { open } from './app.mjs';
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const panelOpen = async () => (await page.getByText('No commands executed yet').count()) + (await page.getByText('Command History', { exact: true }).count()) > 0;
const toggle = page.getByRole('button', { name: 'History' }).or(page.getByRole('tab', { name: 'History' })).first();
if (!(await panelOpen())) { await toggle.click(); await page.waitForTimeout(800); }
console.log('History panel open:', await panelOpen());
await page.getByPlaceholder(/Enter command/).fill('echo QA-306 probe');
await page.keyboard.press('Enter');
await page.waitForTimeout(2500);
const body = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const crashed = /Something went wrong/.test(body);
console.log(crashed ? 'BUG: the page was replaced by: ' + body.slice(0, 80) : 'ok: the command ran, page intact');
console.log('console:', JSON.stringify(app.errors.map((e) => e.split('\n')[0])));
console.log('shot', await app.shot(crashed ? 'QA-306-before-terminal-500-after-first-command-history-open' : 'QA-306-after-terminal-command-with-history-open'));
// leave the app as found: History panel closed
await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3500);
if (await panelOpen()) { await toggle.click(); await page.waitForTimeout(500); }
await app.done();
