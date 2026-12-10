// Probe: after an Actions run fails into the failure card, how long does the panel stay "Running…" / "Loading history…"?
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-218-timing-probe.mjs "<project>" "<item title>"
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const [projectName = 'QA run details long path', title = 'QA Fan Missing'] = process.argv.slice(2);
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = (await invoke('get_all_projects')).find((p) => p.name === projectName);
const timeInvoke = async (cmd, args) => {
  const t = Date.now();
  await invoke(cmd, args);
  return Date.now() - t;
};
console.log('get_recent_script_executions(limit 60) ms:', await timeInvoke('get_recent_script_executions', { limit: 60 }));
await page.goto(new URL(`/projects/${project.id}?tab=actions&sub=catalog`, page.url()).href);
const t = page.locator('main').getByText(title, { exact: true }).filter({ visible: true }).first();
await t.waitFor({ timeout: 60000 });
await page.waitForTimeout(800);
const t0 = Date.now();
await t.locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]').getByRole('button', { name: 'Run', exact: true }).click();
let seen = {};
for (let i = 0; i < 160; i++) {
  await page.waitForTimeout(250);
  const s = await page.evaluate(() => {
    const m = document.querySelector('main').innerText;
    return { running: /Running…/.test(m), loadingHistory: /Loading history/.test(m), card: /Diagnose|Last run/.test(m) };
  });
  const ms = Date.now() - t0;
  if (s.card && !seen.card) seen.card = ms;
  if (s.running && !seen.runningStart) seen.runningStart = ms;
  if (!s.running && seen.runningStart && !seen.runningGone) seen.runningGone = ms;
  if (!s.loadingHistory && s.card && !seen.historyLoaded) seen.historyLoaded = ms;
  if (seen.runningGone && seen.historyLoaded) break;
}
console.log('ms after click:', JSON.stringify(seen));
await app.done();
