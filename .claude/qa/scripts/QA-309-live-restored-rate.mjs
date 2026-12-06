// QA-309 live run: does a tab that exists at page load start its shell? N page loads of one tab, optionally with the
// registration of the `terminal-output` listener held back on purpose (the widened race from the issue's "How to verify live").
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-restored-rate.mjs "Terminal 2" 15 [delayMs=0] [label=plain] [cleanEvery=5]
// Dev instance 2 only (CDP 9223, rpc 18422). A load is STALLED when the two typed commands never complete; the shell's pid, threads and
// handles are printed (a dead shell is 1 thread / ~25 handles / no child) and the page is shot. Leftover shells of the instance (QA-311)
// are killed every `cleanEvery` loads, only ones below the instance-2 exe.
import { readFileSync } from 'node:fs';
import { open, rpc, tabsOf, run, ensurePanel } from './term-helpers.mjs';
import { allProcs, instanceExePid, descendants, describeShell, killInstanceShells, isShell } from './QA-309-live-procs.mjs';

const title = process.argv[2];
const loads = Number(process.argv[3] ?? 10);
const delay = Number(process.argv[4] ?? 0);
const label = process.argv[5] ?? (delay ? `delayed-${delay}` : 'plain');
const cleanEvery = Number(process.argv[6] ?? 5);

const initScript = (ms) => readFileSync(new URL('./QA-309-live-delay-listen.init.js', import.meta.url), 'utf8').replaceAll('__DELAY__', String(ms));

const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
const tab = (await tabsOf(page)).find((t) => t.title === title);
if (!tab) throw new Error('no such tab: ' + title);
console.log(`[${label}] tab ${JSON.stringify(tab)} delay=${delay}ms loads=${loads}`);

if (delay > 0) await page.addInitScript(initScript(delay));
// Make the tab under test the active one, so the next page load restores it as the first terminal of the page.
await page.locator(`[aria-label="Tab: ${tab.title}"]`).click();
await page.waitForTimeout(2500);

let stalled = 0;
const results = [];
for (let i = 1; i <= loads; i++) {
  if (cleanEvery > 0 && (i - 1) % cleanEvery === 0 && i > 1) {
    const k = killInstanceShells([]);
    console.log(`  (cleanup before load ${i}: ${k.killed} leftover shell processes below exe ${k.root})`);
  }
  const before = new Set(((await rpc('get_terminal_processes')) || []).map((p) => p.id));
  await page.reload(); await page.waitForLoadState('load'); await page.waitForTimeout(3500 + delay);
  await page.locator(`[aria-label="Tab: ${tab.title}"]`).click(); await page.waitForTimeout(1500);
  await ensurePanel(page, true);
  const tag = `qa-309-${Date.now() % 1000000}`;
  for (const c of [`echo ${tag}-a`, `echo ${tag}-b`]) await run(page, c, 1800);
  await page.waitForTimeout(2500);
  const mine = ((await rpc('load_command_history', { tabId: tab.id })) || []).filter((s) => s.command.includes(tag));
  const ok = mine.length === 2 && mine.every((s) => s.exit_code === 0);
  const procs = ((await rpc('get_terminal_processes')) || []).filter((p) => p.tab_id === tab.id && !before.has(p.id));
  const os = allProcs();
  const desc = procs.map((p) => (p.pid ? describeShell(p.pid, os) : 'no pid')).join(' | ') || 'no new process for the tab';
  const ev = delay > 0 ? await page.evaluate(() => JSON.stringify(window.__qa309 ? { wrapped: window.__qa309.wrapped, events: window.__qa309.events, ipc: window.__qa309.ipc.slice(0, 3) } : null)).catch(() => 'n/a') : '';
  const line = `load ${i}: ${ok ? 'ok' : 'STALLED rows=' + mine.length + ' exit=' + mine.map((s) => s.exit_code ?? 'null').join(',')} | new processes for tab: ${procs.length} | ${desc}${ev ? ' | ' + ev : ''}`;
  console.log(line);
  results.push({ load: i, ok, procs: procs.map((p) => p.pid), desc });
  if (!ok) {
    stalled++;
    const safe = title.replace(/\s+/g, '').toLowerCase();
    console.log('  shot', await app.shot(`QA-309-${label}-stalled-${safe}-load${i}`));
  }
}
console.log(`[${label}] "${title}": ${stalled} of ${loads} page loads STALLED (commands never completed)`);
await app.done();
