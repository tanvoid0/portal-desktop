// QA-381 repro: the Overview Test row says Failed + View output; after following View output and going Back, the row has forgotten the failure.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-381.mjs [shot suffix]
// Needs the fixture "QA run details" (test.js failing; QA-214-218-setup.mjs).
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const suffix = process.argv[2] ?? '';
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p = (await invoke('get_all_projects')).find((x) => x.name === 'QA run details');
await page.goto(new URL(`/projects/${p.id}`, page.url()).href);
await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
const row = () => page.locator('main').getByText('Test', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
const text = async () => (await row().innerText()).replace(/\s+/g, ' ');
await row().getByRole('button', { name: 'Run', exact: true }).click();
await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText('Test failed').waitFor({ timeout: 90000 });
await page.waitForTimeout(800);
console.log('1. after the failing Run :', await text());
await row().getByRole('button', { name: 'View output' }).click();
await page.waitForURL(/pipeline-runs/, { timeout: 30000 });
await page.getByText('Run details').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
console.log('2. View output opened    :', page.url());
await page.goBack();
await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(2500);
console.log('3. back on the Overview  :', await text());
console.log('backend running executions:', JSON.stringify((await invoke('get_running_script_executions')).map((r) => r.command + ' ' + r.status)));
await page.waitForTimeout(6000);
console.log('4. 6 s later              :', await text());
console.log('shot', await app.shot(`QA-381-before-failed-row-forgotten-after-back${suffix}`));
await app.done();
