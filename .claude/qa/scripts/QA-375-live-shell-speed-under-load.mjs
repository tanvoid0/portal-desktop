// QA-375 side check: how fast does Git Bash itself run 28 echo lines under CPU load when they arrive in ONE write
// (one invoke, nothing for the app's input queue to coalesce)? Separates "the shell is slow under load" from "keys queue up".
//   CDP_PORT=9223 node <this file> [loops=16] [lines=28]
// Own Git Bash tab (closed at the end), HISTFILE unset, own node busy loops (killed in finally).
import { spawn } from 'node:child_process';
import { open, newTab, closeTab } from './term-helpers.mjs';
import { unsetHistfile } from './term-nohist.mjs';
const [nLoops = '16', nLines = '28'] = process.argv.slice(2);
const loops = [];
const stop = () => { for (const p of loops) { try { p.kill(); } catch { /* gone */ } } loops.length = 0; };
process.on('exit', stop);
let app, tab, page;
try {
  app = await open('terminal');
  page = app.page;
  await page.waitForTimeout(3000);
  tab = await newTab(page, 'Git Bash');
  await unsetHistfile(page, false);
  const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').map((l) => l.replace(/ /g, ' ').trimEnd());
  for (let i = 0; i < Number(nLoops); i++) loops.push(spawn(process.execPath, ['-e', 'while(true){}'], { stdio: 'ignore' }));
  await page.waitForTimeout(1500);
  const lines = Array.from({ length: Number(nLines) }, (_, i) => `echo qa375-shell-${String(i + 1).padStart(2, '0')}`);
  const last = lines[lines.length - 1].replace(/^echo /, '');
  await page.keyboard.insertText(lines.join('\r') + '\r'); // one paste = one onData = one write
  const t0 = Date.now();
  let lag = null;
  while (Date.now() - t0 < 60000) { if ((await screen()).some((l) => l.trim() === last)) { lag = Date.now() - t0; break; } await page.waitForTimeout(100); }
  stop();
  console.log(`${nLines} lines in one write under ${nLoops} busy loops: last line on screen after`, lag, 'ms (the shell alone; no key-by-key queue involved)');
} finally {
  stop();
  try { if (tab) await closeTab(page, tab); } catch (e) { console.log('close tab failed', e.message); }
  await app?.done();
}
