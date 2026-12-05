// QA-224/226: the task shows under its project on the board, its chip opens the project page, board columns read To Do / In Progress / Completed, "New task" from a project-scoped board preselects the project.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-224-board-and-chip.mjs
import { open } from './app.mjs';
const app = await open('tasks');
const { page } = app;
await page.waitForTimeout(2500);
const main = page.locator('main');
console.log('left rail:', JSON.stringify((await main.innerText()).split('\n').slice(0, 40).join('|')));
// columns
const heads = await page.evaluate(() => [...document.querySelectorAll('main h2, main h3, main [role="heading"]')].map((e) => e.innerText.trim()).filter((t) => /^(To Do|Backlog|In Progress|Done|Completed)\b/.test(t)));
console.log('column headings:', JSON.stringify(heads));
console.log('"Backlog" anywhere on the board:', /Backlog/.test(await main.innerText()));
// rail: the QA Run A entry
const railA = page.getByRole('button', { name: /QA Run A/ }).first();
console.log('rail has "QA Run A":', await railA.count());
await railA.click();
await page.waitForTimeout(1200);
const scoped = await main.innerText();
console.log('scoped to QA Run A shows "QA Task One":', /QA Task One/.test(scoped));
console.log('shot', await app.shot('QA-224-after-board-scoped-to-project'));
// New task from the scoped board
await page.getByRole('button', { name: /New Task/ }).first().click();
await page.waitForTimeout(1500);
console.log('url:', new URL(page.url()).pathname + new URL(page.url()).search);
console.log('project preselected:', await page.getByRole('combobox').filter({ hasText: 'QA Run A' }).count() ? 'QA Run A' : 'NOT SET');
console.log('shot', await app.shot('QA-224-after-new-task-from-scoped-board'));
await app.done();
