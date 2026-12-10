// QA-336 live: type N distinct lines fast into a Git Bash Terminal-view tab under CPU load, compare what ran with what was typed.
//   CDP_PORT=9223 node <this file> [load|noload] [minDelayMs] [maxDelayMs] [lines] [loops]
// Starts its own node busy loops (killed in finally), its own Git Bash tab (closed at the end), HISTFILE unset so the
// owner's ~/.bash_history is not touched. bash's in-memory history is written to a file and compared in node.
import { spawn } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { open, newTab, closeTab, rpc } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/term-helpers.mjs';
const [mode = 'load', minD = '15', maxD = '40', nLines = '28', nLoops = String(os.cpus().length)] = process.argv.slice(2);
const OUT = os.tmpdir().split('\\').join('/') + '/qa336h.txt';
const OUTB = '/tmp/qa336h.txt';
const loops = [];
const stop = () => { for (const p of loops) { try { p.kill(); } catch { /* already gone */ } } loops.length = 0; };
process.on('exit', stop);
const cpuPct = async () => {
  const a = os.cpus();
  await new Promise((r) => setTimeout(r, 500));
  const b = os.cpus();
  let idle = 0, tot = 0;
  a.forEach((c, i) => { const d = Object.fromEntries(Object.keys(c.times).map((k) => [k, b[i].times[k] - c.times[k]])); idle += d.idle; tot += Object.values(d).reduce((x, y) => x + y, 0); });
  return Math.round(100 - (100 * idle) / tot);
};
let app, tab, page;
try {
  rmSync(OUT, { force: true });
  app = await open('terminal');
  page = app.page;
  await page.waitForTimeout(3000);
  tab = await newTab(page, 'Git Bash');
  await page.locator('[title="Terminal view (interactive apps)"]:visible').first().click();
  await page.waitForTimeout(2000);
  await page.locator('.xterm:visible').first().click();
  await page.waitForTimeout(500);
  const screen = async () => (await page.locator('.xterm-rows:visible').first().innerText().catch(() => '')).split('\n').map((l) => l.replace(/\u00a0/g, ' ').trimEnd());
  await page.keyboard.type('unset HISTFILE; clear', { delay: 10 });
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1200);
  console.log('cpu before load %:', await cpuPct());
  if (mode === 'load') {
    for (let i = 0; i < Number(nLoops); i++) loops.push(spawn(process.execPath, ['-e', 'while(true){}'], { stdio: 'ignore' }));
    await page.waitForTimeout(1500);
    console.log('started', loops.length, 'node busy loops; cpu with load %:', await cpuPct());
  }
  const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const rnd = (n) => Array.from({ length: n }, () => alnum[Math.floor(Math.random() * alnum.length)]).join('');
  const typed = Array.from({ length: Number(nLines) }, (_, i) => `echo qa336-${String(i + 1).padStart(2, '0')}-${rnd(8)}`);
  writeFileSync(os.tmpdir() + '/qa336-typed.txt', typed.join('\n'));
  const pause = () => page.waitForTimeout(Number(minD) + Math.random() * (Number(maxD) - Number(minD)));
  const t0 = Date.now();
  for (const line of typed) {
    for (const ch of line) { await page.keyboard.type(ch); await pause(); }
    await page.keyboard.press('Enter');
    await pause();
  }
  const typingMs = Date.now() - t0;
  const cpuDuring = mode === 'load' ? await cpuPct() : null;
  stop();
  console.log('typing took', typingMs, 'ms; cpu at end of typing (load on during the sample) %:', cpuDuring);
  // how long until the screen has caught up with what was typed
  const lastToken = typed[typed.length - 1].replace(/^echo /, '');
  const tEnd = Date.now();
  let lag = null;
  while (Date.now() - tEnd < 400000) {
    if ((await screen()).some((l) => l.trim() === lastToken)) { lag = Date.now() - tEnd; break; }
    await page.waitForTimeout(250);
  }
  console.log('last typed line was echoed/run on screen', lag, 'ms after the last key was sent');
  await page.waitForTimeout(1000);
  await page.keyboard.type(`history | sed 's/^ *[0-9]* *//' | grep '^echo qa336' > ${OUTB}`, { delay: 5 });
  await page.keyboard.press('Enter');
  for (let i = 0; i < 240; i++) { try { if (readFileSync(OUT, 'utf8').trim()) break; } catch { /* not yet */ } await page.waitForTimeout(500); }
  const ranLines = readFileSync(OUT, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const scrambled = typed.filter((t) => !ranLines.includes(t));
  const extra = ranLines.filter((r) => !typed.includes(r));
  console.log('typed', typed.length, 'lines; bash ran', ranLines.length, 'echo qa336 lines');
  console.log('typed lines NOT run verbatim:', JSON.stringify(scrambled));
  console.log('run lines that were never typed:', JSON.stringify(extra));
  console.log('same lines in the same order:', JSON.stringify(ranLines) === JSON.stringify(typed));
  const lines = await screen();
  console.log('command-not-found / syntax errors visible on screen:', lines.filter((l) => /command not found|syntax error|No such file/.test(l)).length);
  console.log('shot', await app.shot(`QA-336-after-28-lines-${mode}`));
  // Portal's own record: learning patterns from the rpc daemon (instance 2's own DB)
  await page.waitForTimeout(1500);
  const pats = await rpc('get_all_patterns', {});
  const patterns = (Array.isArray(pats) ? pats : []).filter((p) => JSON.stringify(p).includes('qa336'));
  const learned = patterns.map((p) => JSON.stringify(p).match(/echo qa336-\d\d-[a-z0-9]+/)?.[0]).filter(Boolean);
  console.log('learning patterns holding qa336:', patterns.length, '| typed but not learned verbatim:', JSON.stringify(typed.filter((t) => !learned.includes(t))), '| learned but never typed:', JSON.stringify(learned.filter((c) => !typed.includes(c))));
  console.log('PATTERN_IDS', JSON.stringify(patterns.map((p) => p.id)));
} finally {
  stop();
  try { if (tab) await closeTab(page, tab); } catch (e) { console.log('close tab failed', e.message); }
  await app?.done();
}
