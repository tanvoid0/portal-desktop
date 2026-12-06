// QA-309 live run: the page of a fresh app start (no navigation, no reload): does the restored active tab's shell run?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-live-restart-check.mjs [shotName]
// Start the instance-2 exe with the Terminal page open at start (the route is remembered), then run this. It attaches without navigating.
import './app.mjs'; // side effect: the in-memory Playwright patch for WebView2 shared workers
import { mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rpc, tabsOf, run, ensurePanel } from './term-helpers.mjs';
import { allProcs, describeShell } from './QA-309-live-procs.mjs';
const { chromium } = await import('@playwright/test');
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.CDP_PORT ?? '9223'}`, { timeout: 20000 });
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
console.log('url', page.url());
await page.waitForTimeout(2000);
// The app starts on the home route, not on the Terminal: go there by the sidebar (a client-side navigation, no page load), so the terminal is the first one of this page load.
if (!page.url().includes('/terminal')) { await page.getByRole('link', { name: 'Terminal', exact: true }).first().click(); await page.waitForTimeout(5000); console.log('navigated to', page.url()); }
const tabs = await tabsOf(page);
const activeTitle = await page.evaluate(() => JSON.parse(localStorage.getItem('portal-terminal-state')).activeTabId);
console.log('tabs', JSON.stringify(tabs.map((t) => `${t.title}:${t.shell}`)), 'active', activeTitle);
const tab = tabs.find((t) => t.id === activeTitle) ?? tabs[0];
await ensurePanel(page, true);
const tag = `qa-309-restart-${Date.now() % 1000000}`;
for (const c of [`echo ${tag}-a`, `echo ${tag}-b`]) await run(page, c, 1800);
await page.waitForTimeout(2500);
const mine = ((await rpc('load_command_history', { tabId: tab.id })) || []).filter((s) => s.command.includes(tag));
const ok = mine.length === 2 && mine.every((s) => s.exit_code === 0);
const procs = ((await rpc('get_terminal_processes')) || []).filter((p) => p.tab_id === tab.id);
const os = allProcs();
console.log(`restart check, tab "${tab.title}" (${tab.shell}): ${ok ? 'ok' : 'STALLED rows=' + mine.length + ' exit=' + mine.map((s) => s.exit_code ?? 'null').join(',')}`);
console.log('processes for the tab:', procs.map((p) => (p.pid ? describeShell(p.pid, os) : 'no pid')).join(' | '));
if (process.argv[2]) {
  const dir = fileURLToPath(new URL('../shots/', import.meta.url)); mkdirSync(dir, { recursive: true });
  let path = `${dir}${process.argv[2]}.png`; for (let i = 2; existsSync(path); i++) path = `${dir}${process.argv[2]}-${i}.png`;
  await page.screenshot({ path }); console.log('shot', path);
}
console.log(errors.length ? 'console errors:\n- ' + errors.join('\n- ') : 'console errors: none');
await browser.close();
