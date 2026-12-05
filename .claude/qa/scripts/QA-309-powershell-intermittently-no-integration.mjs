// QA-309: some page loads give a PowerShell tab whose commands never complete (blocks spin, History rows stay pending).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-309-powershell-intermittently-no-integration.mjs [loads=10]   (dev instance 2)
import { open, rpc, tabsOf, run, ensurePanel } from './term-helpers.mjs';
const loads = Number(process.argv[2] ?? 10);
const app = await open('terminal');
const { page } = app;
const [tab] = await tabsOf(page);
let bad = 0;
for (let i = 1; i <= loads; i++) {
  await page.evaluate(() => location.reload()); await page.waitForLoadState('load'); await page.waitForTimeout(3500);
  await ensurePanel(page, true);
  const tag = `qa-309-${Date.now() % 1000000}`;
  for (const c of [`echo ${tag}-a`, `echo ${tag}-b`]) await run(page, c, 1600);
  await page.waitForTimeout(2500);
  const mine = (await rpc('load_command_history', { tabId: tab.id })).filter((s) => s.command.includes(tag));
  const pending = mine.some((s) => s.exit_code == null);
  if (pending) { bad++; console.log(`load ${i}: BUG commands never completed (rows ${mine.length}, exit codes ${mine.map((s) => s.exit_code ?? 'null').join(',')})`, await app.shot('QA-309-after-powershell-no-integration-script')); }
  else console.log(`load ${i}: ok (rows ${mine.length})`);
}
console.log(`${bad} of ${loads} page loads had a PowerShell tab with no shell integration`);
await app.done();
