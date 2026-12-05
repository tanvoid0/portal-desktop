// QA-224: chip opens the project; change project via the full editor and via inline Edit; set back to "No project"; the clear must reach the backend and survive a reload.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-224-edit-flows.mjs      (uses the task titled "QA Task One")
import { open } from './app.mjs';
import { tasksByTitle, link, rpc } from './qa-tasks-lib.mjs';
const projects = await rpc('get_all_projects', {});
const id = (n) => projects.find((p) => p.name === n).id;
const [t0] = await tasksByTitle('QA Task One');
const T = t0.id;
const state = async (label) => { const [t] = await tasksByTitle('QA Task One'); console.log(`${label}: backend link = ${link(t)}`); return link(t); };
const app = await open('tasks');
const { page } = app;
const goto = async (p) => { await page.goto(new URL(p, page.url()).href); await page.waitForLoadState('load'); await page.waitForTimeout(1800); };
const pickProject = async (name) => {
  await page.getByRole('combobox').filter({ hasText: /No project|QA Run [AB]|Unknown project|Loading project/ }).first().click();
  await page.waitForTimeout(500);
  await page.getByRole('option', { name: name === 'No project' ? 'No project' : new RegExp('^' + name) }).first().click();
  await page.waitForTimeout(300);
};
let fails = 0; const check = (ok, msg) => { if (!ok) fails++; console.log(ok ? 'ok  ' : 'FAIL', msg); };

// 1. chip on a board card (All projects view) opens the project page
await page.getByPlaceholder('Search tasks...').fill('QA Task One');
await page.waitForTimeout(1200);
const chip = page.locator('main').getByText('QA Run A', { exact: true });
console.log('chips with "QA Run A" in main (rail + card):', await chip.count());
console.log('shot', await app.shot('QA-224-after-board-card-with-project-chip'));
await chip.last().click();
await page.waitForTimeout(1800);
check(new URL(page.url()).pathname === `/projects/${id('QA Run A')}`, `chip click lands on ${new URL(page.url()).pathname}`);

// 2. detail page Project button opens the project page
await goto(`/tasks/${T}`);
await page.getByRole('button', { name: 'QA Run A' }).or(page.getByRole('link', { name: 'QA Run A' })).first().click();
await page.waitForTimeout(1500);
check(new URL(page.url()).pathname === `/projects/${id('QA Run A')}`, `detail Project button lands on ${new URL(page.url()).pathname}`);

// 3. full editor: A -> B
await goto(`/tasks/${T}/edit`);
await pickProject('QA Run B');
await page.getByRole('button', { name: 'Update Task' }).click();
await page.waitForTimeout(2000);
check((await state('after editor A->B')) === `project:${id('QA Run B')}`, 'full editor changed the project');
// 4. full editor: B -> No project, reload, still cleared
await goto(`/tasks/${T}/edit`);
await pickProject('No project');
await page.getByRole('button', { name: 'Update Task' }).click();
await page.waitForTimeout(2000);
const afterClear = await state('after editor B->No project');
check(/^null:null$|^project:null$|^undefined:undefined$|^null:undefined$/.test(afterClear) || !/project:\d+/.test(afterClear), 'full editor cleared the link');
await goto(`/tasks/${T}/edit`);
console.log('edit form after reload shows:', JSON.stringify(await page.getByRole('combobox').first().innerText()));
check(await page.getByRole('combobox').filter({ hasText: 'No project' }).count() > 0, 'Project reads "No project" after reload');
await goto(`/tasks/${T}`);
check(!(await page.locator('main').innerText()).match(/Project\s*\n\s*QA Run/), 'detail page shows no project after reload');
console.log('shot', await app.shot('QA-224-after-link-cleared-detail'));

// 5. inline Edit on the task page: none -> A, then A -> none
await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
await page.waitForTimeout(800);
console.log('shot', await app.shot('QA-224-after-inline-edit-open'));
await pickProject('QA Run A');
await page.getByRole('button', { name: /^(Save|Update)/ }).first().click();
await page.waitForTimeout(2000);
check((await state('after inline none->A')) === `project:${id('QA Run A')}`, 'inline edit set the project');
await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
await page.waitForTimeout(800);
await pickProject('No project');
await page.getByRole('button', { name: /^(Save|Update)/ }).first().click();
await page.waitForTimeout(2000);
const s2 = await state('after inline A->none');
check(!/project:\d+/.test(s2), 'inline edit cleared the link');
await goto(`/tasks/${T}`);
check(!(await page.locator('main').innerText()).match(/Project\s*\n\s*QA Run/), 'detail page shows no project after reload (inline)');
console.log(fails ? `FAILS: ${fails}` : 'ALL OK');
await app.done();
