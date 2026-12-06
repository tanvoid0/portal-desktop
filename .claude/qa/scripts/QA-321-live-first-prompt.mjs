// QA-321 live run: what does a tab's terminal view show right after the shell started (no typing)? Prints the xterm rows with their row index (the first
// prompt must be at the top left), flags any cursor-report text (^[[1;1R, [1;1R, [2;1R, ...) in the screen and in the History rows' stored output, and shoots the view.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-first-prompt.mjs "Terminal 1" QA-321-after-first-prompt-powershell [reloadFirst=1]
import { open, rpc, tabsOf, ensurePanel } from './term-helpers.mjs';
const title = process.argv[2] ?? 'Terminal 1';
const shotName = process.argv[3] ?? 'QA-321-after-first-prompt';
const app = await open('terminal'); const { page } = app;
await page.waitForTimeout(3500);
if (process.argv[4] !== '0') { await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3500); }
const tab = (await tabsOf(page)).find((t) => t.title === title);
if (!tab) throw new Error('no such tab ' + title);
await page.locator(`[aria-label="Tab: ${title}"]`).click(); await page.waitForTimeout(2500);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(2500);
const rowsText = await page.locator('.xterm-rows:visible').first().evaluate((el) => [...el.children].map((r) => r.textContent.replace(/\u00a0/g, ' ')));
const firstIdx = rowsText.findIndex((r) => r.trim());
console.log(`tab ${title} (${tab.shell}): ${rowsText.length} rows, first non-empty row index ${firstIdx} (0 = top)`);
rowsText.slice(0, 6).forEach((r, i) => console.log(`  row ${i}: ${JSON.stringify(r.trimEnd())}`));
const stray = /\^\[\[|\x1b\[\d+;\d+R|\[\d+;\d+R|\d+;\d+R/;
console.log('stray cursor-report text on screen:', rowsText.filter((r) => stray.test(r)).length ? JSON.stringify(rowsText.filter((r) => stray.test(r))) : 'none');
console.log('shot', await app.shot(shotName));
// History rows: type one command, then read the stored rows (command + output) and the visible panel text.
await page.locator('[title^="Blocks"]:visible, [title="Block view"]:visible').first().click({ timeout: 3000 }).catch(() => {});
await ensurePanel(page, true);
const hist = (await rpc('load_command_history', { tabId: tab.id })) || [];
const bad = hist.filter((h) => stray.test(JSON.stringify(h)));
console.log(`History rows stored for the tab: ${hist.length}; with cursor-report text: ${bad.length}`, bad.slice(0, 2).map((h) => JSON.stringify(h).slice(0, 200)));
const panel = await page.locator('.command-history:visible').first().innerText().catch(() => '');
console.log('History panel shows stray text:', stray.test(panel) ? 'YES ' + JSON.stringify(panel.slice(0, 200)) : 'no');
await app.done();
