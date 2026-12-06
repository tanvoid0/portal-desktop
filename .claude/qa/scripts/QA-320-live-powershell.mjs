// QA-320 live run, steps A (twice in a row, empty prompt), B (History / blocks after an interrupt) and C (hook regression) in one PowerShell tab.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-320-live-powershell.mjs "Terminal 1" [shotPrefix=QA-320-after-powershell]
import { open, rpc, tabsOf, run, ensurePanel, rows } from './term-helpers.mjs';
const title = process.argv[2] ?? 'Terminal 1';
const shot = process.argv[3] ?? 'QA-320-after-powershell';
const app = await open('terminal'); const { page } = app; await page.waitForTimeout(4500);
await page.locator(`[aria-label="Tab: ${title}"]`).click(); await page.waitForTimeout(2500);
const tab = (await tabsOf(page)).find((t) => t.title === title);
console.log('tab', JSON.stringify(tab));
await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click(); await page.waitForTimeout(1200);
const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').filter((l) => l.trim());
const seen = async (needle) => (await screen()).some((l) => l.trim() === needle);
const prompts = async () => (await screen()).filter((l) => /^PS [A-Z]:\\.*>/.test(l.trim())).length;
const type = async (s) => { await page.keyboard.type(s, { delay: 10 }); await page.keyboard.press('Enter'); };
const sleep = (ms) => page.waitForTimeout(ms);
await page.locator('.xterm:visible').first().click();
// A1: Ctrl+C twice in a row on one command, then a normal command
await type('ping -n 30 127.0.0.1'); await sleep(2500);
await page.keyboard.press('Control+C'); await sleep(250); await page.keyboard.press('Control+C'); await sleep(2500);
await type('echo qa320-twice'); await sleep(2000);
console.log('A: ping, Ctrl+C twice in a row, next command ran =', await seen('qa320-twice'));
// A2: Ctrl+C at an empty prompt
const p0 = await prompts();
await page.keyboard.press('Control+C'); await sleep(1500);
const p1 = await prompts();
await type('echo qa320-empty'); await sleep(2000);
console.log(`A: Ctrl+C at an empty prompt: prompts on screen ${p0} -> ${p1}, next command ran =`, await seen('qa320-empty'));
console.log('shot', await app.shot(shot + '-terminal-view-after-interrupts'));
// B / C: blocks and History through the block view
await page.locator('[title^="Blocks"]:visible, [title="Block view"]:visible').first().click({ timeout: 3000 }).catch(() => console.log('no block view toggle found'));
await sleep(1000);
await run(page, 'echo a', 2500);
await run(page, 'Get-Item C:\\nope', 2500);
await run(page, 'Get-Process | Select-Object -First 1', 2500);
await run(page, 'echo b', 2500);
await ensurePanel(page, true);
console.log('spinners visible (animate-spin):', await page.locator('.animate-spin:visible').count());
console.log('shot', await app.shot(shot + '-blocks-and-history'));
const hist = (await rpc('load_command_history', { tabId: tab.id })) || [];
console.log('history rows for the tab:', hist.length, '| fields:', hist[0] ? Object.keys(hist[0]).join(',') : '-');
const brief = (s) => ({ cmd: s.command, exit: s.exit_code ?? 'PENDING', dur: s.duration_ms ?? s.duration ?? null, outLen: (s.output ?? '').length, finished: s.finished_at ?? s.end_time ?? null });
for (const c of ['ping -n 30 127.0.0.1', 'echo a', 'Get-Item C:\\nope', 'Get-Process | Select-Object -First 1', 'echo b', 'echo qa320-twice', 'echo qa320-empty']) {
  const mine = hist.filter((s) => s.command === c);
  console.log(JSON.stringify(c), '->', mine.length ? JSON.stringify(mine.map(brief)) : 'NO ROW');
}
const rs = await rows(page);
console.log('History panel rows visible:', rs.length, JSON.stringify(rs.slice(0, 7).map((r) => r.text.slice(0, 90))));
await app.done();
