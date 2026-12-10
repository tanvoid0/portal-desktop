// Runs a fixture item from the project's Actions catalog, waits for the run(s) to finish and checks the
// STORED output of every new run (via get_script_execution): order of the O/E-numbered lines, duplicates.
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node .claude/qa/scripts/QA-216-run.mjs "<project>" "<item title>" [maxWaitSec]
// e.g.  ... "QA run details" "QA Mix Ok"
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const [projectName = 'QA run details', title = 'QA Mix Ok', maxWait = '90'] = process.argv.slice(2);
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = (await invoke('get_all_projects')).find((p) => p.name === projectName);
if (!project) throw new Error(`no project ${projectName}`);
const recent = async () =>
  (await invoke('get_recent_script_executions', { limit: 60 })).filter((e) =>
    (e.working_directory ?? e.workingDirectory ?? '').replace(/\\/g, '/').startsWith(project.path)
  );
const before = new Set((await recent()).map((e) => e.id));

await page.goto(new URL(`/projects/${project.id}?tab=actions&sub=catalog`, page.url()).href);
const t = page.locator('main').getByText(title, { exact: true }).filter({ visible: true }).first();
await t.waitFor({ timeout: 60000 });
await page.waitForTimeout(800);
await t.locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]').getByRole('button', { name: 'Run', exact: true }).click();
console.log(`clicked Run on "${title}"`);
const deadline = Date.now() + Number(maxWait) * 1000;
let fresh = [];
for (;;) {
  await page.waitForTimeout(1500);
  fresh = (await recent()).filter((e) => !before.has(e.id));
  const active = fresh.filter((e) => ['pending', 'queued', 'running'].includes(e.status));
  if (fresh.length && !active.length) break;
  if (Date.now() > deadline) {
    console.log('TIMEOUT waiting; statuses:', fresh.map((e) => e.status));
    break;
  }
}
await page.waitForTimeout(1500);
for (const e of fresh) {
  const full = await invoke('get_script_execution', { executionId: e.id });
  const out = full?.output ?? '';
  const tags = [...out.matchAll(/^([OE])(\d{5}) /gm)].map((m) => Number(m[2]));
  const asc = tags.every((n, i) => i === 0 || n > tags[i - 1]);
  console.log(
    `run ${e.id} cmd="${full?.command}" status=${full?.status} exit=${full?.exit_code ?? full?.exitCode} ` +
      `outputLines=${out.split('\n').filter(Boolean).length} numbered=${tags.length} ascending=${asc} dupes=${tags.length - new Set(tags).size} ` +
      `error=${JSON.stringify((full?.error ?? '').slice(0, 120))}`
  );
  if (!tags.length) console.log('  output:', JSON.stringify(out.slice(0, 400)));
  else if (!asc) console.log('  first out-of-order tag:', tags.find((n, i) => i > 0 && n <= tags[i - 1]), 'at index', tags.findIndex((n, i) => i > 0 && n <= tags[i - 1]));
}
console.log('NEWIDS ' + fresh.map((e) => e.id).join(' '));
await app.done();
