// QA-337 live, round 3: same scenario as QA-337-live-away.mjs, plus HISTFILE unset in the tab (the owner's ~/.bash_history
// stays untouched) and an explicit check that the away command's History row no longer reads the hourglass / "Running".
//   CDP_PORT=9223 node <this file>
// Own Git Bash tab (QA fixture, closed at the end). Leaves its learned patterns for the caller to forget (prints ids).
import { open, newTab, closeTab, input, ensurePanel, rows, rpc } from './term-helpers.mjs';
import { unsetHistfile, toBlocksView, toTerminalView, watchToasts, toastLog } from './term-nohist.mjs';

for (const p of (await rpc('get_all_patterns', {})).filter((p) => JSON.stringify(p).includes('qa337'))) console.log('forgot earlier qa337 pattern', p.id, JSON.stringify(await rpc('forget_learned_pattern', { patternId: p.id })));
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));
await unsetHistfile(page);
await watchToasts(page);

const spinners = async () => page.locator('main').evaluate(() => {
  const out = [];
  document.querySelectorAll('[class*="animate-spin"]').forEach((e) => out.push('SPINNER:' + (e.closest('div')?.parentElement?.innerText || '').replace(/\s+/g, ' ').slice(0, 80)));
  return out;
});
const patternsHolding = async (s) => (await rpc('get_all_patterns', {})).filter((p) => JSON.stringify(p).includes(s)).map((p) => p.id);
const showHistory = async (label) => {
  await ensurePanel(page, true);
  const r = await rows(page);
  console.log(`--- History rows (${label}):`);
  for (const x of r.slice(0, 8)) console.log('  ', JSON.stringify(x));
  return r;
};

// 1. long command from the input bar
await input(page).fill('sleep 6; echo qa337-done-away');
await page.keyboard.press('Enter');
await page.waitForTimeout(1500);
await showHistory('1.5 s after Enter, still on /terminal (the hourglass is right here: it is running)');
console.log('spinners on screen:', JSON.stringify(await spinners()));

// 2. leave through the sidebar (no reload)
await page.locator('a[href="/projects"]').first().click();
const here = () => page.evaluate(() => location.pathname);
const tLeave = Date.now();
while ((await here()) !== '/projects' && Date.now() - tLeave < 15000) await page.waitForTimeout(100);
console.log('now at', await here(), 'after', Date.now() - tLeave, 'ms');
if ((await here()) !== '/projects') throw new Error('did not leave /terminal');
await page.waitForTimeout(8000);

// 3. come back
await page.locator('a[href="/terminal"]').first().click();
await page.waitForTimeout(6000);
console.log('back at', await here());
await page.locator(`[aria-label="Tab: ${tab.title}"]`).click().catch(() => {});
await page.waitForTimeout(2000);
console.log('spinners on screen after coming back:', JSON.stringify(await spinners()));
const back = await showHistory('after coming back');
const away = back.find((r) => (r.cmd ?? '').includes('qa337-done-away'));
console.log('AWAY ROW:', JSON.stringify(away ?? null));
console.log('away row shows hourglass (must be false):', away ? /⏳/.test(away.text) : '(row missing)');
console.log('patterns holding qa337-done-away (should be none):', JSON.stringify(await patternsHolding('qa337-done-away')));
console.log('shot', await app.shot('QA-337-after-away-row-ended-without-result'));

// the away row, opened
await page.locator('.command-history:visible button:has(code)').filter({ hasText: 'qa337-done-away' }).first().click();
await page.waitForTimeout(1500);
const dlg = await page.getByRole('dialog').first().innerText({ timeout: 4000 }).catch(() => '(no dialog)');
console.log('details dialog text:', JSON.stringify(dlg.replace(/\s+/g, ' ').slice(0, 300)));
console.log('dialog says Running (must be false):', /Running/.test(dlg), '| dialog says Ended without a result:', /Ended without a result/.test(dlg));
console.log('shot', await app.shot('QA-337-after-away-row-details-ended-without-result'));
await page.keyboard.press('Escape');
await page.waitForTimeout(500);

// 4. type a new command in the Terminal view
await toTerminalView(page);
await page.keyboard.type('echo qa337-typed-after', { delay: 15 });
await page.keyboard.press('Enter');
await page.waitForTimeout(3000);
const screenRows = (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').map((l) => l.replace(/ /g, ' ').trimEnd()).filter((l) => l.trim());
console.log('xterm tail:', JSON.stringify(screenRows.slice(-4)));
await toBlocksView(page);
const fin = await showHistory('after typing in the Terminal view');
console.log('typed row:', JSON.stringify(fin.find((r) => (r.cmd ?? '') === 'echo qa337-typed-after') ?? null));
console.log('away row now:', JSON.stringify(fin.find((r) => (r.cmd ?? '').includes('qa337-done-away')) ?? null));
console.log('patterns holding qa337-typed-after (should be one):', JSON.stringify(await patternsHolding('qa337-typed-after')));
console.log('PATTERN_IDS', JSON.stringify(await patternsHolding('qa337')));
console.log('toasts seen during the run:', JSON.stringify((await toastLog(page)).map((t) => t.text)));
console.log('shot', await app.shot('QA-337-after-typed-command-own-history-row-round3'));
await closeTab(page, tab);
await app.done();
