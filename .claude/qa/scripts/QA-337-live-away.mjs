// QA-337 live: a command started in the Terminal, then the Terminal page is left for ~8 s and come back to.
//   CDP_PORT=9223 node <this file>
// Own Git Bash tab (QA fixture, closed at the end). Leaves its learned patterns for the caller to forget (prints ids).
import { open, newTab, closeTab, input, ensurePanel, rows, rpc } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/term-helpers.mjs';

// start clean: forget any earlier qa337 test patterns (mine only)
for (const p of (await rpc('get_all_patterns', {})).filter((p) => JSON.stringify(p).includes('qa337'))) console.log('forgot earlier qa337 pattern', p.id, JSON.stringify(await rpc('forget_learned_pattern', { patternId: p.id })));
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3000);
const tab = await newTab(page, 'Git Bash');
console.log('tab', JSON.stringify(tab));

const blocks = async () => page.locator('main').evaluate(() => {
  // the Command Blocks panel: every card with a status icon; report text and whether a spinner is present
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
};

// 1. start the long command in the input bar (blocks view)
await input(page).fill('sleep 6; echo qa337-done-away');
await page.keyboard.press('Enter');
await page.waitForTimeout(1500);
await showHistory('1.5 s after Enter, still on /terminal');
console.log('spinners on screen:', JSON.stringify(await blocks()));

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
console.log('spinners on screen after coming back:', JSON.stringify(await blocks()));
await showHistory('after coming back');
console.log('patterns holding qa337-done-away (should be none):', JSON.stringify(await patternsHolding('qa337-done-away')));
console.log('shot', await app.shot('QA-337-after-away-command-stops-pending'));

// the away row, opened: what does the details dialog say about it?
await page.locator('.command-history:visible button:has(code)').filter({ hasText: 'qa337-done-away' }).first().click();
await page.waitForTimeout(1500);
const dlg = await page.getByRole('dialog').first().innerText({ timeout: 4000 }).catch(() => '(no dialog)');
console.log('details dialog text:', JSON.stringify(dlg.replace(/\s+/g, ' ').slice(0, 220)));
console.log('shot', await app.shot('QA-337-after-away-row-details-says-running'));
console.log('page says Status ... Running:', /Status:\s*\S*\s*Running/.test(await page.locator('body').innerText()));
await page.keyboard.press('Escape');
await page.waitForTimeout(500);

// 4. type a new command in the Terminal view
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
await page.waitForTimeout(2000);
await page.locator('.xterm:visible').first().click();
await page.keyboard.type('echo qa337-typed-after', { delay: 15 });
await page.keyboard.press('Enter');
await page.waitForTimeout(3000);
const screenRows = (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').map((l) => l.replace(/\u00a0/g, ' ').trimEnd()).filter((l) => l.trim());
console.log('xterm tail:', JSON.stringify(screenRows.slice(-4)));
await page.locator('[title="Blocks view"]:visible, [title^="Command blocks"]:visible').first().click().catch(() => {});
await page.waitForTimeout(1000);
await showHistory('after typing in the Terminal view');
console.log('patterns holding qa337-typed-after (should be one):', JSON.stringify(await patternsHolding('qa337-typed-after')));
console.log('PATTERN_IDS', JSON.stringify([...(await patternsHolding('qa337'))]));
console.log('shot', await app.shot('QA-337-after-typed-command-own-history-row'));
await closeTab(page, tab);
await app.done();
