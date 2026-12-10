// QA-336 live: type 28 distinct lines fast into a Git Bash Terminal-view tab under CPU load, compare what ran with what was typed.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-336-live-order-under-load.mjs [load|noload] [minDelayMs] [maxDelayMs] [lines]
// Starts its own node busy loops (killed in finally), its own Git Bash tab (closed at the end), HISTFILE unset so the owner's ~/.bash_history is not touched.
import { spawn } from 'node:child_process';
import os from 'node:os';
import { open, newTab, closeTab, rpc } from './term-helpers.mjs';
const [mode = 'load', minD = '15', maxD = '40', nLines = '28'] = process.argv.slice(2);
const loops = [];
const stop = () => { for (const p of loops) { try { p.kill(); } catch {} } loops.length = 0; };
process.on('exit', stop);
const cpuPct = async () => { const a = os.cpus(); await new Promise((r) => setTimeout(r, 500)); const b = os.cpus(); let idle = 0, tot = 0; a.forEach((c, i) => { const d = Object.fromEntries(Object.keys(c.times).map((k) => [k, b[i].times[k] - c.times[k]])); idle += d.idle; tot += Object.values(d).reduce((x, y) => x + y, 0); }); return Math.round(100 - (100 * idle) / tot); };
let app;
try {
  app = await open('terminal');
  const { page } = app;
  await page.waitForTimeout(3000);
  const tab = await newTab(page, 'Git Bash');
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
  await page.waitForTimeout(2000);
  await page.locator('.xterm:visible').first().click();
  await page.waitForTimeout(500);
  const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').map((l) => l.replace(/ /g, ' ').trimEnd());
  await page.keyboard.type('unset HISTFILE; clear', { delay: 10 }); await page.keyboard.press('Enter'); await page.waitForTimeout(1200);
  console.log('cpu before load %:', await cpuPct());
  if (mode === 'load') {
    for (let i = 0; i < os.cpus().length; i++) loops.push(spawn(process.execPath, ['-e', 'while(true){}'], { stdio: 'ignore' }));
    await page.waitForTimeout(1500);
    console.log('started', loops.length, 'node busy loops; cpu with load %:', await cpuPct());
  }
  const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const rnd = (n) => Array.from({ length: n }, () => alnum[Math.floor(Math.random() * alnum.length)]).join('');
  const typed = Array.from({ length: Number(nLines) }, (_, i) => `echo qa336-${String(i + 1).padStart(2, '0')}-${rnd(8)}`);
  const cpuDuring = [];
  for (const line of typed) {
    for (const ch of line) { await page.keyboard.type(ch); await page.waitForTimeout(Number(minD) + Math.random() * (Number(maxD) - Number(minD))); }
    await page.keyboard.press('Enter');
    await page.waitForTimeout(Number(minD) + Math.random() * (Number(maxD) - Number(minD)));
  }
  if (mode === 'load') cpuDuring.push(await cpuPct());
  stop();
  await page.waitForTimeout(3000);
  console.log('cpu measured right after typing (load still on until just now) %:', cpuDuring.join(','));
  // what bash says it ran: write its history to a file and compare in node
  const OUT = 'C:/Users/tanvo/AppData/Local/Temp/claude/s/133278036098/scratchpad/qa336-history.txt';
  const OUTB = '/c/Users/tanvo/AppData/Local/Temp/claude/s/133278036098/scratchpad/qa336-history.txt';
  await page.keyboard.type(, { delay: 5 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  const { readFileSync } = await import('node:fs');
  const ranLines = readFileSync(OUT, 'utf8').split(/?
/).map((l) => l.trim()).filter(Boolean);
  const scrambled = typed.filter((t) => !ranLines.includes(t));
  const extra = ranLines.filter((r) => !typed.includes(r));
  console.log('typed', typed.length, 'lines; bash ran', ranLines.length, 'echo qa336 lines');
  console.log('typed lines NOT run verbatim:', JSON.stringify(scrambled));
  console.log('run lines that were never typed:', JSON.stringify(extra));
  console.log('order of run lines matches typing order:', JSON.stringify(ranLines.filter((r) => typed.includes(r))) === JSON.stringify(typed.filter((t) => ranLines.includes(t))));
  const lines = await screen();
  console.log('command-not-found / syntax errors on screen:', lines.filter((l) => /command not found|syntax error|No such file/.test(l)).length);
  const sh = await app.shot(`QA-336-after-28-lines-${mode}`);
  console.log('shot', sh);
  // Portal's own record: History rows + learning events from the rpc daemon
  let events = [], pats = [];
  try { events = await rpc('get_recent_events', { limit: 500 }); } catch (e) { console.log('events rpc failed', e.message); }
  try { pats = await rpc('get_all_patterns', {}); } catch (e) { console.log('patterns rpc failed', e.message); }
  const evS = (Array.isArray(events) ? events : []).map((e) => JSON.stringify(e));
  const patS = (Array.isArray(pats) ? pats : []).map((e) => JSON.stringify(e));
  console.log('learning patterns holding qa336:', patS.filter((s) => s.includes('qa336')).length, '; events holding qa336:', evS.filter((s) => s.includes('qa336')).length);
  const patterns = (Array.isArray(pats) ? pats : []).filter((p) => JSON.stringify(p).includes('qa336'));
  const learnedCmds = patterns.map((p) => JSON.stringify(p).match(/echo qa336-\d\d-[a-z0-9]+/)?.[0]).filter(Boolean);
  const unlearnedTyped = typed.filter((t) => !learnedCmds.includes(t));
  const learnedNotTyped = learnedCmds.filter((c) => !typed.includes(c));
  console.log('typed but not learned verbatim:', JSON.stringify(unlearnedTyped), '| learned but never typed:', JSON.stringify(learnedNotTyped));
  console.log('PATTERN_IDS', JSON.stringify(patterns.map((p) => p.id)));
  await closeTab(page, tab);
} finally { stop(); await app?.done(); }
