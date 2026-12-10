// QA-214 review follow-up (06031156): the row's Failed state retires when (a) the command text is edited,
// (b) a later passing run of the same command in the same folder shows up in the recent runs (polled every 5 s).
//   CDP_PORT=9223 node .claude/qa/scripts/QA-214-row-state2.mjs
// Edits only the fixture "QA run details": its Test command and test.js (restored at the end).
import { writeFileSync, readFileSync } from 'node:fs';
import { open } from 'file:///D:/projects/portal-desktop/.claude/qa/scripts/app.mjs';

const DIR = 'D:/build/qa-fixtures/qa-rundetails';
const TEST_JS = `${DIR}/test.js`;
const failing = readFileSync(TEST_JS, 'utf8');
const app = await open('projects');
const { page } = app;
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args]);
const p1 = (await invoke('get_all_projects')).find((p) => p.name === 'QA run details');
const rowOf = () => page.locator('main').getByText('Test', { exact: true }).first().locator('xpath=ancestor::div[contains(@class,"space-y-1")][1]');
const state = async (label) => {
  const r = rowOf();
  console.log(`${label}: Failed=${await r.getByText('Failed', { exact: true }).count()} | ${(await r.innerText()).replace(/\s+/g, ' ')}`);
};
const failRun = async () => {
  await rowOf().getByRole('button', { name: 'Run', exact: true }).click();
  await page.locator('div[aria-live="polite"][aria-label="Notifications"]').getByText('Test failed').waitFor({ timeout: 90000 });
  await page.waitForTimeout(500);
};
const load = async () => {
  await page.goto(new URL(`/projects/${p1.id}`, page.url()).href);
  await page.getByText('How to run this').first().waitFor({ timeout: 30000 });
  await page.waitForTimeout(1500);
};
try {
  // (a) edit the command text
  await load();
  await failRun();
  await state('a1. after failing Run');
  await rowOf().getByRole('button', { name: /Edit Test/ }).click();
  await page.locator('main input').first().fill('npm test -- --qa-edited');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.waitForTimeout(1500);
  await state('a2. after editing the command text');
  console.log('shot', await app.shot('QA-214-after-edit-retires-failed-row'));

  // (b) a later passing run of the same command in the same folder
  const command = 'npm test -- --qa-edited';
  await load();
  await failRun();
  await state('b1. after failing Run (same command)');
  writeFileSync(TEST_JS, "console.log('running 2 tests');\nconsole.log('ok');\nprocess.exit(0);\n");
  const id = await invoke('execute_script', { params: { command, parameters: {}, workingDirectory: DIR } });
  for (let i = 0; i < 60; i++) {
    await page.waitForTimeout(500);
    const full = await invoke('get_script_execution', { executionId: id });
    if (full && !['pending', 'queued', 'running'].includes(full.status)) {
      console.log('passing run finished:', full.status, 'exit', full.exit_code ?? full.exitCode);
      break;
    }
  }
  const t0 = Date.now();
  let gone = false;
  while (Date.now() - t0 < 15000) {
    if ((await rowOf().getByText('Failed', { exact: true }).count()) === 0) { gone = true; break; }
    await page.waitForTimeout(500);
  }
  console.log(`b2. Failed retired after a passing run elsewhere: ${gone} (${Date.now() - t0} ms after it finished)`);
  await state('b3.');
  console.log('shot', await app.shot('QA-214-after-later-passing-run-retires-failed-row'));
} finally {
  writeFileSync(TEST_JS, failing);
  await app.done();
}
