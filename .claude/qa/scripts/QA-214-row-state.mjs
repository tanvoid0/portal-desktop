// QA-214 follow-ups: the Overview row's Failed state is per project + command, survives in-app navigation,
// retires when the command text is edited, and clears after a passing run.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-row-state.mjs
// Edits only the fixture project "QA run details" (its test command, and its test.js file).
import { writeFileSync, readFileSync } from 'node:fs';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const TEST_JS = 'D:/build/qa-fixtures/qa-rundetails/test.js';
const failing = readFileSync(TEST_JS, 'utf8');
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const all = await invoke('get_all_projects');
const p1 = all.find((p) => p.name === 'QA run details');
const p2 = all.find((p) => p.name === 'QA run details long path');
const rowOf = () => page.locator('main').getByText('Test', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
const rowState = async (label) => {
  const r = rowOf();
  const text = (await r.innerText()).replace(/\s+/g, ' ');
  console.log(`${label}: Failed badge=${await r.getByText('Failed', { exact: true }).count()} | ${text}`);
};
const toasts = () => page.locator('div[aria-live="polite"][aria-label="Notifications"]').innerText();
const ready = async () => {
  await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
};
const runTest = async (waitFor) => {
  await rowOf().getByRole('button', { name: 'Run', exact: true }).click();
  await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText(waitFor).waitFor({ timeout: 90000 });
  await page.waitForTimeout(500);
};
try {
  await page.goto(new URL(`/projects/${p1.id}`, page.url()).href);
  await ready();
  await runTest('Test failed');
  await rowState('1. after failing Run');

  // in-app navigation to the other project (no reload)
  await page.locator('nav, header').getByText('Projects', { exact: true }).first().click();
  await page.waitForTimeout(1500);
  await page.getByText('QA run details long path').first().click();
  await ready();
  console.log('url', page.url());
  await rowState('2. OTHER project (long path), same command');

  await page.goBack();
  await page.goBack();
  await ready();
  console.log('url', page.url());
  await rowState('3. back on the failed project (in-app navigation)');
  console.log('shot', await app.shot('QA-214-after-failed-row-after-navigation'));

  // edit the test command: Failed retires
  await rowOf().getByRole('button', { name: /Edit Test/ }).click();
  await page.locator('main input').first().fill('npm test');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(1500);
  await rowState('4. after editing the Test command text');

  // run again (fails again), then make test.js pass and run: Failed clears, success toast
  await runTest('Test failed');
  await rowState('5. failing Run again');
  writeFileSync(TEST_JS, "console.log('running 2 tests');\nconsole.log('ok');\nprocess.exit(0);\n");
  await page.waitForTimeout(9000); // let the failure toast go
  await runTest('Test completed');
  await rowState('6. after a passing Run');
  console.log('toast:', JSON.stringify(await toasts()));
  console.log('shot', await app.shot('QA-214-after-passing-run-clears-failed-row'));
} finally {
  writeFileSync(TEST_JS, failing);
  // put the Test command back to detected (empty = auto)
  try {
    await invoke('update_project', { id: p1.id, test_command: '' }).catch(() => {});
  } catch {}
  await app.done();
}
