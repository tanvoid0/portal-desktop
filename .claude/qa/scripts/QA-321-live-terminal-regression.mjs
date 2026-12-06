// QA-321 live run, step F: typing, window resize to 1024x600 and back, History rows, console errors on the fix build (copy of QA-309-live-terminal-regression.mjs with QA-321 shot names).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-321-live-terminal-regression.mjs "Terminal 1"
import { open, tabsOf, ensurePanel, rows } from './term-helpers.mjs';
const title = process.argv[2] ?? 'Terminal 1';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(4500);
await page.locator(`[aria-label="Tab: ${title}"]`).click(); await page.waitForTimeout(2000);
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
const count = async (needle) => (await screen()).filter((l) => l.includes(needle)).length;
const type = async (s) => { await page.keyboard.type(s, { delay: 10 }); await page.keyboard.press('Enter'); };
await page.locator('.xterm:visible').first().click();
await type('echo qa321-typed-1'); await page.waitForTimeout(1800);
console.log('typing: marker lines on screen =', await count('qa321-typed-1'), '(2 = echoed command + its output)');
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 600, deviceScaleFactor: 1, mobile: false }); await page.waitForTimeout(2000);
await type('echo qa321-after-resize'); await page.waitForTimeout(1800);
console.log('resize 1024x600: marker lines =', await count('qa321-after-resize'));
console.log('shot', await app.shot('QA-321-after-terminal-regression-resized-1024x600'));
await cdp.send('Emulation.clearDeviceMetricsOverride'); await page.waitForTimeout(1500);
await type('echo qa321-after-restore'); await page.waitForTimeout(1800);
const lag = await count('qa321-after-restore'); await page.waitForTimeout(4000);
console.log('window restored: marker lines at +1.8s =', lag, ', at +5.8s =', await count('qa321-after-restore'), '(2 = echoed command + output)');
console.log('shot', await app.shot('QA-321-after-terminal-regression-window-restored'));
await page.locator('[title^="Blocks"]:visible, [title="Block view"]:visible').first().click({ timeout: 3000 }).catch(() => {});
await ensurePanel(page, true);
const rs = await rows(page); console.log('History rows visible:', rs.length, JSON.stringify(rs.slice(0, 3).map((r) => r.text.slice(0, 60))));
await app.done();
