// QA-327 live step 2: run each fixture item from the Actions catalog and read what the process printed.
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node <this file> [item title ...]
// Items: "QA Root" (control, no cwd/env), "QA Where" (cwd+env), "QA Plain WF", "QA Fan WF".
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const items = process.argv.slice(2);
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = (await invoke('get_all_projects')).find((p) => p.name === 'QA cwd env');
if (!project) throw new Error('run QA-327-setup.mjs first');
const url = (sub) => new URL(`/projects/${project.id}?tab=actions${sub ? `&sub=${sub}` : ''}`, page.url()).href;
const main = () => page.locator('main');

for (const title of items) {
  console.log(`\n== ${title}`);
  await page.goto(url(''));
  const t = main().getByText(title, { exact: true }).filter({ visible: true }).first();
  await t.waitFor({ timeout: 90000 });
  const before = await invoke('get_all_projects').then(() => 0);
  const card = t.locator('xpath=ancestor::*[.//button[normalize-space()="Run"]][1]');
  await card.getByRole('button', { name: 'Run', exact: true }).click();
  await page.waitForTimeout(Number(process.env.RUN_WAIT ?? 10000));
  await page.goto(url('history'));
  const rows = main().locator('button').filter({ hasText: 'node show.js' });
  await rows.first().waitFor({ timeout: 60000 });
  console.log('history rows with node show.js:', await rows.count());
  await rows.first().click();
  await page.waitForTimeout(2500);
  const text = await main().innerText();
  console.log('output lines:', JSON.stringify(text.match(/QA_[A-Z]+=\S*/g)));
  console.log('shot', await app.shot(`QA-327-after-${title.toLowerCase().replace(/\s+/g, '-')}-run-output`));
}
await app.done();
