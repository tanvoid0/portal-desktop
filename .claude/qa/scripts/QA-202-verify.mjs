// QA-202 verify: the "Workflow run" group ends with its own steps (Action Runs + project Actions > History).
// Needs project "QA Verify Runs" with history: single (QA Hello), workflow (QA Flow), single (Test) - see QA-verify-run-actions.mjs.
//   node .claude/qa/scripts/QA-202-verify.mjs <projectId>
import { open } from './app.mjs';
const id = process.argv[2] ?? '18';
const app = await open('pipeline-runs');
const { page } = app;
await page.locator('main h1').first().waitFor({ timeout: 45000 });
await page.getByText('Workflow run').first().waitFor({ timeout: 30000 }).catch(() => console.log('NO "Workflow run" heading'));
await page.waitForTimeout(2000);
const dump = async (label) => {
  const rows = await page.locator('main').innerText();
  console.log(label, rows.split('\n').map((s) => s.trim()).filter(Boolean).join(' | ').slice(0, 900));
};
await dump('Action Runs:');
console.log('shot', await app.shot('QA-202-after-workflow-group-ends-action-runs'));
await page.goto(new URL(`/projects/${id}?tab=actions&sub=history`, page.url()).href);
await page.getByText('Local run history').first().waitFor({ timeout: 60000 });
await page.waitForTimeout(3000);
await dump('History:');
console.log('shot', await app.shot('QA-202-after-workflow-group-ends-history'));
await app.done();
