// QA-309 observation: how often a freshly opened tab of a given PowerShell profile starts without shell integration (commands never complete).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-pwsh-tab-integration-rate.mjs "PowerShell Core" [tabs=5]   (dev instance 2). Opens N tabs one after another and closes each.
import { open, rpc, run, ensurePanel, newTab, closeTab } from './term-helpers.mjs';
const shell = process.argv[2] ?? 'PowerShell Core'; const n = Number(process.argv[3] ?? 5);
const app = await open('terminal');
const { page } = app;
await page.waitForTimeout(3500);
let bad = 0;
for (let i = 1; i <= n; i++) {
  const tab = await newTab(page, shell);
  await ensurePanel(page, true);
  await run(page, `echo qa309p-${i}-a`, 2200); await run(page, `echo qa309p-${i}-b`, 2200);
  await page.waitForTimeout(1500);
  const st = await rpc('load_command_history', { tabId: tab.id });
  const ok = st.length === 2 && st.every((s) => s.exit_code === 0 && (s.output || '').includes('qa309p'));
  if (!ok) bad++;
  console.log(`tab ${i} (${tab.shell}): ${ok ? 'ok' : 'NO INTEGRATION'} rows ${st.length} exit codes ${st.map((s) => s.exit_code ?? 'null').join(',')}`);
  await closeTab(page, tab);
}
console.log(`${shell}: ${bad} of ${n} fresh tabs without integration`);
await app.done();
