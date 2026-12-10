// QA-214 repro/verify: a failed Overview Run is explained in plain words (toast + row), not by raw output.
//   (from D:\projects\portal-desktop)  CDP_PORT=9223 node .claude/qa/scripts/QA-214.mjs [project name]
// Needs the fixture from QA-214-218-setup.mjs. Test = `npm run test` (node test.js): stdout+stderr, exit 1.
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const name = process.argv[2] ?? 'QA run details';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const project = (await invoke('get_all_projects')).find((p) => p.name === name);
if (!project) throw new Error(`no project ${name}: run QA-214-218-setup.mjs`);
await page.goto(new URL(`/projects/${project.id}`, page.url()).href);
await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);

const row = page.locator('main').getByText('Test', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
const toastText = () => page.locator('div[aria-live="polite"][aria-label="Notifications"]').innerText();
await row.getByRole('button', { name: 'Run', exact: true }).click();
const t0 = Date.now();
console.log('clicked Run on Test');
await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText('Test failed').waitFor({ timeout: 90000 });
await page.waitForTimeout(700);
console.log(`failure toast after ${Date.now() - t0} ms:`, JSON.stringify(await toastText()));
console.log('row text:', JSON.stringify((await row.innerText()).replace(/\s+/g, ' ')));
const view = row.getByRole('button', { name: 'View output' });
console.log('row: Failed badge', await row.getByText('Failed', { exact: true }).count(), ', View output', await view.count());
console.log('shot', await app.shot('QA-214-after-failed-run-toast-and-row'));
const tShown = Date.now();
await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText('Test failed').waitFor({ state: 'detached', timeout: 20000 }).then(
  () => console.log(`toast gone after ~${Date.now() - tShown + 700} ms`),
  () => console.log('toast still there after 20 s')
);
console.log('row after toast gone:', JSON.stringify((await row.innerText()).replace(/\s+/g, ' ')));
if (await view.count()) {
  await view.click();
  await page.waitForTimeout(2500);
  console.log('View output navigated to', page.url());
}
await app.done();
