// QA-214 second half: stopping a running Start must toast "Run stopped" only - no red "Start failed" - and leave no Failed row.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-stop.mjs [row|topbar]
// Writes serve.js (a process that never exits) into the fixture, sets the fixture's Start command to `node serve.js`.
import { writeFileSync } from 'node:fs';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const how = process.argv[2] ?? 'row';
writeFileSync('D:/build/qa-fixtures/qa-rundetails/serve.js', "console.log('QA server listening');\nsetInterval(() => {}, 1000);\n");
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p1 = (await invoke('get_all_projects')).find((p) => p.name === 'QA run details');
await page.goto(new URL(`/projects/${p1.id}`, page.url()).href);
await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
await page.waitForTimeout(1500);
const rowOf = (label) => page.locator('main').getByText(label, { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
const notes = page.locator('div[aria-live="polite"][aria-label="Notifications"]');
const seenToasts = new Set();
const poll = async () => { for (const t of (await notes.innerText()).split('\n').filter(Boolean)) seenToasts.add(t); };

if ((await rowOf('Start').getByRole('button', { name: 'Run', exact: true }).count()) === 0) {
  await rowOf('Start').getByRole('button', { name: /Add Start/ }).click();
  await page.locator('main input').first().fill('node serve.js');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(1500);
}
await rowOf('Start').getByRole('button', { name: 'Run', exact: true }).click();
await rowOf('Start').getByText('Running').waitFor({ timeout: 60000 });
console.log('Start is running:', (await rowOf('Start').innerText()).replace(/\s+/g, ' '));
await page.waitForTimeout(1500);
console.log('shot', await app.shot('QA-214-after-start-running-before-stop'));
if (how === 'row') {
  await rowOf('Start').getByRole('button', { name: 'Stop' }).click();
} else {
  const stops = page.locator('header [title*="Stop" i], header button[aria-label*="Stop" i], [aria-label*="Stop" i]');
  console.log('top bar stop candidates:', await stops.count());
  await stops.first().click();
}
await page.waitForTimeout(600);
const dialog = page.getByRole('alertdialog');
if (await dialog.count()) {
  console.log('confirm dialog:', JSON.stringify((await dialog.innerText()).replace(/\s+/g, ' ')));
  await dialog.getByRole('button', { name: 'Stop' }).click();
}
for (let i = 0; i < 16; i++) { await poll(); await page.waitForTimeout(500); }
console.log('toasts seen after Stop:', JSON.stringify([...seenToasts]));
console.log('Start row after stop:', (await rowOf('Start').innerText()).replace(/\s+/g, ' '));
console.log('shot', await app.shot('QA-214-after-stop-no-start-failed'));
await app.done();
