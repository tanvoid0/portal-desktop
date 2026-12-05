// QA-226: restore an archived (cancelled) task -> toast says it is "back in To Do"; the task then sits in the To Do column.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-226-restore.mjs   (uses the fixture "QA Task One")
import { open } from './app.mjs';
import { tasksByTitle, rpc } from './qa-tasks-lib.mjs';
const [t] = await tasksByTitle('QA Task One');
await rpc('update_task', { id: t.id, command: { status: 'cancelled' } });
const app = await open('tasks');
const { page } = app;
await page.waitForTimeout(2000);
await page.getByRole('button', { name: /^Archive/ }).first().click();
await page.waitForTimeout(1500);
await page.getByPlaceholder('Search tasks...').fill('QA Task One').catch(() => {});
await page.waitForTimeout(800);
console.log('archive shows the task:', await page.getByText('QA Task One', { exact: true }).count());
console.log('shot', await app.shot('QA-226-after-archive-view-before-restore'));
await page.getByRole('button', { name: 'Restore' }).first().click();
await page.waitForTimeout(1000);
const toast = await page.getByText(/is back in/).first().innerText().catch(() => 'NO TOAST');
console.log('toast:', toast.replace(/\s+/g, ' '));
console.log('shot', await app.shot('QA-226-after-restore-toast-back-in-to-do'));
const [t2] = await tasksByTitle('QA Task One');
console.log('backend status:', t2.status);
await page.getByRole('button', { name: /^All projects/ }).click();
await page.waitForTimeout(1200);
const col = await page.evaluate(() => { const all = [...document.querySelectorAll('main *')]; const card = all.find((e) => e.children.length === 0 && e.textContent.trim() === 'QA Task One'); if (!card) return 'not found'; let n = card; for (let i = 0; i < 12 && n; i++, n = n.parentElement) { const h = n.querySelector?.('h2,h3,[role="heading"]'); if (h && /To Do|In Progress|Completed|Backlog/.test(h.innerText)) return h.innerText.trim(); } return '?'; });
console.log('column of the restored task:', col);
console.log('shot', await app.shot('QA-226-after-restored-task-in-to-do-column'));
await app.done();
