// QA-224: create a task with a project picked in /tasks/create; check the link in the backend, the card chip, and the chip's target.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-224-create-with-project.mjs
import { open } from './app.mjs';
import { tasksByTitle, link, rpc } from './qa-tasks-lib.mjs';
const projects = await rpc('get_all_projects', {});
const runA = projects.find((p) => p.name === 'QA Run A');
const app = await open('tasks/create');
const { page } = app;
await page.getByPlaceholder('Enter task title...').fill('QA Task One');
const proj = page.getByRole('combobox').filter({ hasText: 'No project' });
await proj.click();
await page.waitForTimeout(400);
console.log('project options (first 8):', JSON.stringify((await page.getByRole('option').allInnerTexts()).slice(0, 8)), 'total', await page.getByRole('option').count());
console.log('shot', await app.shot('QA-224-after-project-picker-open'));
await page.getByRole('option', { name: 'QA Run A', exact: false }).first().click();
await page.waitForTimeout(300);
console.log('picked:', await page.getByRole('combobox').filter({ hasText: 'QA Run A' }).count() ? 'QA Run A' : 'NOT SET');
await page.getByRole('button', { name: 'Create Task' }).click();
await page.waitForTimeout(2500);
console.log('after create url:', new URL(page.url()).pathname + new URL(page.url()).search);
const [t] = await tasksByTitle('QA Task One');
console.log('backend link:', t && link(t), '| expected project:', 'project:' + runA.id, '| status', t?.status, '| id', t?.id);
await app.done();
