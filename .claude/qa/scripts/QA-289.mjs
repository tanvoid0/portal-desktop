// QA-289: cancelling a task files it under Archive; the board must say so (toast with Undo) and must not show an empty board for a Cancelled filter.
//   CDP_PORT=9223 node .claude/qa/scripts/QA-289.mjs   (dev instance 2, vite from the tree under test; rpc 18422 only)
// Creates ONE fixture task and deletes it by exact id at the end (never by title prefix).
import { open } from './app.mjs';
import { rpc } from './qa-tasks-lib.mjs';

const title = `QA-289 cancel me ${Date.now()}`;
const fx = await rpc('create_task', { command: { title, description: 'QA-289 fixture', status: 'pending', priority: 'medium' } });
const id = fx.id;
console.log('fixture id', id, JSON.stringify(title));
let bad = 0;
const check = (ok, what) => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); };
const statusOf = async () => (await rpc('get_task', { id })).status;
const body = (page) => page.locator('body').innerText();

const app = await open('tasks');
const { page } = app;
try {
  await page.waitForTimeout(2500);
  await page.getByPlaceholder('Search tasks...').fill(title);
  await page.waitForTimeout(800);
  // The active-filter chip above the board repeats the title, so find the card by its description line.
  const card = () => page.getByText('QA-289 fixture', { exact: true }).first();
  check(await card().isVisible(), 'fixture card is on the board before cancelling');

  const cancelFromMenu = async () => {
    await card().click({ button: 'right' });
    await page.getByText('Set status', { exact: true }).first().hover();
    await page.waitForTimeout(300);
    await page.getByText('Cancelled', { exact: true }).last().click();
    await page.waitForTimeout(1500);
  };

  // 1. Context menu > Set status > Cancelled
  await cancelFromMenu();
  check((await statusOf()) === 'cancelled', 'status is cancelled in the backend');
  let text = await body(page);
  check(/Moved to Archive/.test(text), 'toast "Moved to Archive" is shown');
  check(/Undo/.test(text), 'toast offers Undo');
  check(/These tasks are in Archive/.test(text), 'board says the matching task is in Archive (not an empty board)');
  console.log('shot', await app.shot('QA-289-after-cancelled-task-says-archive'));

  // 2. Undo restores the previous status and brings the card back
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await page.waitForTimeout(1800);
  check((await statusOf()) === 'pending', 'Undo put the status back to pending');
  check(await card().isVisible(), 'card is back on the board after Undo');
  text = await body(page);
  check(!/Moved to Archive[\s\S]*Moved to Archive/.test(text), 'Undo itself raised no second "Moved to Archive" toast');

  // 3. Cancel again, then follow the empty-state button into Archive
  await cancelFromMenu();
  await page.getByRole('button', { name: 'Show in Archive' }).click();
  await page.waitForTimeout(1200);
  check(page.url().includes('view=archive'), 'Show in Archive opens the Archive view');
  await page.getByPlaceholder('Search tasks...').fill('');
  await page.waitForTimeout(800);
  const row = page.locator('section', { hasText: title });
  check((await row.count()) > 0 && /Cancelled/.test(await row.first().innerText()), 'the cancelled task is listed in Archive with its Cancelled badge');

  // 4. Filters > Status > Cancelled on the board (the original report)
  await page.getByPlaceholder('Search tasks...').fill('');
  await page.locator('button.h-8.px-3', { hasText: 'Kanban' }).click();
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: /^Filters/ }).click();
  await page.waitForTimeout(500);
  await page.getByText('Cancelled', { exact: true }).last().click();
  await page.getByRole('button', { name: 'Apply Filters' }).click();
  await page.waitForTimeout(1000);
  text = await body(page);
  check(/These tasks are in Archive/.test(text) && /Show in Archive/.test(text), 'Cancelled filter on the board points at Archive instead of three empty columns');
  console.log('shot', await app.shot('QA-289-after-cancelled-filter-points-at-archive'));
} finally {
  await rpc('delete_task', { id }).then(() => console.log('deleted fixture', id), (e) => console.log('could not delete fixture', id, String(e).slice(0, 200)));
  await app.done();
}
console.log(bad ? `BUG: ${bad} check(s) failed` : 'OK');
process.exitCode = bad ? 1 : 0;
