// NOT the QA-382 issue (that is the toast naming the id; repro in the issue). Unfiled probe: after the Overview Test run has FINISHED, how long does the row keep showing "Running" + Stop? (seen transiently 3 times, not reproduced on demand)
//   CDP_PORT=9223 node .claude/qa/scripts/QA-382.mjs
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details');
await page.goto(new URL(`/projects/${p.id}`, page.url()).href);
await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
const row = () => page.locator('main').getByText('Test', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
const text = async () => (await row().innerText()).replace(/\s+/g, ' ').replace('Test — checks that the code still works ', '');
await row().getByRole('button', { name: 'Run', exact: true }).click();
await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText('Test failed').waitFor({ timeout: 90000 });
const t0 = Date.now();
let shotDone = false;
for (let i = 0; i < 24; i++) {
  const t = await text();
  console.log(`+${String(Date.now() - t0).padStart(5)} ms : ${t}`);
  if (/Running/.test(t) && !shotDone && Date.now() - t0 > 2500) {
    shotDone = true;
    console.log('shot', await app.shot('QA-382-before-row-running-after-run-finished'));
  }
  if (!/Running/.test(t) && i > 3) break;
  await page.waitForTimeout(1000);
}
const runs = await invoke('get_recent_script_executions', { limit: 3 });
console.log('newest runs:', runs.map((r) => `${r.status}:${r.command}`).join(' | '));
await app.done();
